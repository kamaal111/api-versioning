import { Hono } from 'hono';
import * as v from 'valibot';
import { z } from 'zod';

import { price, pricePage, prices, versions } from './prices.ts';
import { versioning } from '../src/hono.ts';
import {
  type InferModel,
  type InferActiveVersion,
  type InferWire,
  change,
  defineModel,
  defineVersions,
  Failure,
} from '../src/index.ts';
import type { InferVersion } from '../src/registry.ts';

const withRetiredV1 = [{ id: 1, retired: true }, { id: 2 }, { id: 3 }] as const;

const canonical = { market_price: 12, currency: 'EUR' };

const cases = [
  { id: 1, body: { price: 12 } },
  { id: 2, body: { market_price: 12 } },
  { id: 3, body: canonical },
] as const;

function post(app: ReturnType<typeof prices>['app'], header: string, body: Record<string, string | number>) {
  return app.request('/prices', {
    method: 'POST',
    headers: { 'X-API-Version': header, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

test('keeps documents isolated when generating multiple versions from one app', () => {
  const { specification } = prices(() => {});
  const first = specification(1);
  expect(specification(3).paths).not.toEqual(first.paths);
  expect(specification(1)).toEqual(first);
  expect(() => price.request['~standard'].jsonSchema.input({ target: 'draft-2020-12' })).toThrow(
    'Pass an active apiVersion in libraryOptions',
  );
});

test('isolates concurrent requests in one handler', async () => {
  const observe = vi.fn<(value: typeof canonical) => void>();
  const { app } = prices(observe);
  await Promise.all(
    cases.map(async ({ id, body }) => {
      const response = await post(app, String(id), body);
      expect(response.status).toBe(200);
      expect(await response.json()).toStrictEqual(body);
    }),
  );
  expect(observe.mock.calls).toEqual([[canonical], [canonical], [canonical]]);
  const usd = { ...canonical, currency: 'USD' };
  expect(await (await post(app, '3', usd)).json()).toEqual(usd);
});

test('renames and removes fields without mutating frozen inputs', async () => {
  const original = Object.freeze({ price: 12 });
  const current = Object.freeze({ ...canonical });

  expect(await price.parse(1, original)).toEqual({ value: canonical });
  expect(await price.serialize(1, current)).toEqual({ value: original });
  expect(original).toEqual({ price: 12 });
  expect(current).toEqual(canonical);
});

test('rejects invalid wire input before calling the handler', async () => {
  const observe = vi.fn<(value: typeof canonical) => void>();
  const { app } = prices(observe);

  for (const [header, body] of [
    ['1', { market_price: 12 }],
    ['1', { price: '12' }],
    ['1', { price: 12, market_price: 99 }],
    ['1', { price: 12, currency: 'USD' }],
    ['1', { price: 12, extra: 1 }],
    ['2', canonical],
    ['3', { market_price: 12 }],
  ] as const) {
    expect((await post(app, header, body)).status).toBe(422);
  }

  expect((await post(app, '1, 2', canonical)).status).toBe(400);
  expect(observe).not.toHaveBeenCalled();
});

test.each(cases)('documents both wire directions for v$id', ({ id, body }) => {
  const { specification } = prices(() => {});
  const { paths } = specification(id);
  expect(paths).not.toHaveProperty('/versions');
  const operation = paths?.['/prices']?.post;
  const keys = Object.keys(body);

  const page = JSON.parse(JSON.stringify(paths?.['/prices']?.get?.responses?.[200])).content['application/json'].schema;

  expect(page.required).toEqual(['entries', 'next_cursor']);
  expect(Object.keys(page.properties.entries.items.properties)).toEqual(keys);
  expect(page.properties.entries.items.required).toEqual(keys);

  for (const part of [operation?.requestBody, operation?.responses?.[200]]) {
    const schema = JSON.parse(JSON.stringify(part)).content['application/json'].schema;
    expect(Object.keys(schema.properties)).toEqual(keys);
    expect(schema.required).toEqual(keys);
  }
});

test.each(cases)('preserves paginated sources for v$id', async ({ id, body }) => {
  const page = { entries: [{ ...canonical }], next_cursor: 'abc123' };
  Object.freeze(page.entries[0]);
  Object.freeze(page.entries);
  Object.freeze(page);

  const wire = { entries: [body], next_cursor: 'abc123' };
  expect(await pricePage.serialize(id, page)).toEqual({ value: wire });
  expect(await pricePage.parse(id, wire)).toEqual({ value: page });
  expect(page.entries).toEqual([canonical]);
});

test('uses the default only when the header is absent', () => {
  const registry = defineVersions({ versions: withRetiredV1, default: 2 });
  expect(registry.resolve().version?.id).toBe(2);
  expect(registry.resolve('3').version?.id).toBe(3);
  expect(registry.resolve('').kind).toBe(Failure.malformed);
  expect(registry.resolve('1').kind).toBe(Failure.retired);
  expect(registry.resolve('4').kind).toBe(Failure.unknown);
});

test('distinguishes version failures', () => {
  const registry = defineVersions({ versions: withRetiredV1 });
  expect(versions.resolve().version?.name).toBe('Original');
  expect(registry.resolve().version?.id).toBe(3);
  expect(registry.resolve('1').kind).toBe(Failure.retired);
  expect(registry.resolve('4').kind).toBe(Failure.unknown);

  for (const header of ['', '01', '-1', '0', '1.2', '1, 1', 'foo', '9007199254740992']) {
    expect(registry.resolve(header).kind).toBe(Failure.malformed);
  }
});

test('requires at least one active version', () => {
  // @ts-expect-error All versions are retired.
  expect(() => defineVersions({ versions: [{ id: 1, retired: true }] })).toThrow(
    expect.objectContaining({ kind: Failure.configuration }),
  );
});

test('rejects invalid definitions at setup', () => {
  for (const ids of [[1, 1], [2, 1], [0], [1.5], [Number.MAX_SAFE_INTEGER + 1]]) {
    expect(() => defineVersions({ versions: ids.map(id => ({ id })) })).toThrow(
      expect.objectContaining({ kind: Failure.configuration }),
    );
  }

  // @ts-expect-error Retired defaults are invalid.
  expect(() => defineVersions({ versions: withRetiredV1, default: 1 })).toThrow(
    expect.objectContaining({ kind: Failure.configuration }),
  );
  const schema = z.strictObject({ a: z.string(), b: z.string() });
  // @ts-expect-error Colliding historical field.
  expect(() => defineModel({ versions, schema, changes: { 2: { rename: { from: 'a', to: 'b' } } } })).toThrow(
    expect.objectContaining({ kind: Failure.configuration }),
  );
  expect(() => {
    return defineModel({ versions, schema: v.string(), changes: { 2: { rename: { from: 'x', to: 'length' } } } });
  }).toThrow(expect.objectContaining({ kind: Failure.configuration }));
});

test('supports explicit lossy mappings and async Valibot validation without JSON Schema', async () => {
  const schema = v.strictObjectAsync({ amount: v.number(), currency: v.string() });

  const model = defineModel({
    versions,
    schema,
    changes: {
      2: change({
        previousSchema: v.strictObject({ price: v.number() }),
        upgrade: old => ({ amount: old.price, currency: 'EUR' }),
        downgrade: current => ({ price: current.amount }),
      }),
    },
  });

  expect(await model.parse(1, { price: 12 })).toMatchObject({ value: { amount: 12, currency: 'EUR' } });
  expect(await model.serialize(1, { amount: 12, currency: 'USD' })).toMatchObject({ value: { price: 12 } });
  expect((await model.parse(1, { price: '12' })).issues).toBeDefined();
  expect(() => model.schemaFor(1)['~standard'].jsonSchema.input({ target: 'draft-2020-12' })).toThrow(
    expect.objectContaining({ kind: Failure.documentation }),
  );
});

test('infers metadata and historical fields', async () => {
  expectTypeOf<InferModel<typeof price>>().toEqualTypeOf<typeof canonical>();
  expectTypeOf<InferWire<typeof price, 1>>().toExtend<{ price: number }>();
  expectTypeOf<InferVersion<typeof limited>>().toEqualTypeOf<1 | 2 | 3>();
  expectTypeOf<InferActiveVersion<typeof limited>>().toEqualTypeOf<2 | 3>();
  expectTypeOf(versions.versions[0].name).toEqualTypeOf<'Original'>();
  const parsed = await price.parse(1, { price: 12 });

  if (parsed.issues) {
    throw parsed.issues;
  }

  expectTypeOf(parsed.value).toEqualTypeOf<typeof canonical>();
  const output = await price.serialize(1, canonical);

  if (output.issues) {
    throw output.issues;
  }

  expectTypeOf(output.value).toExtend<{ price: number }>();
});

const amountSchema = z.strictObject({ amount: z.number() });
const addAmount = { add: { field: 'amount', requestDefault: 0 } } as const;

export async function rejectedTypes() {
  const schema = amountSchema;
  defineVersions({ versions: [{ id: 19 }, { id: 20 }] });
  // @ts-expect-error Versions must increase.
  defineVersions({ versions: [{ id: 12 }, { id: 11 }] });
  // @ts-expect-error Only positive integers are valid.
  defineVersions({ versions: [{ id: 0 }] });
  // @ts-expect-error Duplicate IDs are ambiguous.
  defineVersions({ versions: [{ id: 1 }, { id: 1 }] });
  const model = defineModel({ versions: limited, schema, changes: {} });
  // @ts-expect-error Retired versions are only available through historical schemas.
  await model.serialize(1, { amount: 3 });
  // @ts-expect-error unknown rename target
  defineModel({ versions, schema, changes: { 2: { rename: { from: 'price', to: 'amunt' } } } });
  // @ts-expect-error invalid default
  defineModel({ versions, schema, changes: { 2: { add: { field: 'amount', requestDefault: '0' } } } });
  // @ts-expect-error Operation descriptions must be strings.
  versions.model(schema, { 2: { ...addAmount, description: 42 } });
}

test('keeps migrations through a retired intermediate version', async () => {
  const registry = defineVersions({ versions: [{ id: 1 }, { id: 2, retired: true }, { id: 3 }] });
  expect(registry.resolve('2').kind).toBe(Failure.retired);

  const model = defineModel({
    versions: registry,
    schema: z.strictObject({ current: z.number() }),
    changes: { 2: { rename: { from: 'original', to: 'middle' } }, 3: { rename: { from: 'middle', to: 'current' } } },
  });

  expect(await model.parse(1, { original: 3 })).toEqual({ value: { current: 3 } });
  expect(await model.serialize(1, { current: 3 })).toEqual({ value: { original: 3 } });
  expect(await model.schemaFor(2)['~standard'].validate({ middle: 3 })).toEqual({ value: { middle: 3 } });
});

test('delegates historical validation to async schema refinements once per operation', async () => {
  const schema = z.strictObject({
    amount: z.number().refine(async value => value > 0, 'Expected a positive amount'),
    currency: z.string(),
  });

  const validate = vi.spyOn(schema['~standard'], 'validate');

  const model = defineModel({
    versions,
    schema,
    changes: {
      2: { rename: { from: 'price', to: 'amount' } },
      3: { add: { field: 'currency', requestDefault: 'EUR' } },
    },
  });

  const previous = model.schemaFor(1)['~standard'];
  expect((await previous.validate({ price: -1 })).issues?.[0]).toMatchObject({
    message: 'Expected a positive amount',
    path: ['price'],
  });
  expect(await model.parse(1, { price: 2 })).toEqual({ value: { amount: 2, currency: 'EUR' } });
  expect((await model.serialize(1, { amount: -1, currency: 'USD' })).issues).toBeDefined();
  expect(validate).toHaveBeenCalledTimes(3);
});

test('applies canonical refinements after upgrading a valid wire shape', async () => {
  const model = defineModel({
    versions,
    schema: z.strictObject({ amount: z.number().refine(n => n > 0) }),
    changes: { 2: { rename: { from: 'price', to: 'amount' } } },
  });

  expect((await model.parse(1, { price: -1 })).issues).toBeDefined();
  expect(await model.parse(3, { amount: 1 })).toEqual({ value: { amount: 1 } });
});

const header = 'X-API-Version';
const limited = defineVersions({ versions: withRetiredV1, default: 2 });

test('rejects invalid headers by default and with explicit strict mode', async () => {
  for (const options of [{ header }, { header, failOnInvalidVersion: true }]) {
    const app = new Hono().get('/', versioning(limited, options), c => c.json(c.get('apiVersion').id));

    for (const [value, error] of [
      ['1', Failure.retired],
      ['4', Failure.unknown],
      ['1, 2', Failure.malformed],
    ] as const) {
      const response = await app.request('/', { headers: { [header]: value } });
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error });
    }

    expect(await (await app.request('/')).json()).toBe(2);
  }
});

test('uses the default for invalid versions only when opted in', async () => {
  const app = new Hono().get('/', versioning(limited, { header, failOnInvalidVersion: false }), c => {
    return c.json(c.get('apiVersion').id);
  });

  for (const value of ['1', '4', 'abc', '1, 2']) {
    expect(await (await app.request('/', { headers: { [header]: value } })).json()).toBe(2);
  }

  expect(await (await app.request('/', { headers: { [header]: '3' } })).json()).toBe(3);
});

test('requires explicit headers even with recovery enabled', async () => {
  const app = new Hono()
    .use(versioning(limited, { requireVersion: true, failOnInvalidVersion: false }))
    .get('/', c => c.json(c.get('apiVersion').id));

  const response = await app.request('/');
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: Failure.missing });
  expect(await (await app.request('/', { headers: { [header]: '9' } })).json()).toBe(2);
  expect(await (await app.request('/versions')).json()).toEqual({ required: true, default: 2, minimum: 2, latest: 3 });
});

