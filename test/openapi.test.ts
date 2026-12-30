import { defineVersions, type InferWire } from '@kamaalio/api-versioning';
import { apiVersioning } from '@kamaalio/api-versioning/openapi';
import { jsonStream, StandardOpenAPIHono } from '@kamaalio/hono-standard-openapi';
import { z } from 'zod';

const versions = defineVersions({ versions: [{ id: 1 }, { id: 2 }] });

const user = versions.model(z.strictObject({ fullName: z.string() }), {
  2: { rename: { from: 'name', to: 'fullName' } },
});

const current = versions.model(z.strictObject({ fullName: z.string() }));

test('selects the response by status on nested routes and leaves other bodies alone', async () => {
  expectTypeOf<InferWire<typeof user, 1>>().toEqualTypeOf<
    Omit<{ fullName: string }, 'fullName'> & Record<'name', string>
  >();
  const app = new StandardOpenAPIHono({ plugins: [apiVersioning(versions, { requireVersion: true })] });
  const child = new StandardOpenAPIHono();
  child.openapi(
    {
      method: 'post',
      path: '/user',
      responses: {
        200: { description: 'Existing', content: { 'application/json': { schema: user.response } } },
        201: { description: 'Created', content: { 'application/json': { schema: current.response } } },
        202: {
          description: 'Pending',
          content: { 'application/json': { schema: z.object({ fullName: z.string() }) } },
        },
        204: { description: 'Empty' },
        400: { description: 'Error' },
      },
    },
    c => {
      const value = { fullName: 'Ada' };

      if (c.req.query('created')) {
        return c.json(value, 201);
      }

      if (c.req.query('pending')) {
        return c.json(value, 202);
      }

      return c.json(value, 200);
    },
  );
  app.route('/api', new StandardOpenAPIHono().route('/v', child));

  const request = (suffix: string) => {
    return app.request('/api/v/user' + suffix, { method: 'POST', headers: { 'X-API-Version': '1' } });
  };

  expect(await (await request('')).json()).toEqual({ name: 'Ada' });
  expect(await (await request('?created=yes')).json()).toEqual({ fullName: 'Ada' });
  expect(await (await request('?pending=yes')).json()).toEqual({ fullName: 'Ada' });
  expect((await app.request('/versions')).status).toBe(200);
  expect((await app.request('/api/v/user', { method: 'POST' })).status).toBe(400);
});

test('preserves Vary and echoes the selected custom header on non-JSON responses', async () => {
  const app = new StandardOpenAPIHono({ plugins: [apiVersioning(versions, { header: 'Version' })] });
  app.get('/', c => {
    expectTypeOf(c.get('apiVersion').id).toEqualTypeOf<1 | 2>();
    c.header('Vary', c.req.query('vary'));

    return c.body(null, 304);
  });

  for (const [vary, expected] of [
    ['*', '*'],
    ['Origin, version', 'Origin, version'],
    ['Origin', 'Origin, Version'],
  ] as const) {
    const response = await app.request('/?vary=' + encodeURIComponent(vary));
    expect(response.headers.get('Version')).toBe('2');
    expect(response.headers.get('Vary')).toBe(expected);
  }
});

test('supports header opt-outs and skips ordinary schemas', async () => {
  const app = new StandardOpenAPIHono({ plugins: [apiVersioning(versions, { responseHeader: false, vary: false })] });
  app.openapi(
    {
      method: 'get',
      path: '/',
      responses: { 200: { description: 'Plain', content: { 'application/json': { schema: z.string() } } } },
    },
    c => c.json('ok', 200),
  );
  const response = await app.request('/');
  expect(response.headers.has('Vary')).toBe(false);
  expect(response.headers.has('X-API-Version')).toBe(false);
  expect(await response.json()).toBe('ok');
});

test('supports explicit application variables alongside the version', async () => {
  interface App {
    Variables: { requestId: string; apiVersion: { id: 1 } | { id: 2 } };
  }

  const app = new StandardOpenAPIHono<App>({ plugins: [apiVersioning(versions)] });
  app.get('/', c => c.json(c.get('apiVersion')));
  expect(await (await app.request('/')).json()).toEqual({ id: 2 });
});

test('keeps negotiated headers on errors and delegates invalid output to the response hook', async () => {
  const app = new StandardOpenAPIHono({
    plugins: [apiVersioning(versions, { defaultHook: (_, c) => c.json({ error: 'invalid' }, 500) })],
  });

  app.get('/private', c => c.json({ error: 'unauthorized' }, 401));
  app.openapi(
    {
      method: 'get',
      path: '/invalid',
      responses: { 200: { description: 'User', content: { 'application/json': { schema: user.response } } } },
    },
    c => c.json({ fullName: 'Ada', unexpected: true }, 200),
  );

  const denied = await app.request('/private');

  expect(denied.status).toBe(401);
  expect(denied.headers.get('X-API-Version')).toBe('2');

  const invalid = await app.request('/invalid', { headers: { 'X-API-Version': '1' } });

  expect(invalid.status).toBe(500);
  expect(await invalid.json()).toEqual({ error: 'invalid' });
});

