import { change, defineModel, defineVersions, type InferModel, type InferWire } from '@kamaalio/api-versioning';
import { z } from 'zod';

const versions = defineVersions({ versions: [{ id: 1 }, { id: 3, retired: true }, { id: 5 }] });

const user = versions.model(
  z.strictObject({ fullName: z.string(), active: z.boolean(), hidden: z.boolean(), level: z.number() }),
  {
    3: {
      steps: [
        { rename: { from: 'name', to: 'fullName' }, description: 'Use fullName' },
        { add: { field: 'hidden', requestDefault: false } },
        { add: { field: 'active', requestDefault: true }, description: 'Added active' },
      ],
    },
    5: { add: { field: 'level', requestDefault: 0 }, description: 'Added level' },
  },
);

const upgrade = vi.fn<(value: string) => number>((value: string) => Number(value));
const downgrade = vi.fn<(value: number) => string>((value: number) => String(value));

const price = defineModel({
  versions,
  schema: z.number(),
  changes: { 3: { ...change({ previousSchema: z.string(), upgrade, downgrade }), description: 'Use numbers' } },
});

const models = { User: user, Price: price };

const intermediate = [
  { version: 3, model: 'User', kind: 'rename', description: 'Use fullName' },
  { version: 3, model: 'User', kind: 'add', description: 'Added active' },
  { version: 3, model: 'Price', kind: 'custom', description: 'Use numbers' },
];

const latest = { version: 5, model: 'User', kind: 'add', description: 'Added level' };

test('orders documented operations by version, supplied model order and step order', () => {
  const entries = versions.changelog({ models, from: 1, to: 5 });
  expect(entries).toStrictEqual([...intermediate, latest]);
  expect(JSON.parse(JSON.stringify(entries))).toStrictEqual(entries);
  expect(upgrade).not.toHaveBeenCalled();
  expect(downgrade).not.toHaveBeenCalled();
  expectTypeOf<InferModel<typeof price>>().toEqualTypeOf<number>();
  expectTypeOf<InferWire<typeof price, 1>>().toEqualTypeOf<string>();
});

test('includes retired changes through the upper bound and excludes the lower bound', () => {
  expect(versions.changelog({ models, from: 1, to: 3 })).toEqual(intermediate);
  expect(versions.changelog({ models, from: 3, to: 5 })).toEqual([latest]);
});

test('returns independent results', () => {
  const entries = versions.changelog({ models, from: 3, to: 5 });

  for (const entry of entries) {
    entry.description = 'edited';
  }

  entries.pop();
  expect(versions.changelog({ models, from: 3, to: 5 })).toEqual([latest]);
});

test('returns empty histories', () => {
  expect(versions.changelog({ models, from: 3, to: 3 })).toEqual([]);
  expect(versions.changelog({ models: {}, from: 1, to: 5 })).toEqual([]);
  expect(versions.changelog({ models: { Text: versions.model(z.string()) }, from: 1, to: 5 })).toEqual([]);
});

test.each([
  [5, 1],
  [2, 5],
  [1, 4],
  [2, 2],
])('rejects invalid bounds %i to %i', (from, to) => {
  // @ts-expect-error Runtime callers can supply arbitrary IDs.
  expect(() => versions.changelog({ models, from, to })).toThrow(expect.objectContaining({ kind: 'configuration' }));
});
