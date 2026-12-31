import { defineVersions, Failure } from '@kamaalio/api-versioning';

const configuration = expect.objectContaining({ kind: Failure.configuration });

test('features accumulate across sparse IDs independently of the default', () => {
  const versions = defineVersions({
    versions: [{ id: 1 }, { id: 3, features: ['automaticRefunds'] }, { id: 7, features: ['strictPagination'] }],
    default: 1,
  });

  expect(versions.hasFeature(1, 'automaticRefunds')).toBe(false);
  expect(versions.hasFeature(3, 'automaticRefunds')).toBe(true);
  expect(versions.hasFeature(7, 'automaticRefunds')).toBe(true);
  expect(versions.hasFeature(3, 'strictPagination')).toBe(false);
  expect(versions.hasFeature(7, 'strictPagination')).toBe(true);
});

test('first and retired releases contribute features to later versions', () => {
  const versions = defineVersions({
    versions: [
      { id: 1, features: ['a', 'b'] },
      { id: 3, retired: true, features: ['c'] },
      { id: 7, features: [] },
    ],
  });

  expect(versions.hasFeature(1, 'a')).toBe(true);
  expect(versions.hasFeature(7, 'b')).toBe(true);
  expect(versions.hasFeature(7, 'c')).toBe(true);
  // @ts-expect-error Retired IDs cannot be queried.
  expect(() => versions.hasFeature(3, 'c')).toThrow(configuration);
  // @ts-expect-error Unregistered IDs cannot be queried.
  expect(() => versions.hasFeature(4, 'a')).toThrow(configuration);
  // @ts-expect-error Names are case-sensitive.
  expect(() => versions.hasFeature(7, 'A')).toThrow(configuration);
});

test('registries without features reject all names', () => {
  const versions = defineVersions({ versions: [{ id: 1 }] });
  // @ts-expect-error No features were declared.
  expect(() => versions.hasFeature(1, 'a')).toThrow(configuration);
});

test('rejects malformed or repeated introductions', () => {
  for (const features of [[''], ['  '], ['a', 'a'], [42], [Symbol('invalid')], null, 'a']) {
    // @ts-expect-error Exercise invalid JavaScript declarations.
    expect(() => defineVersions({ versions: [{ id: 1, features }] })).toThrow(configuration);
  }

  expect(() => {
    defineVersions({
      versions: [
        { id: 1, retired: true, features: ['a'] },
        { id: 2, features: ['a'] },
      ],
    });
  }).toThrow(configuration);
});

test('snapshots dynamic histories and their feature arrays', () => {
  const features = ['a'];
  const history: { id: number; features?: string[] }[] = [{ id: 1, features }];
  const versions = defineVersions({ versions: history });
  features[0] = 'b';
  history.length = 0;
  expect(versions.hasFeature(1, 'a')).toBe(true);
  expect(() => versions.hasFeature(1, 'b')).toThrow(configuration);
  expect(versions.defaultVersion.features).toEqual(['a']);
  expect(Object.isFrozen(versions.defaultVersion.features)).toBe(true);
});