test('lets a callback return a custom response before the handler', async () => {
  const app = new Hono().get(
    '/',
    versioning(limited, { header, failOnInvalidVersion: (failure, c) => c.json({ reason: failure.kind }, 422) }),
    c => c.text('ok'),
  );

  const response = await app.request('/', { headers: { [header]: '1' } });
  expect(response.status).toBe(422);
  expect(await response.json()).toEqual({ reason: Failure.retired });
  expect(await (await app.request('/')).text()).toBe('ok');
});

test('discovers active bounds without exposing metadata or requiring a valid header', async () => {
  const { app } = prices(() => {});
  const result = await app.request('/versions', { headers: { [header]: 'invalid' } });
  expect(result.status).toBe(200);
  expect(await result.json()).toStrictEqual({ default: 1, minimum: 1, latest: 3, required: false });
});

test('excludes retired boundaries and defaults to the latest active version', async () => {
  const registry = defineVersions({
    versions: [{ id: 1, retired: true }, { id: 2 }, { id: 5 }, { id: 6, retired: true }],
  });

  const app = new Hono().use(versioning(registry, { header }));
  const result = await app.request('/versions');
  expect(await result.json()).toStrictEqual({ default: 5, minimum: 2, latest: 5, required: false });
});

test('limits discovery to the mounted GET path', async () => {
  const api = new Hono().use(versioning(limited, { requireVersion: true }));
  const app = new Hono().route('/api', api);

  expect((await app.request('/api/versions')).status).toBe(200);
  expect((await app.request('/api/nested/versions')).status).toBe(400);
  expect((await app.request('/api/versions', { method: 'POST' })).status).toBe(400);
  expect((await app.request('/versions')).status).toBe(404);
});

