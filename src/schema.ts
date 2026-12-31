import type { StandardJSONSchemaV1 as JSONSpec, StandardSchemaV1 as Schema } from '@standard-schema/spec';

import { Failure, invalid } from './failure.ts';

export const Kind = { rename: 'rename', add: 'add', custom: 'custom' } as const;

export function rename<const F extends string, const T extends string>(options: { from: F; to: T }) {
  return { ...options, kind: Kind.rename };
}

export function add<const F extends string, const D>(options: { field: F; requestDefault: D }) {
  return { ...options, kind: Kind.add };
}

/**
 * Define a custom conversion between two consecutive versions.
 *
 * @param options - Earlier schema and conversion functions.
 * @param options.previousSchema - Standard Schema that validates the earlier payload.
 * @param options.upgrade - Map its validated output to input for the newer version.
 * @param options.downgrade - Map a newer value back to input for the earlier schema.
 * @returns A change declaration for the newer version's ID in `defineModel`.
 *
 * @example
 * ```ts
 * const changes = {
 *   2: change({
 *     previousSchema: z.object({ name: z.string() }),
 *     upgrade: ({ name }) => ({ profile: { name } }),
 *     downgrade: ({ profile }) => ({ name: profile.name }),
 *   }),
 * };
 * ```
 */
export function change<S extends Schema, T>(options: {
  previousSchema: S;
  upgrade: (value: Schema.InferOutput<S>) => T | Promise<T>;
  downgrade: (value: T) => Schema.InferInput<S> | Promise<Schema.InferInput<S>>;
}) {
  return { change: { ...options, kind: Kind.custom } };
}

export type Simple = ReturnType<typeof rename> | ReturnType<typeof add>;

type Document = ReturnType<JSONSpec.Converter['input']>;

type Raw = Schema.InferInput<Schema>;

type Documented = Schema & { '~standard': { jsonSchema?: JSONSpec.Converter } };

function converter(schema: Documented) {
  const json = schema['~standard'].jsonSchema;

  if (!json) {
    throw { kind: Failure.documentation, message: 'Supply Standard JSON Schema conversion for OpenAPI' };
  }

  return json;
}

/** Recognize explicit model contracts without relying on schema vendor strings. */
export const versionedSchemas = new WeakSet<Schema>();

export function createStandardSchema<I, O>(options: {
  validate: Schema<I, O>['~standard']['validate'];
  jsonSchema: JSONSpec.Converter;
}): Schema<I, O> & JSONSpec<I, O> {
  const schema: Schema<I, O> & JSONSpec<I, O> = {
    '~standard': {
      version: 1,
      vendor: 'api-versioning',
      validate: options.validate,
      jsonSchema: options.jsonSchema,
    },
  };

  versionedSchemas.add(schema);

  return schema;
}

export function wrapper<I, O>(
  input: Schema,
  output: Schema,
  validate: Schema<I, O>['~standard']['validate'],
): Schema<I, O> & JSONSpec<I, O> {
  return createStandardSchema<I, O>({
    validate,
    jsonSchema: {
      input: options => converter(input).input(options),
      output: options => converter(output).output(options),
    },
  });
}

export function record(value: Raw): value is Document {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export const responses = new WeakMap<Schema, { source: Schema; active: Set<number>; ids: Set<number> }>();
const unsupported = 'Supply previousSchema for unsupported object constraints';

function isString(value: Raw): value is string {
  return typeof value === 'string';
}

function validDefault(type: Raw, value: Raw) {
  return (
    (type === 'number' && Number.isFinite(value)) ||
    (type === 'string' && isString(value)) ||
    (type === 'boolean' && (value === true || value === false))
  );
}

export function derive(current: Documented, step: Simple, apiVersion: number): JSONSpec.Converter {
  const json = current['~standard'].jsonSchema;

  if (!json) {
    return invalid(unsupported);
  }

  const options = { target: 'draft-2020-12', libraryOptions: { apiVersion } } as const;

  function convert(doc: Document) {
    const fields = doc.properties;

    if (
      doc.type !== 'object' ||
      !record(fields) ||
      Object.keys(doc).some(k => {
        return ![
          '$schema',
          'type',
          'properties',
          'required',
          'additionalProperties',
          'description',
          'title',
          'examples',
          'example',
        ].includes(k);
      })
    ) {
      return invalid(unsupported);
    }

    const properties = new Map(Object.entries(fields));
    const required = new Set(Array.isArray(doc.required) ? doc.required : []);

    if (step.kind === Kind.rename) {
      const field = properties.get(step.to);

      if (!field || properties.has(step.from)) {
        return invalid(
          'Unknown or colliding rename' + ' in version ' + apiVersion + ': ' + step.from + ' -> ' + step.to,
        );
      }

      properties.set(step.from, field);
      properties.delete(step.to);

      if (required.delete(step.to)) {
        required.add(step.from);
      }
    } else {
      const field = properties.get(step.field);

      if (!record(field) || !validDefault(field.type, step.requestDefault)) {
        return invalid('Invalid field or request default in version ' + apiVersion + ': ' + step.field);
      }

      properties.delete(step.field);
      required.delete(step.field);
    }

    const { example: _example, examples: _examples, ...base } = doc;

    return { ...base, properties: Object.fromEntries(properties), required: [...required] };
  }

  convert(json.input(options));

  return { input: opts => convert(json.input(opts)), output: opts => convert(json.output(opts)) };
}
