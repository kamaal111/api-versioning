import type { OpenAPIRoute } from '@kamaalio/hono-standard-openapi';
import type { MiddlewareHandler } from 'hono';

import { invalid } from './failure.ts';
import type { VersionEnv } from './middleware.ts';
import type { Version } from './registry.ts';

type Route = OpenAPIRoute['route'];

interface Range<I extends number> {
  since?: I;
  until?: I;
}

const availability = new WeakMap<object, (id: number) => boolean>();

export function included(metadata: Route['metadata'], id: number) {
  return metadata ? (availability.get(metadata)?.(id) ?? true) : true;
}

export function routes<H extends readonly Version[]>(history: H) {
  const ids = new Set(history.map(entry => entry.id));

  /** Restrict an operation to registered IDs from since (inclusive) to until (exclusive). */
  return function route<const R extends Route & Range<H[number]['id']>>(config: R) {
    const { since, until, ...operation } = config;

    if ((since !== undefined && !ids.has(since)) || (until !== undefined && !ids.has(until))) {
      return invalid('Select registered route version bounds');
    }

    if (since !== undefined && until !== undefined && since >= until) {
      return invalid('Route since must be less than until');
    }

    const available = (id: number) => (since === undefined || id >= since) && (until === undefined || id < until);
    const metadata = { ...config.metadata };
    availability.set(metadata, available);

    const guard: MiddlewareHandler<VersionEnv<{ versions: H }>> = async (c, next) => {
      return available(c.get('apiVersion').id) ? next() : c.notFound();
    };

    const existing = config.middleware;
    const middleware = [guard, ...[existing ?? []].flat()];

    return { ...operation, metadata, middleware };
  };
}
