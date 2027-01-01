# Generate a changelog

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

[Model transformations](transformations.md) · [Documentation](../README.md#documentation)
