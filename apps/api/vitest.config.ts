import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    globalSetup: ['./test/global-setup.ts'],
    fileParallelism: false,
    sequence: { concurrent: false },
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: 'file:./test.db',
      LOG_LEVEL: 'silent',
      // Tests assert what happens after a verified KYC, which a developer's .env
      // turns on. Pin it here so a clean checkout and CI behave the same.
      KYC_AUTO_VERIFY: 'true',
    },
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
