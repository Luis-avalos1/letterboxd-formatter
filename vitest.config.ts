import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
    coverage: {
      provider: 'v8',
      include: ['src/core/**/*.ts'],
      // The core is pure and fully reachable; anything less means an untested
      // branch is shipping.
      thresholds: { lines: 90, functions: 90, branches: 85, statements: 90 },
    },
  },
});
