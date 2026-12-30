import type { StandardJSONSchemaV1 as JSONSpec, StandardSchemaV1 as Schema } from '@standard-schema/spec';

import { invalid } from './failure.ts';
import { createStandardSchema, record } from './schema.ts';

type Contract = Schema & JSONSpec;

type Raw = Schema.InferInput<Schema>;

type Children = ReadonlyMap<string, Contract>;

/** Track only active versions that actually need conversion. */
export const responseSchemas = new WeakMap<Schema, ReadonlySet<number>>();
const streams = new WeakMap<Schema, Children>();

export type Items<T> = {
  [K in keyof T as NonNullable<T[K]> extends readonly Raw[] ? K : never]?: NonNullable<
    T[K]
  > extends readonly (infer I)[]
    ? Schema<I, Raw> & JSONSpec
    : never;
};

export function streamItems(schema: Schema, id: number) {
  const children = streams.get(schema);

  if (!responseSchemas.get(schema)?.has(id)) {
    return undefined;
  }

  if (!children) {
    return invalid('A whole-response migration cannot run on a structured stream');
  }

  return async (field: string, item: Raw) => {
    const child = children.get(field);

    if (!child || !responseSchemas.get(child)?.has(id)) {
      return item;
    }

    const result = await child['~standard'].validate(item, { libraryOptions: { apiVersion: id } });

    if (result.issues) {
      throw new TypeError('Invalid versioned stream item', { cause: result.issues });
    }

    return result.value;
  };
}

export function composeItems<T>(parent: Schema<T, Raw> & JSONSpec, fields: Partial<Record<string, Contract>>) {
  if (responseSchemas.get(parent)?.size) {
    return invalid('Compose array items on a parent without whole-response migrations');
  }

  const children = new Map<string, Contract>();
  const ids = new Set<number>();

  for (const [key, child] of Object.entries(fields)) {
    if (!child) {
      continue;
    }

    children.set(key, child);
    const changes = responseSchemas.get(child);

    if (!changes) {
      return invalid('Use a model response for array items');
    }

    for (const id of changes) {
      ids.add(id);
    }
  }

  const source = parent['~standard'];

  const schema = createStandardSchema<T, Raw>({
    jsonSchema: {
      input: source.jsonSchema.input,
      output(options) {
        const doc = source.jsonSchema.output(options);

        if (!record(doc.properties)) {
          return invalid('Expected an object with inline properties');
        }

        const properties = { ...doc.properties };

        for (const [key, child] of children) {
          const array = properties[key];

          if (!record(array) || array.type !== 'array') {
            return invalid('Expected an inline array property');
          }

          properties[key] = { ...array, items: child['~standard'].jsonSchema.output(options) };
        }

        return { ...doc, properties };
      },
    },
    async validate(value, options) {
      const result = await source.validate(value, options);

      if (result.issues || !record(result.value)) {
        return result;
      }

      const output = { ...result.value };

      for (const [key, child] of children) {
        const items = output[key];

        if (!Array.isArray(items)) {
          continue;
        }

        const values: Raw[] = [];

        for (const item of items) {
          const parsed = await child['~standard'].validate(item, options);

          if (parsed.issues) {
            return {
              issues: parsed.issues.map(issue => ({ ...issue, path: [key, values.length, ...(issue.path ?? [])] })),
            };
          }

          values.push(parsed.value);
        }

        output[key] = values;
      }

      return { value: output };
    },
  });

  streams.set(schema, children);
  responseSchemas.set(schema, ids);

  return schema;
}
