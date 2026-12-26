import { defineConfig } from 'vitest/config';

export default defineConfig({
  root: import.meta.dirname,
  resolve: {
    tsconfigPaths: true,
  },
  test: {
    name: 'server-integration',
    watch: false,
    globals: true,
    environment: 'node',
    include: ['src/**/*.int-spec.ts'],
    testTimeout: 90_000,
    hookTimeout: 90_000,
  },
});
