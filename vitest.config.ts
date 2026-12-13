import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts', 'packages/**/src/**/*.test.ts', 'packages/**/tests/**/*.test.ts', 'apps/**/src/**/*.test.ts'],
    exclude: ['node_modules', 'dist', 'src/**'],
    environment: 'node',
    testTimeout: 30_000,
    hookTimeout: 30_000,
    pool: 'forks',
    poolOptions: { forks: { singleFork: false } },
  },
});
