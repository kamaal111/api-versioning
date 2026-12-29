import { defineVersions, type InferWire } from '@kamaalio/api-versioning';
import { apiVersioning } from '@kamaalio/api-versioning/openapi';
import { StandardOpenAPIHono } from '@kamaalio/hono-standard-openapi';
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

  const invalid = await app.request('/invalid');

  expect(invalid.status).toBe(500);
  expect(await invalid.json()).toEqual({ error: 'invalid' });
});