test('disables discovery without disabling negotiation', async () => {
  const app = new Hono().use(versioning(limited, { header, discovery: false })).get('/active', c => {
    return c.json(c.get('apiVersion').id);
  });

  expect((await app.request('/versions')).status).toBe(404);
  expect(await (await app.request('/active')).json()).toBe(2);
});

test('uses the latest active contract and default header without options', async () => {
  const registry = defineVersions({ versions: [{ id: 9 }, { id: 10 }, { id: 12, retired: true }] });

  const app = new Hono().use(versioning(registry)).get('/', c => {
    expectTypeOf(c.get('apiVersion').id).toEqualTypeOf<9 | 10>();

    return c.json(c.get('apiVersion').id);
  });

  expect(await (await app.request('/')).json()).toBe(10);
  expect(await (await app.request('/', { headers: { [header]: '9' } })).json()).toBe(9);
});

test('passes missing to a callback only when required', async () => {
  const app = new Hono()
    .use(
      versioning(limited, {
        requireVersion: true,
        failOnInvalidVersion: (failure, c) => c.json({ reason: failure.kind }, 422),
      }),
    )
    .get('/', c => c.text('ok'));

  expect(await (await app.request('/')).json()).toEqual({ reason: Failure.missing });
});

test('rejects changes outside the registered successors', () => {
  // @ts-expect-error The initial version has no predecessor.
  expect(() => defineModel({ versions, schema: amountSchema, changes: { 1: addAmount } })).toThrow(
    'Changes must introduce a registered successor version',
  );
  // @ts-expect-error Version 4 is unregistered.
  expect(() => defineModel({ versions, schema: amountSchema, changes: { 4: addAmount } })).toThrow(
    'Changes must introduce a registered successor version',
  );
});

