import { defineConfig } from 'vitest/config';

const config = defineConfig({
  resolve: {
    alias: {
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
        branches: 90,
        functions: 90,
        lines: 90,
        statements: 90,
      },
    },
  },
});

export default config;
