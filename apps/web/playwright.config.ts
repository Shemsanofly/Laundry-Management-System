import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests run the real API (against a dedicated, seeded PostgreSQL database) and the Vite
 * dev server on their own ports, so they never touch the development database.
 */
const E2E_DATABASE_URL =
  process.env.E2E_DATABASE_URL ?? 'postgresql://linenflow:linenflow@127.0.0.1:5432/linenflow_e2e';
const API_PORT = 4010;
const WEB_PORT = 5180;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    trace: 'off',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'node e2e/prepare-db.mjs && pnpm --filter @linenflow/api exec tsx src/server.ts',
      url: `http://localhost:${API_PORT}/api/v1/health/ready`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        NODE_ENV: 'development',
        LOG_LEVEL: 'warn',
        PORT: String(API_PORT),
        DATABASE_URL: E2E_DATABASE_URL,
        APP_URL: `http://localhost:${WEB_PORT}`,
        CORS_ORIGINS: `http://localhost:${WEB_PORT}`,
        RATE_LIMIT_ENABLED: 'false',
        UPLOAD_DIR: './test-uploads',
      },
    },
    {
      command: `pnpm exec vite --port ${WEB_PORT} --strictPort`,
      url: `http://localhost:${WEB_PORT}`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: { VITE_API_PROXY_TARGET: `http://localhost:${API_PORT}` },
    },
  ],
});
