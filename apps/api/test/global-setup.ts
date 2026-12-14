import { execSync } from 'node:child_process';

/**
 * Applies migrations to the dedicated test database once per run (non-destructive, and verifies
 * that the migrations apply). Tests never truncate data: each test file provisions its own
 * uniquely named tenants, which also exercises tenant isolation against co-existing data.
 */
export default function setup() {
  const url =
    process.env.TEST_DATABASE_URL ??
    'postgresql://linenflow:linenflow@127.0.0.1:5432/linenflow_test';
  execSync('npx prisma migrate deploy', {
    stdio: 'pipe',
    env: { ...process.env, DATABASE_URL: url, PRISMA_HIDE_UPDATE_MESSAGE: '1' },
  });
}
