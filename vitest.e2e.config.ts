import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globalSetup: ['tests/support/temporaryRoot.ts'],
    include: ['tests/e2e/**/*.test.ts'],
    reporters: ['verbose'],
    testTimeout: 120_000,
    hookTimeout: 120_000,
    // Packing writes the archive in the repository root.
    fileParallelism: false,
  },
});