test('versions plain schemas only on the parent mount', async () => {
  const child = new StandardOpenAPIHono();
  const schema = z.object({ name: z.string() });
  const content = { 'application/json': { schema } };
  child.openapi(
    { method: 'get', path: '/user', request: { query: schema }, responses: { 200: { description: 'User', content } } },
    c => c.json(c.req.valid('query'), 200),
  );

  const app = new StandardOpenAPIHono({ plugins: [apiVersioning(versions)] }).route('/api', child);
  const wrapped = { '~standard': { vendor: 'api-versioning' } };

  expect(app.openAPIRegistry.definitions).toMatchObject([
    {
      route: {
        request: { query: wrapped },
        responses: { 200: { content: { 'application/json': { schema: wrapped } } } },
      },
    },
  ]);
  expect(await (await app.request('/api/user?name=Ada')).json()).toEqual({ name: 'Ada' });
  expect(await (await child.request('/user?name=Ada')).json()).toEqual({ name: 'Ada' });
});

test('preserves cache validators and exact bytes when no downgrade is needed', async () => {
  const app = new StandardOpenAPIHono({ plugins: [apiVersioning(versions)] });
  app.openapi(
    {
      method: 'get',
      path: '/cached',
      responses: { 200: { description: 'User', content: { 'application/json': { schema: user.response } } } },
    },
    c => {
      c.header('ETag', '"user"');

      return c.json({ fullName: 'Ada' }, 200);
    },
  );
  const latest = await app.request('/cached');
  expect(latest.headers.get('etag')).toBe('"user"');
  expect(await latest.text()).toBe('{"fullName":"Ada"}');
  const old = await app.request('/cached', { headers: { 'X-API-Version': '1' } });
  expect(old.headers.has('etag')).toBe(false);
  expect(await old.json()).toEqual({ name: 'Ada' });
});

test('documents a migrated stream without reading the producer response', async () => {
  const plugin = apiVersioning(versions);
  const app = new StandardOpenAPIHono({ plugins: [plugin] });
  const users = jsonStream(user.response);
  const wire = '{"name":  "Ada"}';
  const bytes = new TextEncoder().encode(wire);
  app.openapi(
    {
      method: 'get',
      path: '/stream',
      responses: { 200: { description: 'User', content: { 'application/json': { schema: users.schema } } } },
    },
    () => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(bytes);
          controller.close();
        },
      });

      return users.send(stream, 200, { 'Content-Length': String(bytes.length) });
    },
  );
  const result = await app.request('/stream', { headers: { 'X-API-Version': '1' } });
  expect(result.headers.get('Content-Length')).toBe(String(bytes.length));
  expect(await result.text()).toBe(wire);
  const doc = plugin.getDocument(app, { openapi: '3.1.1', info: { title: 'Users' } }, { version: 1 });
  expect(doc.paths?.['/stream']?.get?.responses).toMatchObject({
    200: { content: { 'application/json': { schema: { required: ['name'] } } } },
  });
});

test('uses the same child contracts for backup streams, JSON and documentation', async () => {
  const plugin = apiVersioning(versions);
  const app = new StandardOpenAPIHono({ plugins: [plugin] });
  const record = z.strictObject({ fullName: z.string() });

  const parent = versions.model(
    z.object({
      version: z.number(),
      cards: z.array(record),
      collections: z.array(record),
      wishlist: z.array(record).optional(),
    }),
  );

  const response = parent.responseWithItems({
    cards: user.response,
    collections: current.response,
    wishlist: user.response,
  });

  const stream = jsonStream(response);
  const body = { version: 1, cards: [{ fullName: 'Ada' }], collections: [{ fullName: 'Unfiled' }] };
  const legacy = { ...body, cards: [{ name: 'Ada' }] };
  app.openapi(
    {
      method: 'get',
      path: '/backup',
      responses: { 200: { description: 'Backup', content: { 'application/json': { schema: stream.schema } } } },
    },
    c => stream.sendFields(c, body, 200),
  );

  for (const [id, expected] of [
    [1, legacy],
    [2, body],
  ] as const) {
    const result = await app.request('/backup', { headers: { 'X-API-Version': String(id) } });
    expect(await result.json()).toEqual(expected);
    const doc = plugin.getDocument(app, { openapi: '3.1.1', info: { title: 'Backups' } }, { version: id });
    expect(doc.paths?.['/backup']?.get).toMatchObject({
      responses: {
        200: {
          content: {
            'application/json': {
              schema: { properties: { cards: { items: { required: [id === 1 ? 'name' : 'fullName'] } } } },
            },
          },
        },
      },
    });
  }

  const options = { libraryOptions: { apiVersion: 1 } };
  expect(await response['~standard'].validate(body, options)).toEqual({ value: legacy });
  expect(await response['~standard'].validate(null, options)).toHaveProperty('issues');
  expect(() => user.responseWithItems({})).toThrow(expect.objectContaining({ kind: 'configuration' }));
  expect(() => parent.responseWithItems({ cards: record })).toThrow(expect.objectContaining({ kind: 'configuration' }));
});
