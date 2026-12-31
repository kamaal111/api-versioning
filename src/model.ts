import type { StandardJSONSchemaV1 as JSONSpec, StandardSchemaV1 as Schema } from '@standard-schema/spec';

import { histories, type History } from './changelog.ts';
import { invalid } from './failure.ts';
import type { Active, Version } from './registry.ts';
import { responses, add, rename, wrapper } from './schema.ts';
import { createVersionedSchema, selectVersion, type Step, type Custom } from './versioned-schema.ts';

type Raw = Schema.InferInput<Schema>;

interface Documentation {
  /** Migration guidance included in the registry changelog. */
  description?: string;
}

type Declaration = Documentation &
  ({ rename: { from: string; to: string } } | { add: { field: string; requestDefault: Raw } } | { change: Custom });

type Successor<H extends readonly Version[]> = H extends readonly [Version, ...infer Rest extends Version[]]
  ? Rest[number]['id']
  : H[number]['id'];

function compile(input: Declaration): Step {
  if ('rename' in input) {
    return rename(input.rename);
  }

  if ('add' in input) {
    return add(input.add);
  }

  return input.change;
}

type Previous<T, S, Parsed extends boolean> = S extends { steps: infer Steps }
  ? Previous<T, Steps, Parsed>
  : S extends readonly [infer First, ...infer Rest]
    ? Previous<Previous<T, First, Parsed>, Rest, Parsed>
    : S extends { change: infer D extends Custom }
      ? Parsed extends true
        ? Schema.InferOutput<D['previousSchema']>
        : Schema.InferInput<D['previousSchema']>
      : S extends { add: { field: infer K extends string } }
        ? Omit<T, K>
        : S extends { rename: { from: infer F extends string; to: infer K extends keyof T } }
          ? { [P in keyof T as P extends K ? F : P]: T[P] }
          : T;

type Wire<H, C, I, T, Parsed extends boolean = false> = H extends readonly [...infer Rest, infer Last extends Version]
  ? Last['id'] extends I
    ? T
    : Wire<Rest, C, I, Last['id'] extends keyof C ? Previous<T, C[Last['id']], Parsed> : T, Parsed>
  : T;

type Allowed<T> = Operation<T> | { steps: readonly [Operation<T>, ...Operation<T>[]] };

type Operation<T> = Documentation &
  (
    | { rename: { from: string; to: keyof T } }
    | { [K in keyof T]-?: { add: { field: K; requestDefault: T[K] } } }[keyof T]
    | { change: Custom & { upgrade: (value: never) => T | Promise<T> } }
  );

type Check<T, D> = [D] extends [never]
  ? unknown
  : D extends { rename: { from: infer F } }
    ? F extends keyof T
      ? { rename: { from: never } }
      : unknown
    : unknown;

type Changes<H extends readonly Version[], S extends Schema, C> = C &
  Record<Exclude<keyof C, Successor<H>>, never> & {
    [I in Successor<H>]?: Check<Wire<H, C, I, Schema.InferInput<S>>, I extends keyof C ? C[I] : never>;
  };

/** Bind model creation to the registry and its active versions. */
export function modelFactory<const H extends readonly Version[]>(
  versions: H,
  activeVersions: readonly Active<H[number]>[],
) {
  return function model<
    S extends Schema,
    const C extends { [I in Successor<H>]?: Allowed<Wire<H, C, I, Schema.InferInput<S>>> } = Record<never, never>,
  >(schema: S, changes?: Changes<H, S, C>): ReturnType<typeof defineModel<H, S, C>> {
    return defineModel<H, S, C>({ versions: { versions, activeVersions }, schema, changes });
  };
}

/**
 * Extract the current value type returned by a successful parse after upgrades and validation.
 *
 * @example
 * ```ts
 * type User = InferModel<typeof user>;
 * const current: User = { fullName: 'Ada' };
 * ```
 */
export type InferModel<M extends { parse: (id: never, value: Raw) => Promise<Schema.Result<Raw>> }> = Extract<
  Awaited<ReturnType<M['parse']>>,
  { value: Raw }
>['value'];

/**
 * Extract the input accepted by a particular version before validation or upgrades.
 *
 * @example
 * ```ts
 * type UserV1 = InferWire<typeof user, 1>;
 * const input: UserV1 = { name: 'Ada' };
 * ```
 */
export type InferWire<
  M extends { wireSchemas: object },
  I extends keyof M['wireSchemas'],
> = M['wireSchemas'][I] extends Schema ? Schema.InferInput<M['wireSchemas'][I]> : never;

