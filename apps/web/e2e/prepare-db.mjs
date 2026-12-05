// Prepares the dedicated e2e database: applies migrations (Prisma creates the database if it does
// not exist) and loads the demo seed (idempotent). Runs before the API server starts (see playwright.config.ts).
import { execSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is required');
const apiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../api');
const dbName = new URL(url).pathname.slice(1);
if (!/^[a-z0-9_]+$/i.test(dbName) || !dbName.includes('e2e'))
  throw new Error('Refusing to prepare a database whose name does not contain "e2e"');

const run = (cmd) =>
  execSync(cmd, {
    cwd: apiDir,
    stdio: ['ignore', 'ignore', 'inherit'],
    env: { ...process.env, PRISMA_HIDE_UPDATE_MESSAGE: '1' },
  });

run('pnpm exec prisma migrate deploy');
run('pnpm exec tsx prisma/seed.ts');
