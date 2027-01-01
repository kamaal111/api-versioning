import { defineVersions, Failure } from '@kamaalio/api-versioning';
import { versioning } from '@kamaalio/api-versioning/hono';
import { apiVersioning, createVersionedRoute } from '@kamaalio/api-versioning/openapi';
import { StandardOpenAPIHono } from '@kamaalio/hono-standard-openapi';
import { Hono } from 'hono';
import { load } from 'js-yaml';
import { z } from 'zod';

const registry = defineVersions({
  versions: [{ id: 1 }, { id: 2 }, { id: 3, retired: true }, { id: 5 }, { id: 8 }],
  default: 1,
});

const config = { openapi: '3.1.1', info: { title: 'Sync' } };
const base = { method: 'get', path: '/bootstrap', responses: { 200: { description: 'OK' } } } as const;

test.each([true, false])(
  'guards mounted operations before authentication and validation with upstream=%s',
  async upstream => {
    const plugin = apiVersioning(registry, upstream ? { negotiation: false } : {});
    const app = new StandardOpenAPIHono({ plugins: [plugin] });
    const child = new StandardOpenAPIHono();
    let calls = 0;
    child.openapi(
      plugin.route({
        ...base,
        since: 2,
        until: 8,
        request: { query: z.object({ key: z.string() }) },
        middleware: async (c, next) => {
          calls++;

          if (!c.req.header('Authorization')) {
            return c.body(null, 401);
          }

          return next();
        },
      }),
      c => c.text(c.req.valid('query').key, 200),
    );
    app.route('/sync', child);
    const root = upstream ? new Hono().use(versioning(registry)).route('/', app) : app;

    const request = (id: number, query = '', auth = false) => {
      return root.request('/sync/bootstrap' + query, {
        headers: { 'X-API-Version': String(id), Authorization: auth ? 'authorized' : '' },
      });
    };

    expect((await request(1)).status).toBe(404);
    expect((await request(8)).status).toBe(404);
    expect(calls).toBe(0);
    expect((await request(2)).status).toBe(401);
    expect((await request(2, '', true)).status).toBe(400);
    expect(await (await request(5, '?key=ok', true)).text()).toBe('ok');
  },
);

test('shares one static route across apps with independent plugins', async () => {
  let calls = 0;

  const route = createVersionedRoute(registry)({
    ...base,
    since: 2,
    until: 8,
    request: { query: z.object({ key: z.string() }) },
    middleware: async (_c, next) => {
      calls++;

      return next();
    },
  });

  function createApp() {
    const plugin = apiVersioning(registry);
    const app = new StandardOpenAPIHono({ plugins: [plugin] });
    app.openapi(route, c => c.text(c.req.valid('query').key, 200));

    return { app, plugin };
  }

  for (const { app, plugin } of [createApp(), createApp()]) {
    for (const version of [1, 2, 5, 8] as const) {
      const available = version === 2 || version === 5;
      const before = calls;

      const response = await app.request(available ? '/bootstrap?key=ok' : '/bootstrap', {
        headers: { 'X-API-Version': String(version) },
      });

      const doc = plugin.getDocument(app, config, { version });

      expect(response.status).toBe(available ? 200 : 404);
      expect(calls - before).toBe(available ? 1 : 0);
      expect(Object.keys(doc.paths ?? {})).toEqual(available ? ['/bootstrap'] : []);
    }
  }
});

test.each([
  ['standalone', createVersionedRoute(registry)],
  ['plugin', apiVersioning(registry).route],
] as const)('%s builder validates bounds at registration', (_, route) => {
  expect(() => route({ ...base, since: 3 })).not.toThrow();

  for (const range of [
    { since: 2, until: 2 },
    { since: 5, until: 1 },
  ] as const) {
    expect(() => route({ ...base, ...range })).toThrow(expect.objectContaining({ kind: Failure.configuration }));
  }
  // @ts-expect-error Only registered IDs can be bounds.

  expect(() => route({ ...base, since: 4 })).toThrow(expect.objectContaining({ kind: Failure.configuration }));
});

test('filters nested contracts for every publisher including latest aliases', async () => {
  const plugin = apiVersioning(registry);
  const app = new StandardOpenAPIHono({ plugins: [plugin] });
  const child = new StandardOpenAPIHono();
  child.openapi({ ...base, path: '/status', metadata: { audience: 'all' } }, c => c.text('ok', 200));
  child.openapi(plugin.route({ ...base, since: 3 }), c => c.text('ok', 200));
  child.openapi(plugin.route({ ...base, path: '/legacy', until: 3 }), c => c.text('ok', 200));
  app.route('/sync', child);
  const docs = plugin.documents(app, config, { formats: ['json', 'yaml'] });
  docs.mount(app, '/docs', { aliases: ['/latest'] });
  plugin.doc(app, '/spec', config);

  for (const version of [1, 2, 5, 8] as const) {
    const doc = plugin.getDocument(app, config, { version });
    expect(Object.keys(doc.paths ?? {}).sort()).toEqual([
      version < 3 ? '/sync/legacy' : '/sync/bootstrap',
      '/sync/status',
    ]);

    for (const format of ['json', 'yaml'] as const) {
      expect(load(await docs.render(format, { version }))).toEqual(doc);
      expect(load(await (await app.request('/docs/v' + version + '.' + format)).text())).toEqual(doc);
    }
  }

  for (const path of ['/latest.yaml', '/spec.json', '/docs.json']) {
    expect(load(await (await app.request(path)).text())).toEqual(plugin.getDocument(app, config));
  }
});

test('keeps shared components when hiding bootstrap and exposes it automatically in V3', async () => {
  const plugin = apiVersioning(defineVersions({ versions: [{ id: 1 }, { id: 2 }, { id: 3 }] }));
  const app = new StandardOpenAPIHono({ plugins: [plugin] });
  const shared = z.object({ ok: z.boolean() }).meta({ id: 'Status' });
  const privateSchema = z.object({ items: z.string() }).meta({ id: 'Bootstrap' });
  const response = (schema: z.ZodType) => ({ description: 'Result', content: { 'application/json': { schema } } });
  app.openapi({ ...base, path: '/status', responses: { 200: response(shared) } }, c => c.json({ ok: true }, 200));
  app.openapi(
    plugin.route({ ...base, since: 2, responses: { 200: response(privateSchema), 400: response(shared) } }),
    c => c.json({ items: 'ok' }, 200),
  );
  const docs = plugin.getDocuments(app, config);
  expect(Object.keys(docs.get(1)?.components?.schemas ?? {})).toEqual(['Status']);

  for (const id of [2, 3] as const) {
    expect(docs.get(id)?.components?.schemas).toHaveProperty('Bootstrap');
    expect((await app.request('/bootstrap', { headers: { 'X-API-Version': String(id) } })).status).toBe(200);
  }
});
