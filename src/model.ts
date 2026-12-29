import type { StandardJSONSchemaV1 as JSONSpec, StandardSchemaV1 as Schema } from '@standard-schema/spec';

import { invalid, type Active, type Version } from './registry.ts';
import { add, rename, wrapper } from './schema.ts';
import { createVersionedSchema, selectVersion, type Step, type Custom } from './versioned-schema.ts';

type Raw = Schema.InferInput<Schema>;

type Declaration =
  | { rename: { from: string; to: string } }
  | { add: { field: string; requestDefault: Raw } }
  | { change: Custom };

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

type Previous<T, S, Parsed extends boolean> = S extends { change: infer D extends Custom }
  ? Parsed extends true
    ? Schema.InferOutput<D['previousSchema']>
    : Schema.InferInput<D['previousSchema']>
  : S extends { add: { field: infer K extends string } }
    ? Omit<T, K>
    : S extends { rename: { from: infer F extends string; to: infer K extends keyof T } }
      ? Omit<T, K> & Record<F, T[K]>
      : T;

type Wire<H, C, I, T, Parsed extends boolean = false> = H extends readonly [...infer Rest, infer Last extends Version]
  ? Last['id'] extends I
    ? T
    : Wire<Rest, C, I, Last['id'] extends keyof C ? Previous<T, C[Last['id']], Parsed> : T, Parsed>
  : T;

type Allowed<T> =
  | { rename: { from: string; to: keyof T } }
  | { [K in keyof T]-?: { add: { field: K; requestDefault: T[K] } } }[keyof T]
  | { change: Custom & { upgrade: (value: never) => T } };

type Check<T, D> = [D] extends [never]
  ? unknown
  : D extends { rename: { from: infer F } }
    ? F extends keyof T
      ? { rename: { from: never } }
      : unknown
    : unknown;

export type InferModel<M extends { parse: (id: never, value: Raw) => Promise<Schema.Result<Raw>> }> = Extract<
  Awaited<ReturnType<M['parse']>>,
  { value: Raw }
>['value'];

export type InferWire<
  M extends { wireSchemas: object },
  I extends keyof M['wireSchemas'],
> = M['wireSchemas'][I] extends Schema ? Schema.InferInput<M['wireSchemas'][I]> : never;

export function defineModel<
  const H extends readonly Version[],
  S extends Schema,
  const C extends { [I in Successor<H>]?: Allowed<Wire<H, C, I, Schema.InferInput<S>>> },
>(options: {
  versions: { versions: H; activeVersions: readonly Active<H[number]>[] };
  schema: S;
  changes: C &
    Record<Exclude<keyof C, Successor<H>>, never> & {
      [I in Successor<H>]?: Check<Wire<H, C, I, Schema.InferInput<S>>, I extends keyof C ? C[I] : never>;
    };
}) {
  type Id = H[number]['id'];

  type Output = Schema.InferOutput<S>;

  type Input<I> = I extends Id ? Wire<H, C, I, Schema.InferInput<S>> : never;

  type Validated<I> = I extends Id ? Wire<H, C, I, Output, true> : never;

  const { schema, versions: registry, changes } = options;
  const lookup: Partial<Record<number, Declaration>> = changes;
  const plans = new Map<number, ReturnType<typeof createVersionedSchema>>();
  let current = createVersionedSchema(schema);

  for (const { id } of [...registry.versions].reverse()) {
    plans.set(id, current);
    const input = lookup[id];

    if (input) {
      current = createVersionedSchema(schema, { next: current, step: compile(input) });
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
    return requestSchema(id)['~standard'].validate(value);
  }

  async function serialize<I extends Active<H[number]>['id']>(id: I, value: Output) {
    return responseSchema(id)['~standard'].validate(value);
  }

  type Live = Active<H[number]>['id'];

  const request = selectVersion<Live, Input<Live>, Output>(registry.activeVersions, requestSchema);
  const response = selectVersion<Live, Output, Validated<Live>>(registry.activeVersions, responseSchema);

  function buildSchemas(): { [I in Id]: Schema<Input<I>, Validated<I>> };
  function buildSchemas(): Record<number, Schema> {
    return Object.fromEntries(registry.versions.map(v => [v.id, schemaFor(v.id)]));
  }

  return {
    request,
    response,
    schemaFor,
    requestSchema,
    responseSchema,
    parse,
    serialize,
    wireSchemas: Object.freeze(buildSchemas()),
  };
}
