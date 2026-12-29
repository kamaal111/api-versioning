import type { OpenAPIPlugin } from '@kamaalio/hono-standard-openapi';
import type { StandardSchemaV1 } from '@standard-schema/spec';
import { matchedRoutes } from 'hono/route';

import { documents, type Documents } from './documents.ts';
import { invalid } from './failure.ts';
import { convertResponse, validationOptions, versioning, type VersionEnv, type VersionOptions } from './middleware.ts';
import { responseSchemas } from './model.ts';
import type { Active, defineVersions, Version } from './registry.ts';

/**
 * Select the request version and convert successful JSON responses on this app and its mounted routes.
 * Declare `model.request` on the request body and `model.response` on each versioned response status.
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
): OpenAPIPlugin<E> & Documents<Active<H[number]>['id']> {
  const handlers = new Set<object>();

  const negotiate =
    options?.negotiation !== false
      ? versioning<H, R, E>(versions, { responseHeader: true, vary: true, ...options })
      : undefined;

  return {
    ...documents<H>(versions, handlers),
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
    routeMiddleware(route) {
      const schemas = new Map<number, StandardSchemaV1>();

      for (const [status, response] of Object.entries(route.responses)) {
        if (!/^2\d\d$/.test(status) || !('content' in response)) {
          continue;
        }

        const schema = response.content?.['application/json']?.schema;

        if (schema && '~standard' in schema && responseSchemas.has(schema)) {
          schemas.set(Number(status), schema);
        }
      }

      if (!schemas.size) {
        return;
      }

      return async (c, next) => {
        await next();
        const schema = schemas.get(c.res.status);

        if (schema) {
          await convertResponse(c, schema);
        }
      };
    },
  };
}
