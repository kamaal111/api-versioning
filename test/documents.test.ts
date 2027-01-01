import { defineVersions, Failure } from '@kamaalio/api-versioning';
import { versioning } from '@kamaalio/api-versioning/hono';
import { apiVersioning } from '@kamaalio/api-versioning/openapi';
import { StandardOpenAPIHono } from '@kamaalio/hono-standard-openapi';
import { Hono } from 'hono';
import { load } from 'js-yaml';
import { z } from 'zod';

const versions = defineVersions({ versions: [{ id: 1 }, { id: 2, retired: true }, { id: 3 }], default: 1 });

const user = versions.model(z.strictObject({ fullName: z.string() }), {
  3: { rename: { from: 'name', to: 'fullName' } },
});

const config = { openapi: '3.1.1', info: { title: 'Users' } };

function fixture(external: boolean) {
  const plugin = apiVersioning(versions, external ? { negotiation: false } : { requireVersion: true });
  const app = new StandardOpenAPIHono({ plugins: [plugin] });
  app.openapi(
    {
      method: 'get',
      path: '/user',
      responses: { 200: { description: 'User', content: { 'application/json': { schema: user.response } } } },
    },
    c => c.json({ fullName: 'Ada' }, 200),
  );

  return { plugin, app };
}

test('generates active contracts in order and rejects unknown or retired IDs', () => {
  const { app, plugin } = fixture(false);
  expect(plugin.getDocument(app, config).info.version).toBe('3');
  const all = plugin.getDocuments(app, config, { formatVersion: id => id + '.0.0' });
  expect([...all.keys()]).toEqual([1, 3]);
  expect(all.get(1)?.info.version).toBe('1.0.0');
  expect(plugin.getDocument(app, config, { version: 1 })).toMatchObject({
    paths: {
      '/user': { get: { responses: { 200: { content: { 'application/json': { schema: { required: ['name'] } } } } } } },
    },
  });
  // @ts-expect-error Retired contracts are excluded.
  expect(() => plugin.getDocument(app, config, { version: 2 })).toThrow(
    expect.objectContaining({ kind: Failure.configuration }),
  );
  // @ts-expect-error Unknown contracts are excluded.
  expect(() => plugin.getDocument(app, config, { version: 4 })).toThrow(
    expect.objectContaining({ kind: Failure.configuration }),
  );
});

test('serves specifications without negotiating API requests', async () => {
  const { app, plugin } = fixture(false);
  plugin.doc(app, '/openapi', config);
  const root = new Hono().route('/api', app);

  for (const [path, id] of [
    ['/openapi.json', '3'],
    ['/openapi/v1.json', '1'],
    ['/openapi/v3.json', '3'],
  ] as const) {
    const res = await root.request('/api' + path);
    expect(await res.json()).toMatchObject({ info: { version: id, title: 'Users' } });
  }

  expect((await root.request('/api/openapi/v2.json')).status).toBe(404);
  expect((await root.request('/api/user')).status).toBe(400);
  expect((await root.request('/api/openapi.json', { method: 'POST' })).status).toBe(400);
});

test('renders custom formats on a separate router', async () => {
  const { app, plugin } = fixture(false);
  const docs = new Hono();
  expect(() => plugin.doc(docs, '/spec', config)).toThrow(expect.objectContaining({ kind: Failure.configuration }));
  plugin.doc(docs, '/spec', config, {
    source: app,
    formats: { yaml: { contentType: 'application/yaml', serialize: doc => 'version: ' + doc.info.version } },
  });
  const res = await docs.request('/spec/v1.yaml');
  expect(res.headers.get('content-type')).toBe('application/yaml');
  expect(await res.text()).toBe('version: 1');
  expect((await docs.request('/spec.json')).status).toBe(200);
  expect((await app.request('/spec.json')).status).toBe(400);
});

test('uses the upstream version without re-reading the default header', async () => {
  const { app: child } = fixture(true);

  const root = new Hono().use(versioning(versions, { header: 'Contract' })).route('/api', child);
  const response = await root.request('/api/user', { headers: { Contract: '1', 'X-API-Version': '3' } });
  expect(await response.json()).toEqual({ name: 'Ada' });
  expect(response.headers.has('X-API-Version')).toBe(false);
});

test('rejects missing upstream negotiation before running handlers', async () => {
  const app = new StandardOpenAPIHono({ plugins: [apiVersioning(versions, { negotiation: false })] });
  app.get('/', c => c.text('unexpected'));
  app.onError((error, c) => {
    expect(error.cause).toMatchObject({ kind: Failure.configuration });

    return c.text('Missing negotiated version', 500);
  });
  expect((await app.request('/')).status).toBe(500);
});

test('keeps earlier matching routes behind negotiation', async () => {
  const { app, plugin } = fixture(false);
  app.get('/spec.json', c => c.text('protected'));
  plugin.doc(app, '/spec', config);
  expect((await app.request('/spec.json')).status).toBe(400);
});

test('binds per-version publishers and exempts only their handlers', async () => {
  const { plugin, app } = fixture(false);

  const docs = plugin.documents(app, config, { formatVersion: id => id + '.0.0', formats: ['json', 'yaml'] });

  docs.mount(app, '/docs', { aliases: ['/spec'] });
  expect(await (await app.request('/spec.json')).text()).toBe(await docs.render('json'));
  expect(await (await app.request('/docs/v1.json')).text()).toBe(await docs.render('json', { version: 1 }));
  expect(JSON.parse(await docs.render('json'))).toMatchObject({ info: { version: '3.0.0' } });
  expect((await app.request('/docs/v2.json')).status).toBe(404);
  const yaml = await app.request('/docs/v1.yaml');
  expect(yaml.headers.get('content-type')).toBe('application/yaml');
  const rendered = await docs.render('yaml', { version: 1 });
  expect(await yaml.text()).toBe(rendered);
  expect(load(rendered)).toEqual(JSON.parse(await docs.render('json', { version: 1 })));
  expect(load(rendered)).toMatchObject({ info: { version: '1.0.0' } });
  expect((await app.request('/docs/v2.yaml')).status).toBe(404);

  const fallback = new Hono();
  plugin.documents(app, config).mount(fallback, '/docs');
  expect((await fallback.request('/docs/v2.json')).status).toBe(404);
});

test('excludes exact public paths while keeping neighboring requests protected', async () => {
  const plugin = apiVersioning(versions, { requireVersion: true, exclude: ['/keys'] });
  const app = new StandardOpenAPIHono({ plugins: [plugin] });
  app.get('/keys', c => c.json(c.get('apiVersion')));
  app.get('/keys/private', c => c.text('private'));
  const res = await app.request('/keys', { headers: { 'X-API-Version': '3' } });
  expect(await res.json()).toMatchObject({ id: 1 });
  expect(res.headers.has('X-API-Version')).toBe(false);
  expect((await app.request('/keys/private')).status).toBe(400);
});

test('only exempts document handlers registered by the app’s own plugin', async () => {
  const first = fixture(false);
  const second = fixture(false);
  first.plugin.documents(first.app, config).mount(second.app, '/foreign');

  for (const { app, plugin } of [first, second]) {
    plugin.documents(app, config).mount(app, '/docs');
    expect((await app.request('/docs.json')).status).toBe(200);
    expect((await app.request('/user')).status).toBe(400);
  }

  expect((await second.app.request('/foreign.json')).status).toBe(400);
  expect((await second.app.request('/foreign.json', { headers: { 'X-API-Version': '1' } })).status).toBe(200);
});
