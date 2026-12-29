# @kamaalio/api-versioning

Serve multiple API versions from one handler. Upgrade incoming data to your current model and send responses in the format each client expects.

## Installation

This example uses Zod. You can also use another Standard Schema validator.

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

## Examples

- [Add a field with a default and rename another](examples/basic.ts)
- [Convert euros to cents and back with a custom change](examples/custom-changes.ts)
- [Read X-API-Version in Hono](examples/hono.ts). Install `hono` for this integration. Missing headers select the latest active version unless you set `default`.
- [Validate a request and generate a version-specific OpenAPI document](examples/hono-standard-openapi.ts) using [the route definitions](examples/prices.ts) and `@kamaalio/hono-standard-openapi`.

To try an example from this repository, run `just prepare` and then `node examples/basic.ts`.

[MIT](LICENSE)
