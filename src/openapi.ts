import type { OpenAPIPlugin } from '@kamaalio/hono-standard-openapi';
import type { StandardSchemaV1 } from '@standard-schema/spec';
import { matchedRoutes } from 'hono/route';

import { documents, type Documents } from './documents.ts';
import { invalid } from './failure.ts';
import { convertResponse, validationOptions, versioning, type VersionEnv, type VersionOptions } from './middleware.ts';
import { responseSchemas } from './model.ts';
import type { Active, defineVersions, Version } from './registry.ts';
import { versionedSchemas } from './schema.ts';

type Transform = NonNullable<OpenAPIPlugin['transformRoute']>;

type Route = Parameters<Transform>[0];

type Content = NonNullable<NonNullable<Route['request']>['body']>['content'];

const success = /^2\d\d$/;

function transform<H extends readonly Version[]>(versions: ReturnType<typeof defineVersions<H>>): Transform {
  function json(content: Content, direction: 'request' | 'response') {
    const media = content['application/json'];
    const schema = media?.schema;

    if (!schema || !('~standard' in schema) || versionedSchemas.has(schema)) {
      return content;
    }

    return { ...content, 'application/json': { ...media, schema: versions.model(schema)[direction] } };
  }

  return route => {
    const responses = { ...route.responses };

    for (const [status, response] of Object.entries(responses)) {
      if (success.test(status) && 'content' in response && response.content) {
        responses[status] = { ...response, content: json(response.content, 'response') };
      }
    }

    if (!route.request) {
      return { responses };
    }

    const request = { ...route.request };

    for (const key of ['params', 'query', 'headers', 'cookies'] as const) {
      const schema = request[key];

      if (schema && !versionedSchemas.has(schema)) {
        request[key] = versions.model(schema).request;
      }
    }

    if (request.body) {
      request.body = { ...request.body, content: json(request.body.content, 'request') };
    }

    return { request, responses };
  };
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
): OpenAPIPlugin<E> & { transformRoute: Transform } & Documents<Active<H[number]>['id']> {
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
    transformRoute: transform(versions),
    routeMiddleware(route) {
      const schemas = new Map<number, { schema: StandardSchemaV1; migrations: ReadonlySet<number> }>();

      for (const [status, response] of Object.entries(route.responses)) {
        if (!success.test(status) || !('content' in response)) {
          continue;
        }

        const schema = response.content?.['application/json']?.schema;

        if (schema && '~standard' in schema) {
          const migrations = responseSchemas.get(schema);

          if (migrations?.size) {
            schemas.set(Number(status), { schema, migrations });
          }
        }
      }

      if (!schemas.size) {
        return;
      }

      return async (c, next) => {
        await next();
        const contract = schemas.get(c.res.status);

        if (contract?.migrations.has(c.get('apiVersion').id)) {
          await convertResponse(c, contract.schema);
        }
      };
    },
  };
}
