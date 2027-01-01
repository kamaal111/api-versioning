# Hono

Install Hono with `pnpm add hono`. Reuse `versions` and `user` from the [quick start](../../README.md#quick-start) and register the middleware before your routes. It reads `X-API-Version` and stores the selected version on the request context. `VersionEnv` gives `c.get('apiVersion')` the type of an active version in your registry.

```ts
import { versionedResponse, versioning, type VersionEnv } from '@kamaalio/api-versioning/hono';
import { Hono } from 'hono';

const app = new Hono<VersionEnv<typeof versions>>();
app.use(versioning(versions));

app.get('/user', versionedResponse(user.response), c => c.json({ fullName: 'Ada' }));
```

Register `versionedResponse(user.response)` on each route that returns a user. The middleware reads the successful JSON response and converts it to the selected version. Return the current shape from your handler and skip the manual `user.serialize()` call. Error responses and non-JSON bodies pass through unchanged. For streaming responses, use manual serialization instead because the middleware buffers the body.

Try both response formats with Hono's `app.request`. Without a header, the middleware uses the latest active version unless you set `default` in `defineVersions`.

```ts
const legacy = await app.request('/user', { headers: { 'X-API-Version': '1' } });
console.log(await legacy.json()); // { name: 'Ada' }

const current = await app.request('/user');
console.log(await current.json()); // { fullName: 'Ada' }
```

Malformed, unknown, and retired versions return HTTP 400 by default. To also reject requests without a version and use a custom header, replace the `app.use` call above with this one.

```ts
app.use(versioning(versions, { header: 'X-Client-Version', requireVersion: true }));
```

Clients can still call `GET /versions` without a header to discover available versions. Set `discovery: false` to disable that endpoint.

## Handle invalid responses

If the response fails schema validation, the middleware throws Hono's `HTTPException` with status 500. The validation issues are available in `cause` for server-side diagnostics. To customize the error response across routes, register a `defaultHook` when you set up versioning.

```ts
app.use(
  versioning(versions, {
    defaultHook: (result, c) => {
      console.error('Response validation failed', result.error);

      return c.json({ error: 'Could not produce a valid response' }, 500);
    },
  }),
);
```

To override the default for one route, pass a hook as the second argument to `versionedResponse`.

```ts
app.get(
  '/user',
  versionedResponse(user.response, (_, c) => c.json({ error: 'Could not render user' }, 500)),
  c => c.json({ fullName: 'Ada' }),
);
```

Hooks run only on response validation failures. They can return a response synchronously or asynchronously. Returning `undefined` from the selected hook falls back to the exception. Avoid exposing `result.data` or `result.error` to clients because they may contain sensitive information.

[Hono Standard OpenAPI](hono-standard-openapi.md) · [Documentation](../../README.md#documentation)
