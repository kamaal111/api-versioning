import { change, defineModel, defineVersions } from '@kamaalio/api-versioning';
import { z } from 'zod';

const versions = defineVersions({ versions: [{ id: 1 }, { id: 2 }] });

const price = defineModel({
  versions,
  schema: z.strictObject({ cents: z.int() }),
  changes: {
    2: change({
      previousSchema: z.strictObject({ euros: z.number() }),
      upgrade: ({ euros }) => ({ cents: Math.round(euros * 100) }),
      downgrade: ({ cents }) => ({ euros: cents / 100 }),
    }),
  },
});

console.log(await price.parse(1, { euros: 12.5 }));

console.log(await price.serialize(1, { cents: 1250 }));
