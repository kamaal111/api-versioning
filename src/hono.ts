import type { Context, MiddlewareHandler } from 'hono';
import { basePath } from 'hono/route';

import { Failure, type Active, type defineVersions, type Version } from './registry.ts';

type Registry<H extends readonly Version[]> = ReturnType<typeof defineVersions<H>>;

interface Env<V> {
  Variables: { apiVersion: V };
}

/**
 * Type the Hono context variable `apiVersion` as an active entry from the registry.
 *
 * @example
 * ```ts
 * const app = new Hono<VersionEnv<typeof versions>>();
 * app.use(versioning(versions));
 * app.get('/version', c => c.json(c.get('apiVersion')));
 * ```
 */
export type VersionEnv<R extends { versions: readonly Version[] }> = Env<Active<R['versions'][number]>>;

/**
 * Select the request's API version for a dynamic model schema.
 *
 * @param c - Hono context after `versioning` has resolved the request.
 * @returns Standard Schema options containing the active version ID.
 *
 * @example
 * ```ts
 * const input = await c.req.json();
 * const result = await user.request['~standard'].validate(input, validationOptions(c));
 * ```
 */
export function validationOptions<E extends Env<Version>>(c: Context<E>) {
  return { libraryOptions: { apiVersion: c.get('apiVersion').id } };
}

interface InvalidVersion {
  kind: typeof Failure.malformed | typeof Failure.retired | typeof Failure.unknown;
}

interface Missing {
  kind: typeof Failure.missing;
}

interface VersionOptions<R extends boolean> {
  /** Request header to read. Defaults to `X-API-Version`. */
  header?: string;
  /** Serve GET /versions under the base path without requiring a version. Defaults to true. */
  discovery?: boolean;
  /** Reject missing headers instead of using the registry default. Defaults to false. */
  requireVersion?: R;
  /** Use true for HTTP 400 (default), a callback for a custom response, or false to fall back to the default version. Missing required headers still fail. */
  failOnInvalidVersion?:
    | boolean
    | {
        handle(failure: InvalidVersion | (true extends R ? Missing : never), c: Context): Response | Promise<Response>;
      }['handle'];
}

/**
 * Resolve the API version before running downstream Hono handlers.
 *
 * @param registry - Registry created by `defineVersions`.
 * @param options - Header, discovery and failure handling settings.
 * @returns Middleware that sets `c.get('apiVersion')` to the active entry or responds directly.
 * Invalid versions produce an HTTP 400 response by default.
 *
 * @example
 * ```ts
 * const app = new Hono<VersionEnv<typeof versions>>();
 * app.use(versioning(versions, { requireVersion: true }));
 * app.get('/current', c => c.json({ id: c.get('apiVersion').id }));
 * ```
 */
export function versioning<const H extends readonly Version[], R extends boolean = false>(
  registry: Registry<H>,
  options?: VersionOptions<R>,
): MiddlewareHandler<Env<Active<H[number]>>> {
  const { header = 'X-API-Version', requireVersion = false } = options ?? {};
  const policy: VersionOptions<boolean>['failOnInvalidVersion'] = options?.failOnInvalidVersion ?? true;
  const defaultVersion = registry.defaultVersion;

  const discovery = { ...registry.discovery, required: requireVersion };

  return async (c, next) => {
    if (
      options?.discovery !== false &&
      c.req.method === 'GET' &&
      c.req.path === basePath(c).replace(/\/$/, '') + '/versions'
    ) {
      return c.json(discovery);
    }

    const value = c.req.header(header);

    const result =
      value === undefined && requireVersion ? ({ kind: Failure.missing } as const) : registry.resolve(value);

    if (!result.kind) {
      c.set('apiVersion', result.version);
    } else if (policy === false && result.kind !== Failure.missing) {
      c.set('apiVersion', defaultVersion);
    } else if (policy !== true && policy !== false) {
      return policy({ kind: result.kind }, c);
    } else {
      return c.json({ error: result.kind }, 400);
    }

    await next();
  };
}
