import type { Context, MiddlewareHandler } from 'hono';
import { basePath } from 'hono/route';

import { Failure, type Active, type defineVersions, type Version } from './registry.ts';

type Registry<H extends readonly Version[]> = ReturnType<typeof defineVersions<H>>;

interface Env<V> {
  Variables: { apiVersion: V };
}

export type VersionEnv<R extends { versions: readonly Version[] }> = Env<Active<R['versions'][number]>>;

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
  header?: string;
  discovery?: boolean;
  requireVersion?: R;
  failOnInvalidVersion?:
    | boolean
    | {
        handle(failure: InvalidVersion | (true extends R ? Missing : never), c: Context): Response | Promise<Response>;
      }['handle'];
}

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
