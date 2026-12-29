import { change, defineModel, defineVersions, type InferActiveVersion } from '@kamaalio/api-versioning';
import { versioning, validationOptions, type VersionEnv } from '@kamaalio/api-versioning/hono';
import { createRoute, StandardOpenAPIHono } from '@kamaalio/hono-standard-openapi';
import { z } from 'zod';

export const versions = defineVersions({
  versions: [
    { id: 1, name: 'Original' },
    { id: 2, name: 'Market' },
    { id: 3, name: 'Currency' },
  ],
  default: 1,
});

const schema = z.strictObject({ market_price: z.number(), currency: z.string() });

// Older clients send price without a currency. The handler always receives market_price and currency.
export const price = defineModel({
  versions,
  schema,
  changes: {
    2: { rename: { from: 'price', to: 'market_price' } },
    3: { add: { field: 'currency', requestDefault: 'EUR' } },
  },
});

type Version = InferActiveVersion<typeof versions>;

type Observe = (value: z.output<typeof schema>) => void;

export function prices(observe: Observe) {
  const app = new StandardOpenAPIHono<VersionEnv<typeof versions>>({
    validationOptions,
    defaultHook: (result, c) => {
      if (!result.success) {
        return c.json({ issues: result.error }, 422);
      }
    },
  });

  // Resolve the version before OpenAPI validates the body so both use the same contract.
  app.use(versioning(versions));

  const route = createRoute({
    method: 'post',
    path: '/prices',
    request: { body: { required: true, content: { 'application/json': { schema: price.request } } } },
    responses: {
      200: {
        description: 'Validated price in the requested API version',
        content: { 'application/json': { schema: price.response } },
      },
    },
  });

  app.openapi(route, async c => {
    const input = c.req.valid('json');
    observe(input);
    // Convert the validated model back to the shape requested by this client.
    const result = await price.serialize(c.get('apiVersion').id, input);

    if (result.issues) {
      throw result.issues;
    }

    return c.json(result.value, 200);
  });

  const page = createRoute({
    method: 'get',
    path: '/prices',
    responses: {
      200: {
        description: 'Price page',
        content: { 'application/json': { schema: pricePage.response } },
      },
    },
  });

  app.openapi(page, c => c.json({ entries: [], next_cursor: null }, 200));

  function specification(id: Version) {
    return app.getOpenAPIDocument(
      { openapi: '3.1.1', info: { title: 'Prices', version: String(id) } },
      versions.schemaOptions(id),
    );
  }

  return { app, specification };
}

function pageOf<T extends z.ZodType>(item: T) {
  return z.strictObject({ entries: z.array(item), next_cursor: z.string().nullable() });
}

// Migrate each entry while preserving pagination metadata.
export const pricePage = defineModel({
  versions,
  schema: pageOf(schema),
  changes: {
    2: change({
      previousSchema: pageOf(z.strictObject({ price: z.number() })),
      upgrade: page => ({ ...page, entries: page.entries.map(({ price }) => ({ market_price: price })) }),
      downgrade: page => ({ ...page, entries: page.entries.map(({ market_price }) => ({ price: market_price })) }),
    }),
    3: change({
      previousSchema: pageOf(schema.omit({ currency: true })),
      upgrade: page => ({ ...page, entries: page.entries.map(entry => ({ ...entry, currency: 'EUR' })) }),
      downgrade: page => ({ ...page, entries: page.entries.map(({ market_price }) => ({ market_price })) }),
    }),
  },
});
