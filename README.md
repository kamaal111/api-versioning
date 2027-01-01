# @kamaalio/api-versioning

Serve multiple API versions from one handler. Upgrade incoming data to your current model and send responses in the format each client expects.

## Installation

Install the package and your preferred [Standard Schema](https://standardschema.dev/) validator. The quick start uses Zod.

```sh
pnpm add @kamaalio/api-versioning zod
```

## Quick start

Version 2 renamed `name` to `fullName`. Define the current shape and describe the rename.

```ts
import { defineVersions } from '@kamaalio/api-versioning';
import { z } from 'zod';

const versions = defineVersions({ versions: [{ id: 1 }, { id: 2 }] });
const user = versions.model(z.strictObject({ fullName: z.string() }), {
  2: { rename: { from: 'name', to: 'fullName' } },
});

await user.parse(1, { name: 'Ada' });
// { value: { fullName: 'Ada' } }

await user.serialize(1, { fullName: 'Ada' });
// { value: { name: 'Ada' } }
```

Check `result.issues` before using `result.value`. Both methods return validation issues for invalid data.

## Generate a changelog

Add a description to a rename, addition or custom change to explain how clients should migrate.
For a group of `steps`, describe each operation separately. Undocumented operations are omitted.

```ts
import { defineVersions } from '@kamaalio/api-versioning';
import { z } from 'zod';

const versions = defineVersions({ versions: [{ id: 1 }, { id: 3 }, { id: 5 }] });

const user = versions.model(z.strictObject({ fullName: z.string() }), {
  3: {
    rename: { from: 'name', to: 'fullName' },
    description: 'Send fullName instead of name and read fullName in responses.',
  },
});

const entries = versions.changelog({ models: { User: user }, from: 1, to: 5 });

console.log(entries);
// [{ version: 3, model: 'User', kind: 'rename',
//    description: 'Send fullName instead of name and read fullName in responses.' }]
```

Pass the original models under the names you want clients to see. Each call returns fresh
`ChangelogEntry` records ordered by ascending version, model key order and declaration order.
For custom operations, use `{ ...change(options), description: 'Use numeric prices.' }`.
The possible kinds are `rename`, `add` and `custom`.

The range excludes `from` and includes `to`. Retired versions count both as bounds and as
intermediate changes. Equal registered bounds return an empty array. Unknown or reversed
bounds throw a failure with kind `Failure.configuration`.

## Versioned behavior

Use a model transformation when the JSON shape changes. When the same cancellation request starts triggering a refund, declare that behavior once and check the negotiated version in your handler. Your application performs the refund.

```ts
import { defineVersions } from '@kamaalio/api-versioning';
import { versioning, type VersionEnv } from '@kamaalio/api-versioning/hono';
import { Hono } from 'hono';

const versions = defineVersions({
  versions: [{ id: 1 }, { id: 3, features: ['automaticRefunds'] }, { id: 7, features: ['strictPagination'] }],
  default: 1,
});

const app = new Hono<VersionEnv<typeof versions>>();
app.use(versioning(versions));
app.post('/payments/cancel', c => {
  const refund = versions.hasFeature(c.get('apiVersion').id, 'automaticRefunds');
  return c.json({ refund });
});

const response = await app.request('/payments/cancel', {
  method: 'POST',
  headers: { 'X-API-Version': '7' },
});
console.log(await response.json()); // { refund: true }
```

Without a header, this example uses version 1 and returns `{ refund: false }`. A feature starts at its declared ID (which may be the first version) and stays active even if that version retires. The registry snapshots the arrays at construction. Discovery omits feature names.

Each `features` array lists only new names. An empty array introduces nothing. Names are case-sensitive and matched exactly. Non-string, blank or repeated names raise `Failure.configuration`, as does a non-array declaration. Calling `hasFeature` with an unknown name or an unknown or retired ID raises the same failure. Only a known feature queried before its introduction returns `false`.

## Test compatibility

Use the quick start's `user` model in a Node.js test. The testing entry point works with any runner that awaits promises.

```ts
import test from 'node:test';
import { defineVersions } from '@kamaalio/api-versioning';
import { assertCompatibility } from '@kamaalio/api-versioning/testing';
import { z } from 'zod';

const versions = defineVersions({ versions: [{ id: 1 }, { id: 2 }] });
const user = versions.model(z.strictObject({ fullName: z.string() }), {
  2: { rename: { from: 'name', to: 'fullName' } },
});

test('keeps both user versions compatible', async () => {
  await assertCompatibility(user, {
    current: { fullName: 'Ada' },
    versions: {
      1: { request: { name: 'Ada' }, response: { name: 'Ada' } },
      2: { request: { fullName: 'Ada' }, response: { fullName: 'Ada' } },
    },
  });
});
```

Each request must upgrade to `current`. If an older request defaults a new field to false, set
`parsed: { fullName: 'Ada', enabled: false }` on that version even when `current.enabled` is true.
Each response is checked independently by serializing `current` and comparing the exact validated output.
Use structured-cloneable inputs. Failures identify the version, direction and available field path.

Run these tests and type-check the fixtures in CI. Add an example for every new active ID, even when
the shape stays the same. Review expected values against the client contract before changing them.
When retiring an ID, remove its fixture and keep its transformations for older clients. These checks
cover only the examples you supply.

## Hono

Install Hono with `pnpm add hono`. Reuse `versions` and `user` from the [quick start](#quick-start) and register the middleware before your routes. It reads `X-API-Version` and stores the selected version on the request context. `VersionEnv` gives `c.get('apiVersion')` the type of an active version in your registry.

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

### Handle invalid responses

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

## Hono Standard OpenAPI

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

When a field changes, use the `user` model from the [quick start](#quick-start).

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

### Streaming JSON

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

### Route availability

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

#### Static route definitions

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

### Versioned OpenAPI documents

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

## Mix validators across versions

You can keep a Valibot schema for existing clients and use ArkType for the current model. Both implement Standard Schema, so you can pass them directly to `change` and `defineModel`. TypeScript infers the fields in both callbacks.

In this example, v1 accepts any string. The upgrade trims whitespace, then ArkType checks that the resulting name has at least one character.

```sh
pnpm add @kamaalio/api-versioning valibot arktype
```

```ts
import { change, defineModel, defineVersions } from '@kamaalio/api-versioning';
import { type } from 'arktype';
import * as v from 'valibot';

const versions = defineVersions({ versions: [{ id: 1 }, { id: 2 }] });

const user = defineModel({
  versions,
  schema: type({ fullName: 'string > 0' }),
  changes: {
    2: change({
      previousSchema: v.strictObject({ name: v.string() }),
      upgrade: ({ name }) => ({ fullName: name.trim() }),
      downgrade: ({ fullName }) => ({ name: fullName }),
    }),
  },
});

const parsed = await user.parse(1, { name: ' Ada ' });
console.log(parsed.issues ?? parsed.value); // { fullName: 'Ada' }

const invalid = await user.parse(1, { name: '   ' });
console.log(invalid.issues?.[0]?.message); // ArkType reports an empty fullName

const response = await user.serialize(1, { fullName: 'Ada' });
console.log(response.issues ?? response.value); // { name: 'Ada' }
```

Runtime validation supports synchronous and asynchronous schemas. To generate OpenAPI documents, the schemas also need to expose Standard JSON Schema.

## Examples

The examples run as Vitest tests in CI. To run them locally, use `just prepare` once, then `just test`.

- [Mix Valibot and ArkType, convert euros to cents, or select a Hono response by header](test/examples.test.ts).
- [Follow a price through three API versions](test/prices.ts). The model renames a field and supplies a default currency. The Hono routes use `@kamaalio/hono-standard-openapi` to validate requests and generate version-specific documentation.
- [Check the handler input, client responses and OpenAPI schemas for each version](test/contracts.test.ts).

[MIT](LICENSE)
