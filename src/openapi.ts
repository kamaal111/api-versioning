import type { OpenAPIPlugin } from '@kamaalio/hono-standard-openapi';
import { matchedRoutes } from 'hono/route';

import { routes } from './availability.ts';
import { documents, type Documents } from './documents.ts';
import { invalid } from './failure.ts';
import { needsMigration, streamItems } from './items.ts';
import { convertValue, validationOptions, versioning, type VersionEnv, type VersionOptions } from './middleware.ts';
import type { Active, defineVersions, Version } from './registry.ts';
import { versionedSchemas } from './schema.ts';

/**
 * Define static routes that can be shared by apps using the same version registry.
 * Create a separate apiVersioning plugin for each app to isolate document handlers.
 */
export function createVersionedRoute<const H extends readonly Version[]>(
  versions: ReturnType<typeof defineVersions<H>>,
): ReturnType<typeof routes<H>> {
  return routes<H>(versions.versions);
}

/**
 * Select the request version and convert successful JSON responses on this app and its mounted routes.
 * Plain schemas participate automatically. Declare model.request and model.response for migrations.
 *
 * @param versions - Registry created by `defineVersions`.
 * @param options - Header, discovery and failure handling settings. The plugin enables
 * `responseHeader` and `vary` by default. Set `negotiation: false` when upstream middleware already sets `apiVersion`.
 * @returns A plugin for `StandardOpenAPIHono` that sets `c.get('apiVersion')` before validation.
 *
 * @example
 * ```ts
 * const versions = defineVersions({ versions: [{ id: 1 }, { id: 2 }] });
 * const app = new StandardOpenAPIHono({
 *   plugins: [apiVersioning(versions, { requireVersion: true })],
 * });
 * app.get('/current', c => c.json(c.get('apiVersion')));
 * ```
 */
export function apiVersioning<
  const H extends readonly Version[],
  R extends boolean = false,
  E extends VersionEnv<{ versions: H }> = VersionEnv<{ versions: H }>,
>(
  versions: ReturnType<typeof defineVersions<H>>,
  options?: ((VersionOptions<R> & { negotiation?: true }) | { negotiation: false }) & {
    /** Exact public request paths that use the default contract without version headers. */
    exclude?: readonly string[];
  },
): OpenAPIPlugin<E> & Documents<Active<H[number]>['id']> & { route: ReturnType<typeof routes<H>> } {
  const handlers = new Set<object>();
  const migrations = new WeakMap<object, Set<number>>();

  const negotiate =
    options?.negotiation !== false
      ? versioning<H, R, E>(versions, { responseHeader: true, vary: true, ...options })
      : undefined;

  return {
    ...documents<H>(versions, handlers),
    route: createVersionedRoute(versions),
    name: 'api-versioning',
    async middleware(c, next) {
      // A later matching document must never exempt an earlier API handler.
      if (handlers.size) {
        const first = matchedRoutes(c).find(route => route.method === 'GET');

        if (first && handlers.has(first.handler)) {
          return next();
        }
      }

      if (options?.exclude?.includes(c.req.path)) {
        c.set('apiVersion', versions.defaultVersion);

        return next();
      }

      if (negotiate) {
        return negotiate(c, next);
      }

      const selected = c.get('apiVersion');

      if (!versions.activeVersions.some(entry => entry.id === selected?.id)) {
        return invalid('Set an active apiVersion before running the OpenAPI plugin');
      }

      return next();
    },
    validationOptions,
    transformSchema(schema, context) {
      const selected = versionedSchemas.has(schema) ? schema : versions.model(schema)[context.direction];

      if (context.direction === 'response') {
        const ids = new Set(versions.activeVersions.map(entry => entry.id).filter(id => needsMigration(selected, id)));
        migrations.set(selected, ids);
      }

      return selected;
    },
    transformStream(schema, c) {
      return streamItems(schema, c.get('apiVersion').id);
    },
    transformResponse(schema, c) {
      if (migrations.get(schema)?.has(c.get('apiVersion').id)) {
        return value => convertValue(c, schema, value);
      }
    },
  };
}
