import assert from 'node:assert/strict';
import util from 'node:util';

import type { StandardSchemaV1 as Schema } from '@standard-schema/spec';

import type { InferModel, InferWire } from './model.ts';

type Raw = Schema.InferInput<Schema>;

interface Model {
  activeVersions: readonly { id: number }[];
  wireSchemas: Record<number, Schema>;
  parse(id: number, value: Raw): Promise<Schema.Result<unknown>>;
  serialize(id: number, value: Raw): Promise<Schema.Result<unknown>>;
}

interface Fixtures<M extends Model> {
  current: InferModel<M>;
  versions: {
    [I in M['activeVersions'][number]['id']]: {
      request: InferWire<M, I>;
      response: Schema.InferOutput<M['wireSchemas'][I]>;
      parsed?: InferModel<M>;
    };
  };
}

function difference(expected: Raw, actual: Raw, path = '$', seen = new Set<object>()): string {
  if (expected instanceof Object && actual instanceof Object && !seen.has(expected)) {
    seen.add(expected);
    const a = new Map<string, Raw>(Object.entries(expected));
    const b = new Map<string, Raw>(Object.entries(actual));

    for (const key of new Set([...a.keys(), ...b.keys()])) {
      const next = path + '.' + key;

      if (!Object.hasOwn(expected, key) || !Object.hasOwn(actual, key)) {
        return next;
      }

      const left: Raw = a.get(key);
      const right: Raw = b.get(key);

      if (!util.isDeepStrictEqual(left, right)) {
        return difference(left, right, next, seen);
      }
    }
  }

  return path;
}

async function check(label: string, run: () => Promise<Schema.Result<unknown>>, expected: Raw) {
  const result = await run().catch((cause: Raw) => {
    throw new Error(label + ' threw', { cause });
  });

  if (result.issues) {
    const details = result.issues
      .map(issue => {
        const path = (issue.path ?? []).map(part => String(part instanceof Object ? part.key : part));

        return [...path, issue.message].join('.');
      })
      .join(', ');

    throw new Error(label + ' validation failed: ' + details, { cause: result.issues });
  }

  try {
    assert.deepStrictEqual(result.value, expected);
  } catch (cause) {
    throw new Error(label + ' at ' + difference(expected, result.value) + '\n' + String(cause), { cause });
  }
}

/**
 * Check every active version against independent request and response examples.
 * @param model - A versioned model with its full history.
 * @param fixtures - Current value and one request/response pair per active ID.
 * Set a pair's parsed value to override the expected upgraded request.
 * @throws An error identifying missing or stale fixtures, validation failures or differences.
 */
export async function assertCompatibility<M extends Model>(model: M, fixtures: Fixtures<NoInfer<M>>): Promise<void> {
  type Id = M['activeVersions'][number]['id'];

  const ids: Id[] = model.activeVersions.map(v => v.id);
  const active = new Set(ids.map(String));
  const keys = Object.keys(fixtures.versions);
  const missing = ids.filter(id => !Object.hasOwn(fixtures.versions, id));
  const extra = keys.filter(key => !active.has(key));
  const retired = extra.filter(key => Object.hasOwn(model.wireSchemas, key));
  const unknown = extra.filter(key => !Object.hasOwn(model.wireSchemas, key));

  if (missing.length || extra.length) {
    throw new Error(
      'Compatibility fixtures: ' +
        Object.entries({ missing, retired, unknown })
          .filter(([, values]) => values.length)
          .map(([kind, values]) => kind + ' IDs ' + values.join(', '))
          .join('; '),
    );
  }

  for (const id of ids) {
    const fixture = fixtures.versions[id];
    await check(
      'v' + id + ' request',
      async () => model.parse(id, structuredClone(fixture.request)),
      'parsed' in fixture ? fixture.parsed : fixtures.current,
    );
    await check(
      'v' + id + ' response',
      async () => model.serialize(id, structuredClone(fixtures.current)),
      fixture.response,
    );
  }
}
