# Versioned behavior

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

[Hono middleware](integrations/hono.md) · [Documentation](../README.md#documentation)
