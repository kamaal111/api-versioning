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

## Documentation

Start with [core concepts](docs/core-concepts.md) to see how a request moves through versions.

| Task              | Guides                                                                                                                                                                                                                                  |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Change a model    | [Transform fields](docs/transformations.md) · [Mix validators](docs/validators.md)                                                                                                                                                      |
| Integrate Hono    | [Select a version](docs/integrations/hono.md) · [Handle invalid responses](docs/integrations/hono.md#handle-invalid-responses)                                                                                                          |
| Integrate OpenAPI | [Set up the plugin](docs/integrations/hono-standard-openapi.md) · [Stream JSON](docs/integrations/hono-standard-openapi.md#streaming-json) · [Limit route availability](docs/integrations/hono-standard-openapi.md#route-availability)  |
| Release a version | [Change behavior](docs/versioned-behavior.md) · [Test compatibility](docs/testing.md) · [Generate a changelog](docs/changelog.md) · [Publish OpenAPI documents](docs/integrations/hono-standard-openapi.md#versioned-openapi-documents) |
| Look up an API    | [API reference](docs/api-reference.md) · [Runnable examples](#examples)                                                                                                                                                                 |

## Examples

The examples run as Vitest tests in CI. To run them locally, use `just prepare` once, then `just test`.

- [Mix Valibot and ArkType, convert euros to cents, or select a Hono response by header](test/examples.test.ts).
- [Follow a price through three API versions](test/prices.ts). The model renames a field and supplies a default currency. The Hono routes use `@kamaalio/hono-standard-openapi` to validate requests and generate version-specific documentation.
- [Check the handler input, client responses and OpenAPI schemas for each version](test/contracts.test.ts).

[MIT](LICENSE)
