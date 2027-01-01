# Hono Standard OpenAPI

[Hono Standard OpenAPI](https://github.com/kamaal111/hono-standard-openapi) is an optional peer dependency. Only the `/openapi` plugin needs it.

```sh
pnpm add hono@^5 @kamaalio/hono-standard-openapi@^0.7.0
```

Register the plugin once on the parent router. It versions JSON bodies, parameters, headers, cookies and successful JSON responses on every OpenAPI route, including mounted children.

```ts
const versions = defineVersions({ versions: [{ id: 1 }] });
const app = new StandardOpenAPIHono({ plugins: [apiVersioning(versions)] });
app.route('/users', users);
```

Leave ordinary schemas in place. Responses that need no migration pass through without parsing or validation, preserving bytes and ETags. The plugin sets `X-API-Version` and `Vary` by default.

When a field changes, use the `user` model from the [quick start](../../README.md#quick-start).

```ts
import { apiVersioning } from '@kamaalio/api-versioning/openapi';
import { createRoute, StandardOpenAPIHono } from '@kamaalio/hono-standard-openapi';

const plugin = apiVersioning(versions);
const app = new StandardOpenAPIHono({ plugins: [plugin] });

const route = createRoute({
  method: 'post',
  path: '/users',
  request: {
    body: { required: true, content: { 'application/json': { schema: user.request } } },
  },
  responses: {
    200: {
      description: 'User in the requested API version',
      content: { 'application/json': { schema: user.response } },
    },
  },
});

app.openapi(route, c => c.json(c.req.valid('json'), 200));
```

With `X-API-Version: 1`, a client sends `{ "name": "Ada" }`. The handler receives `{ "fullName": "Ada" }` from `c.req.valid('json')`, and the plugin converts the result back to `{ "name": "Ada" }`.

If a parent already sets `c.get('apiVersion')`, use `apiVersioning(versions, { negotiation: false })` on the child. The parent owns discovery, headers and invalid-version handling. A missing or inactive selection raises a configuration failure.

## Streaming JSON

Wrap the response schema with `jsonStream` from Hono Standard OpenAPI. Declare `users.schema` on the route and have the producer write the selected representation.

```ts
import { jsonStream } from '@kamaalio/hono-standard-openapi';

const users = jsonStream(user.response);

// In the handler
return users.send(streamUsers(c.get('apiVersion').id), 200);
```

For structured streams, declare the array item models once. The same response works for ordinary JSON and generated documents.

```ts
import { arraySchema, objectSchema } from '@kamaalio/hono-standard-openapi';

const page = versions.model(objectSchema({ users: arraySchema(user.response) }));
const stream = jsonStream(page.response);

// Declare stream.schema in the route and return this from the handler.
return stream.sendFields(c, { users: readUsers() }, 200);
```

Replace `responseWithItems` with `objectSchema` and `arraySchema` as shown above. Use the same `page.response` for ordinary JSON. The plugin follows composed members automatically. Unchanged versions pass through without validation.

Group operations for one version with `{ steps: [{ rename: { from: 'name', to: 'fullName' } }, { add: { field: 'currency', requestDefault: 'EUR' } }] }`. Steps run in the listed order when downgrading responses and in reverse when upgrading requests.
Whole-document migrations require a complete response and are rejected before structured streaming starts.
Validate cross-record constraints in your producer. A failed record interrupts the stream.

## Route availability

Use `plugin.route()` to apply the same version range to requests and generated documents on one router.

```ts
const versions = defineVersions({ versions: [{ id: 1 }, { id: 2 }, { id: 3 }] });
const plugin = apiVersioning(versions);
const app = new StandardOpenAPIHono({ plugins: [plugin] });
const responses = { 200: { description: 'OK' } };

app.openapi({ method: 'get', path: '/sync/status', responses }, c => c.text('ready', 200));
app.openapi(plugin.route({ method: 'get', path: '/sync/bootstrap', since: 2, responses }), c =>
  c.text('bootstrap', 200),
);

plugin.doc(app, '/openapi', { openapi: '3.1.1', info: { title: 'Sync' } });
```

V1 can call `/sync/status`. It receives a 404 for `/sync/bootstrap` before route middleware or validation runs, and `/openapi/v1.json` omits that operation. Adding V3 to the registry keeps bootstrap available in V2 and V3 without changing the route. The latest document includes it too.

Both bounds are optional. `since` includes the given ID and `until` excludes it. For example, `{ since: 2, until: 3 }` exposes bootstrap only in V2. Bounds must be registered IDs and can refer to retired versions. Unknown bounds and empty or reversed ranges throw a configuration error at registration.

You can also mount versioned routes on child routers. With `negotiation: false`, the guard uses the active version selected upstream. Header negotiation still runs before route availability.

### Static route definitions

Use `createVersionedRoute(versions)` to define routes at module scope. Apps using the same registry can share the builder and route definitions. Create a fresh plugin inside each app factory so each app tracks its own document handlers.

```ts
import { apiVersioning, createVersionedRoute } from '@kamaalio/api-versioning/openapi';

const versionedRoute = createVersionedRoute(versions);
export const bootstrap = versionedRoute({
  method: 'get',
  path: '/sync/bootstrap',
  since: 2,
  responses: { 200: { description: 'OK' } },
});

export function createApp() {
  const plugin = apiVersioning(versions);
  const app = new StandardOpenAPIHono({ plugins: [plugin] });
  app.openapi(bootstrap, c => c.text('bootstrap', 200));
  return app;
}
```

## Versioned OpenAPI documents

```ts
const config = { openapi: '3.1.1', info: { title: 'Users' } };

plugin.doc(app, '/openapi', config);

const latest = plugin.getDocument(app, config);
const first = plugin.getDocument(app, config, { version: 1 });
const all = plugin.getDocuments(app, config); // Map keyed by active ID
```

`/openapi.json` serves the latest active contract. Use `/openapi/v1.json` or `/openapi/v2.json` for a specific version. These routes skip version negotiation. Use `{ formatVersion: id => id + '.0.0' }` to customize `info.version`.

Install `js-yaml` to publish YAML alongside JSON.

```ts
const documents = plugin.documents(app, config, {
  formats: ['json', 'yaml'],
  formatVersion: id => id + '.0.0',
  schemaMetadata: { User: { description: 'A registered user.' } },
});

documents.mount(app, '/contracts', { aliases: ['/spec'] });
const yaml = await documents.render('yaml', { version: 1 });
```

`/spec.json` follows the latest active contract. The static export matches `/contracts/v1.yaml`.

For public routes, use `apiVersioning(versions, { exclude: ['/keys'] })`. Exact request paths use the default contract without reading or echoing a version header. If you negotiate upstream, exclude the same paths there.

[Price routes](../../test/prices.ts) · [Documentation](../../README.md#documentation)
