import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // M4 runs 40-year simulations (518,400 ticks/year) across several seeds;
    // each run takes several seconds in Node, beyond the default 5s per-test
    // timeout. The assertions themselves are unchanged.
    testTimeout: 180000,
  },
});
