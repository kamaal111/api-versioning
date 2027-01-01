# Mix validators across versions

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

[Validator examples](../test/examples.test.ts) · [Documentation](../README.md#documentation)
