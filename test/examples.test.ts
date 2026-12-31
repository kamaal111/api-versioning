import { change, defineModel, defineVersions, type InferModel, type InferWire } from '@kamaalio/api-versioning';
import { versionedResponse, versioning, type VersionEnv } from '@kamaalio/api-versioning/hono';
import { type } from 'arktype';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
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

app.get('/user', versionedResponse(user.response), c => c.json({ fullName: 'Ada' }));

test.each([
  { id: '1', expected: { name: 'Ada' } },
  { id: '2', expected: { fullName: 'Ada' } },
])('selects the v$id response using X-API-Version', async ({ id, expected }) => {
  const response = await app.request('/user', { headers: { 'X-API-Version': id } });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(expected);
});

test('preserves status and custom headers but removes stale body metadata', async () => {
  const api = new Hono<VersionEnv<typeof versions>>();
  api.use(versioning(versions));
  api.post('/user', versionedResponse(user.response), c => {
    return c.json({ fullName: 'Ada' }, 201, { Location: '/user', ETag: '"current"', 'Content-Length': '18' });
  });

  const response = await api.request('/user', { method: 'POST', headers: { 'X-API-Version': '1' } });

  expect(response.status).toBe(201);
  expect(response.headers.get('Location')).toBe('/user');
  expect(response.headers.has('ETag')).toBe(false);
  expect(response.headers.has('Content-Length')).toBe(false);
  expect(await response.json()).toEqual({ name: 'Ada' });
});

test.each([
  { fullName: 'ada', unchanged: true },
  { fullName: ' Ada ', unchanged: false },
  { fullName: 'ADA', unchanged: false },
])('keeps body headers only for byte-identical JSON ($fullName)', async ({ fullName, unchanged }) => {
  const api = new Hono<VersionEnv<typeof versions>>();
  const length = String(JSON.stringify({ fullName }).length);
  api.use(versioning(versions));
  api.get('/user', versionedResponse(z.object({ fullName: z.string().trim().toLowerCase() })), c => {
    return c.json({ fullName }, 200, { ETag: '"current"', 'Content-Length': length });
  });

  const response = await api.request('/user', { headers: { 'X-API-Version': '2' } });

  expect(response.headers.get('ETag')).toBe(unchanged ? '"current"' : null);
  expect(response.headers.get('Content-Length')).toBe(unchanged ? length : null);
  expect(await response.json()).toEqual({ fullName: 'ada' });
});

test('rejects a schema output that cannot produce a JSON body', async () => {
  const api = new Hono<VersionEnv<typeof versions>>();
  api.use(versioning(versions));
  api.get('/invalid', versionedResponse(z.string().transform(() => undefined)), c => c.json('invalid'));

  const response = await api.request('/invalid');

  expect(response.status).toBe(500);
  expect(await response.text()).toBe('Invalid versioned response');
});

test('passes through text and empty responses and sends invalid output to the error handler', async () => {
  const api = new Hono<VersionEnv<typeof versions>>();
  api.use(versioning(versions));
  api.use(versionedResponse(user.response));
  api.onError((_, c) => c.text('Invalid output', 500));
  api.get('/text', c => c.text('ok'));
  api.get('/empty', c => c.body(null, 204));
  api.get('/invalid', c => c.json({ fullName: 42 }));

  expect(await (await api.request('/text')).text()).toBe('ok');
  expect((await api.request('/empty')).status).toBe(204);
  expect((await api.request('/invalid')).status).toBe(500);
});

test('uses the default hook, lets routes override it and falls back to HTTPException', async () => {
  const api = new Hono<VersionEnv<typeof versions>>();
  const invalid = { fullName: 42 };
  const errors: Error[] = [];

  api.onError((error, c) => {
    errors.push(error);

    return c.text(error.message, 500);
  });
  api.use(
    versioning(versions, {
      defaultHook: (result, c) => c.json({ target: result.target, version: c.get('apiVersion').id }, 500),
    }),
  );
  api.get('/default', versionedResponse(user.response), c => c.json(invalid));
  api.get(
    '/override',
    versionedResponse(user.response, (result, c) => {
      return Promise.resolve(c.text(result.error.length ? 'invalid' : 'ok', 502));
    }),
    c => c.json(invalid),
  );
  api.get(
    '/fallback',
    versionedResponse(user.response, () => undefined),
    c => c.json(invalid),
  );

  const response = await api.request('/default');
  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({ target: 'response', version: 2 });

  const override = await api.request('/override');
  expect(override.status).toBe(502);
  expect(await override.text()).toBe('invalid');

  const fallback = await api.request('/fallback');
  expect(fallback.status).toBe(500);
  expect(await fallback.text()).toBe('Invalid versioned response');
  expect(errors).toHaveLength(1);
  expect(errors[0]).toBeInstanceOf(HTTPException);
  expect(errors[0]).toMatchObject({ status: 500, cause: expect.any(Array) });
});

test('generates migration notes for a client upgrading from v1 to v5', () => {
  const versions = defineVersions({ versions: [{ id: 1 }, { id: 3 }, { id: 5 }] });

  const user = versions.model(z.strictObject({ fullName: z.string() }), {
    3: {
      rename: { from: 'name', to: 'fullName' },
      description: 'Send fullName instead of name and read fullName in responses.',
    },
  });

  const entries = versions.changelog({ models: { User: user }, from: 1, to: 5 });

  expect(entries).toStrictEqual([
    {
      version: 3,
      model: 'User',
      kind: 'rename',
      description: 'Send fullName instead of name and read fullName in responses.',
    },
  ]);
  expectTypeOf<InferWire<typeof user, 1>>().toEqualTypeOf<{ name: string }>();
  expectTypeOf<InferModel<typeof user>>().toEqualTypeOf<{ fullName: string }>();
});

test('negotiated versions control refunds without publishing feature names', async () => {
  const payments = defineVersions({
    versions: [{ id: 1 }, { id: 3, features: ['automaticRefunds'] }, { id: 7 }],
    default: 1,
  });

  const api = new Hono<VersionEnv<typeof payments>>();
  api.use(versioning(payments));
  api.post('/payments/cancel', c => {
    return c.json({ refund: payments.hasFeature(c.get('apiVersion').id, 'automaticRefunds') });
  });

  for (const [id, refund] of [
    [undefined, false],
    ['1', false],
    ['3', true],
    ['7', true],
  ] as const) {
    const response = await api.request('/payments/cancel', {
      method: 'POST',
      headers: id ? { 'X-API-Version': id } : {},
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ refund });
  }

  expect(await (await api.request('/versions')).json()).toEqual({ default: 1, minimum: 1, latest: 7, required: false });
});
