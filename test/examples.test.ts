import { change, defineModel, defineVersions, type InferModel, type InferWire } from '@kamaalio/api-versioning';
import { versioning, type VersionEnv } from '@kamaalio/api-versioning/hono';
import { type } from 'arktype';
import { Hono } from 'hono';
import * as v from 'valibot';
import { z } from 'zod';

const versions = defineVersions({ versions: [{ id: 1 }, { id: 2 }] });

// Valibot accepts any v1 string. ArkType checks the trimmed name, so whitespace alone fails in v2.
const user = defineModel({
  versions,
  schema: type({ fullName: 'string > 0' }),
  changes: {
    2: change({
      previousSchema: v.strictObject({ name: v.string() }),
      upgrade: ({ name }) => ({ fullName: name.trim() }),
      downgrade: ({ fullName }) => ({ name: fullName }),
    }),
  },
});

test('upgrades Valibot input to an ArkType model and serializes it back to v1', async () => {
  expectTypeOf<InferModel<typeof user>>().toEqualTypeOf<{ fullName: string }>();
  expectTypeOf<InferWire<typeof user, 1>>().toEqualTypeOf<{ name: string }>();
  expect(await user.parse(1, { name: ' Ada ' })).toMatchObject({ value: { fullName: 'Ada' } });
  expect(await user.serialize(1, { fullName: 'Ada' })).toMatchObject({ value: { name: 'Ada' } });
});

test('rejects invalid Valibot input and names that become empty after upgrade', async () => {
  expect((await user.parse(1, { name: 42 })).issues).toBeDefined();
  expect((await user.parse(1, { name: '   ' })).issues).toBeDefined();
});

// Keep integer cents in the handler and round once when converting a legacy euro amount.
const price = defineModel({
  versions,
  schema: z.strictObject({ cents: z.int() }),
  changes: {
    2: change({
      previousSchema: z.strictObject({ euros: z.number() }),
      upgrade: ({ euros }) => ({ cents: Math.round(euros * 100) }),
      downgrade: ({ cents }) => ({ euros: cents / 100 }),
    }),
  },
});

test('converts v1 euros to integer cents and back', async () => {
  expect(await price.parse(1, { euros: 12.5 })).toEqual({ value: { cents: 1250 } });
  expect(await price.serialize(1, { cents: 1250 })).toEqual({ value: { euros: 12.5 } });
});

// Middleware stores the selected version on the request context before the route reads it.
const app = new Hono<VersionEnv<typeof versions>>();

app.use(versioning(versions));

app.get('/user', async c => {
  const result = await user.serialize(c.get('apiVersion').id, { fullName: 'Ada' });

  if (result.issues) {
    throw result.issues;
  }

  return c.json(result.value);
});

test.each([
  { id: '1', expected: { name: 'Ada' } },
  { id: '2', expected: { fullName: 'Ada' } },
])('selects the v$id response using X-API-Version', async ({ id, expected }) => {
  const response = await app.request('/user', { headers: { 'X-API-Version': id } });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(expected);
});
