import { defineConfig } from 'vitest/config';

export default defineConfig(() => ({
  root: import.meta.dirname,
  cacheDir: '../../../node_modules/.vite/libs/server/access-int',
  resolve: {
    tsconfigPaths: true,
  },
  test: {
    name: 'access-int',
    watch: false,
    globals: true,
    environment: 'node',
    include: ['src/**/*.int-spec.ts'],
    reporters: ['default'],
  },
}));