test('rejects an unknown model version', () => {
  // @ts-expect-error JavaScript callers can supply an unregistered ID.
  expect(() => price.schemaFor(4)).toThrow('Unknown model version');
});

test('requires both directions of a custom change', () => {
  const schema = z.string();
  // @ts-expect-error A custom change cannot omit the downgrade mapping.
  const incomplete = change<typeof schema, string>({ previousSchema: schema, upgrade: value => value });
  expect(() => defineModel({ versions, schema, changes: { 2: incomplete } })).toThrow(
    'Supply prior schema and both mappings',
  );
});

test.each([
  z.object({ amount: z.number() }).meta({ id: 'Named' }),
  z.object({ amount: z.number() }).meta({ minProperties: 1 }),
])('requires an explicit previous schema for unsupported object or field constraints', schema => {
  const changes = { 2: { rename: { from: 'price', to: 'amount' } } } as const;
  expect(() => defineModel({ versions, schema, changes })).toThrow('Supply previousSchema');
});

test('rejects non-finite numeric defaults', () => {
  const changes = { 2: { add: { field: 'amount', requestDefault: Infinity } } } as const;
  expect(() => defineModel({ versions, schema: amountSchema, changes })).toThrow('Invalid field or request default');
});

test.each([true, false])('applies numeric and boolean defaults including %s', async active => {
  const model = defineModel({
    versions,
    schema: z.strictObject({ amount: z.number(), active: z.boolean() }),
    changes: {
      2: addAmount,
      3: { add: { field: 'active', requestDefault: active } },
    },
  });

  expect(await model.parse(1, {})).toEqual({ value: { amount: 0, active } });
});

