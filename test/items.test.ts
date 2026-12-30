import { defineVersions, Failure } from '@kamaalio/api-versioning';
import { z } from 'zod';

import { composeItems, streamItems } from '../src/items.ts';

const registry = defineVersions({ versions: [{ id: 1 }, { id: 2 }] });

const child = registry.model(z.strictObject({ fullName: z.string() }), {
  2: { rename: { from: 'name', to: 'fullName' } },
});

const parent = registry.model(z.object({ users: z.array(z.object({ fullName: z.string() })) }));
const options = { target: 'draft-2020-12', libraryOptions: { apiVersion: 1 } } as const;
const invalid = expect.objectContaining({ kind: Failure.configuration });

test('rejects whole-document migrations before reading items', () => {
  expect(() => streamItems(child.response, 1)).toThrow(invalid);
  const wrong = composeItems(parent.response, { missing: child.response });
  expect(() => wrong['~standard'].jsonSchema.output(options)).toThrow(invalid);
  const scalar = composeItems(registry.model(z.string()).response, {});
  expect(() => scalar['~standard'].jsonSchema.output(options)).toThrow(invalid);
});

test('reports invalid child records and skips unrelated fields', async () => {
  const schema = composeItems(parent.response, { users: child.response, other: undefined });
  const convert = streamItems(schema, 1);
  assert(convert);
  expect(await convert('other', 42)).toBe(42);
  await expect(convert('users', {})).rejects.toThrow('Invalid versioned stream item');

  const constrained = registry.model(z.strictObject({ fullName: z.string().refine(value => value.length > 1) }), {
    2: { rename: { from: 'name', to: 'fullName' } },
  });

  const response = parent.responseWithItems({ users: constrained.response });
  expect(await response['~standard'].validate({ users: [{ fullName: 'A' }] }, options)).toMatchObject({
    issues: [{ path: ['users', 0, 'fullName'] }],
  });
});

test('prefixes a pathless validation issue with the array position', async () => {
  const schema = z.object({ fullName: z.string() });

  const contract = registry.model({
    '~standard': { ...schema['~standard'], validate: () => ({ issues: [{ message: 'Rejected' }] }) },
  });

  const response = composeItems(parent.response, { users: contract.response });
  expect(await response['~standard'].validate({ users: [{ fullName: 'Ada' }] }, options)).toEqual({
    issues: [{ message: 'Rejected', path: ['users', 0] }],
  });
});
