import { defineConfig } from 'vitest/config';

const config = defineConfig({
  resolve: {
    alias: {
      '@kamaalio/api-versioning/testing': import.meta.dirname + '/src/testing.ts',
      '@kamaalio/api-versioning/openapi': import.meta.dirname + '/src/openapi.ts',
      '@kamaalio/api-versioning/hono': import.meta.dirname + '/src/hono.ts',
      '@kamaalio/api-versioning': import.meta.dirname + '/src/index.ts',
    },
  },
  test: {
    globals: true,
    include: ['test/**/*.test.ts'],
    coverage: {
      include: ['src/**/*.ts'],
      provider: 'v8',
      thresholds: {
        branches: 100,
        functions: 100,
        lines: 100,
        statements: 100,
      },
    },
  },
});

export default config;