test('rejects non-object requests before renaming fields', async () => {
  expect(await price.parse(1, null)).toEqual({ issues: [{ message: 'Expected object' }] });
});

test('reports the original field when a rename source is missing', async () => {
  expect(await price.parse(1, {})).toMatchObject({ issues: [{ path: ['price'] }] });
});

test('preserves validation issues without a field path across renames', async () => {
  const model = defineModel({
    versions,
    schema: {
      '~standard': {
        ...amountSchema['~standard'],
        validate: () => ({ issues: [{ message: 'Invalid total' }] }),
      },
    },
    changes: { 2: { rename: { from: 'price', to: 'amount' } } },
  });

  expect(await model.parse(1, { price: 12 })).toEqual({ issues: [{ message: 'Invalid total' }] });
});

const legacyPrice = defineModel({
  versions,
  schema: z.strictObject({ amount: z.number(), currency: z.string() }),
  changes: {
    2: change({
      previousSchema: z.number(),
      upgrade: amount => ({ amount }),
      downgrade: current => current.amount,
    }),
    3: { add: { field: 'currency', requestDefault: 'EUR' } },
  },
});

test('applies simple downgrades before custom response mappings', async () => {
  expect(await legacyPrice.serialize(1, { amount: 12, currency: 'EUR' })).toEqual({ value: 12 });
});

test('rejects non-object responses before a chained downgrade', () => {
  expect(() => legacyPrice.responseSchema(1)['~standard'].validate(null)).toThrow('Expected object');
});
