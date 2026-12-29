import { defineVersions, defineModel } from '@kamaalio/api-versioning';
import { z } from 'zod';

const versions = defineVersions({ versions: [{ id: 1 }, { id: 2 }, { id: 3 }] });

const price = defineModel({
  versions,
  schema: z.strictObject({ market_price: z.number(), currency: z.string() }),
  changes: {
    2: { rename: { from: 'price', to: 'market_price' } },
    3: { add: { field: 'currency', requestDefault: 'EUR' } },
  },
});

console.log(await price.parse(1, { price: 12 }));

console.log(await price.serialize(1, { market_price: 12, currency: 'EUR' }));
