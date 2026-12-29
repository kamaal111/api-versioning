import type { StandardSchemaV1 } from '@standard-schema/spec';
import type { Context, MiddlewareHandler } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { basePath } from 'hono/route';

import { Failure, type Active, type defineVersions, type Version } from './registry.ts';

type Registry<H extends readonly Version[]> = ReturnType<typeof defineVersions<H>>;

/** Handle a failed response validation or return nothing to use Hono's HTTPException. */
export type ResponseErrorHook = (
  result: { success: false; target: 'response'; data: unknown; error: readonly StandardSchemaV1.Issue[] },
  c: Context<Env<Version>>,
) => Response | undefined | Promise<Response | undefined>;

interface Env<V> {
  Variables: { apiVersion: V; apiVersionResponseHook?: ResponseErrorHook };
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
  /** Handle invalid response data unless the route supplies its own hook. */
  defaultHook?: ResponseErrorHook;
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

    if (options?.defaultHook) {
      c.set('apiVersionResponseHook', options.defaultHook);
    }

    await next();
  };
}

/**
 * Convert successful JSON responses after the handler runs. Register after
 * versioning and inside any compression or caching middleware.
 *
 * @example
 * ```ts
 * app.get('/user', versionedResponse(user.response), c => c.json({ fullName: 'Ada' }));
 * ```
 */
export function versionedResponse(schema: StandardSchemaV1, hook?: ResponseErrorHook): MiddlewareHandler<Env<Version>> {
  return async (c, next) => {
    await next();

    const response = c.res;

    if (
      !response.ok ||
      !response.body ||
      response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json'
    ) {
      return;
    }

    const original = new Uint8Array(await response.arrayBuffer());
    const value: unknown = JSON.parse(new TextDecoder().decode(original));
    const result = await schema['~standard'].validate(value, validationOptions(c));

    if (result.issues) {
      clearBodyHeaders(response);

      const handle = hook ?? c.get('apiVersionResponseHook');
      const replacement = await handle?.({ success: false, target: 'response', data: value, error: result.issues }, c);

      if (replacement) {
        c.res = replacement;

        return;
      }

      throw new HTTPException(500, { message: 'Invalid versioned response', cause: result.issues });
    }

    const serialized = JSON.stringify(result.value);

    if (serialized === undefined) {
      clearBodyHeaders(response);

      throw new HTTPException(500, { message: 'Invalid versioned response' });
    }

    const body = new TextEncoder().encode(serialized);

    if (original.length !== body.length || original.some((byte, index) => byte !== body[index])) {
      clearBodyHeaders(response);
    }

    c.res = new Response(body, {
      status: response.status,
      statusText: response.statusText,
      headers: { 'Content-Type': 'application/json' },
    });
  };
}

function clearBodyHeaders(response: Response) {
  response.headers.delete('content-length');
  response.headers.delete('etag');
}
