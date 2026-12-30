import { defineVersions } from '@kamaalio/api-versioning';
import { arraySchema, objectSchema } from '@kamaalio/hono-standard-openapi';
import { z } from 'zod';

import { streamItems } from '../src/items.ts';

const registry = defineVersions({ versions: [{ id: 1 }, { id: 2 }, { id: 3 }] });

const child = registry.model(
  z.object({ name: z.string().overwrite(v => v + '!'), currency: z.string(), nickname: z.string().optional() }),
  {
    2: { steps: [{ rename: { from: 'old', to: 'name' } }, { add: { field: 'currency', requestDefault: 'EUR' } }] },
    3: { rename: { from: 'alias', to: 'nickname' } },
  },
);

test('migrates nested records once and rejects incompatible streams', async () => {
  const page = registry.model(objectSchema({ users: arraySchema(child.response) }));
  const convert = streamItems(page.response, 1);
  assert(convert);
  const row = { name: 'Ada', currency: 'EUR' };
  expect(await convert('users', row)).toEqual({ old: 'Ada!' });
  expect(await convert('unrelated', 1)).toBe(1);
  await expect(convert('users', {})).rejects.toThrow('Invalid versioned stream item');
  expect(await page.serialize(1, { users: [row] })).toEqual({ value: { users: [{ old: 'Ada!' }] } });
  expect(await child.parse(1, { old: 'Ada' })).toEqual({ value: { name: 'Ada!', currency: 'EUR' } });
  expect(() => streamItems(child.response, 1)).toThrow('whole-response');
  expect(() => streamItems(child.response, 4)).toThrow('Incompatible');
});

test('discovers intersections, nullable fields and optional-only objects', async () => {
  const { allOf } = await import('@kamaalio/hono-standard-openapi');
  const schema = objectSchema({ item: allOf([child.response]) }, { nullable: ['item'] });
  const convert = streamItems(schema, 1);
  assert(convert);
  expect(await convert('item', null)).toBeNull();
  expect(await convert('item', { name: 'Ada', currency: 'EUR' })).toEqual({ old: 'Ada!' });

  const optional = registry.model(z.object({ nickname: z.string().optional() }), {
    2: { rename: { from: 'alias', to: 'nickname' } },
  });

  expect(await optional.serialize(1, {})).toEqual({ value: {} });
});

test('downgrades a nested child before renaming its parent field', async () => {
  const page = registry.model(objectSchema({ user: child.response }), { 2: { rename: { from: 'owner', to: 'user' } } });
  expect(await page.serialize(1, { user: { name: 'Ada', currency: 'EUR' } })).toEqual({
    value: { owner: { old: 'Ada!' } },
  });

  const request = registry.model(objectSchema({ user: child.request }), {
    2: { rename: { from: 'owner', to: 'user' } },
  });

  expect(await request.parse(1, { owner: { old: 'Ada' } })).toEqual({
    value: { user: { name: 'Ada!', currency: 'EUR' } },
  });
});
