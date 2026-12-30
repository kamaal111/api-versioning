import { type SchemaOrReference, composition } from '@kamaalio/hono-standard-openapi';
import type { StandardSchemaV1 as Schema } from '@standard-schema/spec';

import { invalid } from './failure.ts';
import { responses } from './schema.ts';

type Raw = Schema.InferInput<Schema>;

function contract(value: SchemaOrReference): value is Schema {
  return '~standard' in value;
}

/** Resolve nested conversions at route registration, including explicitly wrapped parents. */
export function needsMigration(schema: Schema, id: number): boolean {
  const model = responses.get(schema);

  if (model) {
    if (!model.active.has(id)) {
      return invalid('Incompatible model registry for version ' + id);
    }

    return model.ids.has(id) || needsMigration(model.source, id);
  }

  const node = composition(schema);

  if (!node) {
    return false;
  }

  if (node.kind === 'array') {
    return needsMigration(node.items, id);
  }

  const members = node.kind === 'object' ? Object.values(node.properties) : node.schemas;

  return members.some(member => contract(member) && needsMigration(member, id));
}

/** Stream only independent field values. A parent migration requires a complete document. */
export function streamItems(schema: Schema, id: number) {
  if (!needsMigration(schema, id)) {
    return undefined;
  }

  const model = responses.get(schema);
  const node = composition(model?.source ?? schema);

  if (model?.ids.has(id) || node?.kind !== 'object') {
    return invalid('A whole-response migration cannot run on a structured stream');
  }

  const convert = async (field: string, item: Raw) => {
    const member = node.properties[field];

    if (!member || !contract(member) || (item === null && node.nullable.includes(field))) {
      return item;
    }

    const child = composition(member);
    const target = child?.kind === 'array' ? child.items : member;
    const result = await target['~standard'].validate(item, { libraryOptions: { apiVersion: id } });

    if (result.issues) {
      throw new TypeError('Invalid versioned stream item', { cause: result.issues });
    }

    return result.value;
  };

  convert.fields = true;

  return convert;
}
