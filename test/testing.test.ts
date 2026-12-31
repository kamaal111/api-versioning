import { change, defineVersions } from '@kamaalio/api-versioning';
import { assertCompatibility } from '@kamaalio/api-versioning/testing';
import { z } from 'zod';

const current = { fullName: 'Ada' };
const old = { name: 'Ada' };
const first = { request: old, response: old };
const latest = { request: current, response: current };
const schema = z.strictObject({ fullName: z.string() });

const user = defineVersions({ versions: [{ id: 1 }, { id: 2 }] }).model(schema, {
  2: { rename: { from: 'name', to: 'fullName' } },
});

const fixtures = { current, versions: { 1: first, 2: latest } };

test('checks the README rename in both directions', async () => {
  await assertCompatibility(user, structuredClone(fixtures));
  expect(fixtures.current).toEqual({ fullName: 'Ada' });
});

test('requires unchanged versions and distinguishes retired and unknown IDs', async () => {
  const extended = defineVersions({ versions: [{ id: 1, retired: true }, { id: 2 }, { id: 7 }] }).model(schema);
  const stale = { ...fixtures, versions: { ...fixtures.versions, 9: latest } };
  // @ts-expect-error missing unchanged v7
  await expect(assertCompatibility(extended, stale)).rejects.toThrow(/missing.*7.*retired.*1.*unknown.*9/i);
});

test('runs asynchronous mappings across retired steps and distinguishes inputs and outputs', async () => {
  const model = defineVersions({ versions: [{ id: 1 }, { id: 4, retired: true }, { id: 7 }] }).model(
    z.strictObject({ count: z.number(), enabled: z.boolean() }),
    {
      4: change({
        previousSchema: z.string().transform(async s => Number(s)),
        upgrade: async count => ({ count }),
        downgrade: async ({ count }) => String(count),
      }),
      7: { add: { field: 'enabled', requestDefault: false } },
    },
  );

  const value = { count: 42, enabled: true };
  await expect(
    assertCompatibility(model, {
      current: value,
      versions: {
        1: { request: '42', response: 42, parsed: { count: 42, enabled: false } },
        7: { request: value, response: value },
      },
    }),
  ).resolves.toBeUndefined();
});

test('reports invalid requests and preserves thrown causes', async () => {
  await expect(
    // @ts-expect-error wrong wire input
    assertCompatibility(user, { ...fixtures, versions: { 1: { ...first, request: { name: 42 } }, 2: latest } }),
  ).rejects.toThrow(/v1 request.*name/);
  const cause = new Error('bad mapping');
  await expect(
    assertCompatibility(
      {
        ...user,
        serialize: async () => {
          throw cause;
        },
      },
      fixtures,
    ),
  ).rejects.toMatchObject({ cause, message: expect.stringContaining('v1 response') });
});

test.each([
  [{ fullName: 'Ada' }, 'name'],
  [{ name: 'Ada', extra: true }, 'extra'],
  [{ name: 'Grace' }, 'name'],
])('rejects broken responses %j', async (value, path) => {
  const broken = defineVersions({ versions: [{ id: 1 }, { id: 2 }] }).model(schema, {
    2: change({ previousSchema: z.record(z.string(), z.unknown()), upgrade: () => current, downgrade: () => value }),
  });

  await expect(assertCompatibility(broken, fixtures)).rejects.toThrow('v1 response at $.' + path);
});

export async function rejectedTypes() {
  // @ts-expect-error wrong current shape
  await assertCompatibility(user, { ...fixtures, current: old });
  // @ts-expect-error wrong historical response
  await assertCompatibility(user, { current, versions: { 1: { ...first, response: current }, 2: latest } });
  // @ts-expect-error unknown ID
  await assertCompatibility(user, { current, versions: { ...fixtures.versions, 3: latest } });
}

test('reports response issues with structured paths and root issues', async () => {
  const issues = [{ message: 'invalid', path: [{ key: 'name' }] }, { message: 'missing' }];

  await expect(assertCompatibility({ ...user, serialize: async () => ({ issues }) }, fixtures)).rejects.toMatchObject({
    cause: issues,
    message: expect.stringContaining('v1 response validation failed: name.invalid, missing'),
  });
});

test('awaits nested async downgrades', async () => {
  const step = change({ previousSchema: schema, upgrade: value => value, downgrade: async value => value });
  const model = defineVersions({ versions: [{ id: 1 }, { id: 2 }, { id: 3 }] }).model(schema, { 2: step, 3: step });

  await expect(
    assertCompatibility(model, { current, versions: { 1: latest, 2: latest, 3: latest } }),
  ).resolves.toBeUndefined();
});

test('detects changes within arrays without mutating fixtures', async () => {
  const model = defineVersions({ versions: [{ id: 1 }] }).model(z.array(z.string()));
  const request = Object.freeze(['Ada']);

  await expect(
    assertCompatibility(model, { current: ['Ada'], versions: { 1: { request: [...request], response: ['Grace'] } } }),
  ).rejects.toThrow('v1 response at $.0');
});

test('adding an unchanged active version invalidates existing fixtures', async () => {
  const extended = defineVersions({ versions: [{ id: 1 }, { id: 2 }, { id: 3 }] }).model(schema, {
    2: { rename: { from: 'name', to: 'fullName' } },
  });

  // @ts-expect-error v3 has no fixture
  await expect(assertCompatibility(extended, fixtures)).rejects.toThrow('missing IDs 3');
});

test('rejects a lossy upgrade without a parsed override', async () => {
  const model = defineVersions({ versions: [{ id: 1 }, { id: 2 }] }).model(z.object({ enabled: z.boolean() }), {
    2: { add: { field: 'enabled', requestDefault: false } },
  });

  const value = { enabled: true };

  await expect(
    assertCompatibility(model, {
      current: value,
      versions: { 1: { request: {}, response: {} }, 2: { request: value, response: value } },
    }),
  ).rejects.toThrow('v1 request at $.enabled');
});