/**
 * Describe how client payloads map to the current model in both directions.
 *
 * @param options - Model definition and version history.
 * @param options.versions - Registry created by `defineVersions`.
 * @param options.schema - Standard Schema for the newest version.
 * @param options.changes - Key each rename, addition or custom change by the ID that introduced it.
 * Omit changes entirely when every version shares the same shape.
 * @returns A model whose `parse` and `serialize` methods resolve to a value or validation issues,
 * plus schemas for individual versions and dynamic version selection.
 * @throws A failure with kind `Failure.configuration` if a change targets an unknown ID or the first version.
 *
 * @example
 * ```ts
 * const versions = defineVersions({ versions: [{ id: 1 }, { id: 2 }] });
 * const user = defineModel({
 *   versions,
 *   schema: z.strictObject({ fullName: z.string() }),
 *   changes: { 2: { rename: { from: 'name', to: 'fullName' } } },
 * });
 * await user.parse(1, { name: 'Ada' }); // { value: { fullName: 'Ada' } }
 * await user.serialize(1, { fullName: 'Ada' }); // { value: { name: 'Ada' } }
 * ```
 */
export function defineModel<
  const H extends readonly Version[],
  S extends Schema,
  const C extends { [I in Successor<H>]?: Allowed<Wire<H, C, I, Schema.InferInput<S>>> },
>(options: {
  versions: { versions: H; activeVersions: readonly Active<H[number]>[] };
  schema: S;
  changes?: Changes<H, S, C>;
}) {
  type Id = H[number]['id'];

  type Output = Schema.InferOutput<S>;

  type Input<I> = I extends Id ? Wire<H, C, I, Schema.InferInput<S>> : never;

  type Validated<I> = I extends Id ? Wire<H, C, I, Output, true> : never;

  const { schema, versions: registry, changes = {} } = options;
  const lookup: Partial<Record<number, Declaration | { steps: readonly Declaration[] }>> = changes;
  const history: History = new Map();
  const plans = new Map<number, ReturnType<typeof createVersionedSchema>>();
  const latest = createVersionedSchema(schema);
  let current = latest;

  for (const { id } of [...registry.versions].reverse()) {
    plans.set(id, current);
    const input = lookup[id];

    if (input) {
      for (const operation of 'steps' in input ? input.steps : [input]) {
        const step = compile(operation);

        if (operation.description !== undefined) {
          const notes = history.get(id) ?? [];
          notes.push({ kind: step.kind, description: operation.description });
          history.set(id, notes);
        }

        current = createVersionedSchema(schema, { next: current, step, apiVersion: id });
      }
    }
  }

  for (const key of Object.keys(changes)) {
    if (!plans.has(Number(key)) || Number(key) === registry.versions[0]?.id) {
      invalid('Changes must introduce a registered successor version');
    }
  }

  function plan(id: Id) {
    return plans.get(id) ?? invalid('Unknown model version');
  }

  function schemaFor<I extends Id>(id: I): Schema<Input<I>, Validated<I>> & JSONSpec<Input<I>, Validated<I>>;
  function schemaFor(id: Id) {
    const { wire } = plan(id);

    return wrapper(wire, wire, (value, options) => wire['~standard'].validate(value, options));
  }

  function requestSchema<I extends Id>(id: I): Schema<Input<I>, Output> & JSONSpec<Input<I>, Output>;
  function requestSchema(id: Id) {
    return plan(id).request;
  }

  function responseSchema<I extends Id>(id: I): Schema<Output, Validated<I>> & JSONSpec<Output, Validated<I>>;
  function responseSchema(id: Id) {
    return plan(id).response;
  }

  async function parse<I extends Active<H[number]>['id']>(id: I, value: Raw) {
    return requestSchema(id)['~standard'].validate(value, { libraryOptions: { apiVersion: id } });
  }

  async function serialize<I extends Active<H[number]>['id']>(id: I, value: Output) {
    return responseSchema(id)['~standard'].validate(value, { libraryOptions: { apiVersion: id } });
  }

  type Live = Active<H[number]>['id'];

  const request = selectVersion<Live, Input<Live>, Output>(registry.activeVersions, requestSchema);
  const response = selectVersion<Live, Output, Validated<Live>>(registry.activeVersions, responseSchema);

  responses.set(response, {
    source: schema,
    active: new Set(registry.activeVersions.map(entry => entry.id)),
    ids: new Set(registry.activeVersions.filter(entry => plan(entry.id) !== latest).map(entry => entry.id)),
  });
  function buildSchemas(): { [I in Id]: Schema<Input<I>, Validated<I>> };
  function buildSchemas(): Record<number, Schema> {
    return Object.fromEntries(registry.versions.map(v => [v.id, schemaFor(v.id)]));
  }

  const model = {
    /** Active versions in registry order. */
    activeVersions: registry.activeVersions,
    /** Upgrade requests using the active ID in `libraryOptions.apiVersion`. */
    request,
    /** Convert responses using the active ID in `libraryOptions.apiVersion`. */
    response,
    /** Get a schema that validates a registered version without changing versions. */
    schemaFor,
    /** Get a schema that upgrades requests from the given ID to the current model. */
    requestSchema,
    /** Get a schema that converts current values to the given version. */
    responseSchema,
    /** Validate input for an active ID and resolve to the current value or validation issues. */
    parse,
    /** Convert a current value for an active ID and resolve to the client value or validation issues. */
    serialize,
    /** Validation schemas indexed by registered ID, including retired versions. */
    wireSchemas: Object.freeze(buildSchemas()),
  };

  histories.set(model, history);

  return model;
}
