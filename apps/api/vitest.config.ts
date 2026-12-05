import { defineConfig } from 'vitest/config';

const testDatabaseUrl =
  process.env.TEST_DATABASE_URL ?? 'mysql://root:rootpass@127.0.0.1:3306/linenflow_test';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts', 'src/**/*.test.ts'],
    globalSetup: ['test/global-setup.ts'],
    setupFiles: ['test/setup.ts'],
    // Integration tests share one MySQL database; each file creates its own isolated tenants.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: testDatabaseUrl,
      RATE_LIMIT_ENABLED: 'false',
      UPLOAD_DIR: './test-uploads',
      LOGIN_MAX_ATTEMPTS: '5',
    },
  },
});
