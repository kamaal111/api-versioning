# Test compatibility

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

[Contract tests](../test/contracts.test.ts) · [Documentation](../README.md#documentation)
