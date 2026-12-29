import { defineVersions } from '@kamaalio/api-versioning';
import { versioning, type VersionEnv } from '@kamaalio/api-versioning/hono';
import { Hono } from 'hono';

const versions = defineVersions({ versions: [{ id: 1 }, { id: 2 }] });
const app = new Hono<VersionEnv<typeof versions>>();

app.use(versioning(versions));

app.get('/user', c => c.json(c.get('apiVersion').id === 1 ? { name: 'Ada' } : { fullName: 'Ada' }));

for (const id of ['1', '2']) {
  const response = await app.request('/user', { headers: { 'X-API-Version': id } });
  console.log(await response.json());
}
