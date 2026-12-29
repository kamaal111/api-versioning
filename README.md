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
import { defineModel, defineVersions } from '@kamaalio/api-versioning';
import { z } from 'zod';

const versions = defineVersions({ versions: [{ id: 1 }, { id: 2 }] });
const user = defineModel({
  versions,
  schema: z.strictObject({ fullName: z.string() }),
  changes: { 2: { rename: { from: 'name', to: 'fullName' } } },
});

await user.parse(1, { name: 'Ada' });
// { value: { fullName: 'Ada' } }

await user.serialize(1, { fullName: 'Ada' });
// { value: { name: 'Ada' } }
```

Check `result.issues` before using `result.value`. Both methods return validation issues for invalid data.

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

- [Mix Valibot and ArkType, convert euros to cents, or select a Hono response by header](test/examples.test.ts). Hono uses the latest active version when the header is missing unless you set `default`.
- [Follow a price through three API versions](test/prices.ts). The model renames a field and supplies a default currency. The Hono routes use `@kamaalio/hono-standard-openapi` to validate requests and generate version-specific documentation.
- [Check the handler input, client responses and OpenAPI schemas for each version](test/contracts.test.ts).

[MIT](LICENSE)
