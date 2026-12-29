import { prices } from './prices.ts';

const { app, specification } = prices(value => console.log('Canonical', value));

const response = await app.request('/prices', {
  method: 'POST',
  headers: { 'X-API-Version': '1', 'Content-Type': 'application/json' },
  body: JSON.stringify({ price: 12 }),
});

console.log('Wire', await response.json());

console.log(JSON.stringify(specification(1), null, 2));
