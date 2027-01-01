# Transform fields

Describe the current shape once. Key each change by the version that introduced it.
This example follows the [price routes](../test/prices.ts) through two changes.

```ts
import { defineVersions } from '@kamaalio/api-versioning';
import { z } from 'zod';

const versions = defineVersions({ versions: [{ id: 1 }, { id: 2 }, { id: 3 }] });
const price = versions.model(z.strictObject({ market_price: z.number(), currency: z.string() }), {
  2: { rename: { from: 'price', to: 'market_price' } },
  3: { add: { field: 'currency', requestDefault: 'EUR' } },
});

await price.parse(1, { price: 10 });
// { value: { market_price: 10, currency: 'EUR' } }

await price.serialize(2, { market_price: 10, currency: 'EUR' });
// { value: { market_price: 10 } }
```

Parsing a version 1 request applies both changes in order. A version 2 request
already uses `market_price`, so it only needs the currency default. Serialization
undoes changes in reverse order. A version 1 response omits currency and uses
the original key `price`.

For several operations in one version, group them in `steps`. For conversions
such as euros to cents, use a [custom change](validators.md). Check both directions
with [compatibility tests](testing.md).

[Documentation](../README.md#documentation)
