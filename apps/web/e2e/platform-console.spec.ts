import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { ZANZIBAR } from './helpers';

/**
 * The platform console, end to end: a brand-new operator (created with the `pnpm operator` CLI,
 * like a real deployment) signs in for the first time, sets up the mandatory two-step
 * verification, opens a workspace and makes an audited change.
 *
 * A fresh operator per run keeps the test repeatable: the seeded operator stays enrolled after its
 * first sign-in, and a TOTP code cannot be used twice.
 */

const apiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../api');
// otplib is a dependency of the API (it is what verifies the codes), not of the web app.
const { authenticator } = createRequire(path.join(apiDir, 'package.json'))('otplib') as {
  authenticator: { generate: (secret: string) => string };
};
const DATABASE_URL =
  process.env.E2E_DATABASE_URL ?? 'postgresql://linenflow:linenflow@127.0.0.1:5432/linenflow_e2e';

const email = `e2e.operator.${Date.now()}@linenflow.test`;
const password = `E2e-operator-${Date.now()}`;
// A second operator, managed from the console by the first.
const colleagueEmail = `e2e.colleague.${Date.now()}@linenflow.test`;

function operatorCli(args: string[], input?: string) {
  return execFileSync('pnpm', ['exec', 'tsx', 'src/scripts/operator.ts', ...args], {
    cwd: apiDir,
    input,
    env: { ...process.env, DATABASE_URL, NODE_ENV: 'development' },
    stdio: ['pipe', 'pipe', 'pipe'],
  }).toString();
}

test.beforeAll(() => {
  const out = operatorCli(
    [
      'create',
      '--email',
      email,
      '--name',
      'E2E Operator',
      '--role',
      'SUPER_ADMIN',
      '--password-stdin',
    ],
    password,
  );
  expect(out).toContain('Created');
  expect(
    operatorCli(
      [
        'create',
        '--email',
        colleagueEmail,
        '--name',
        'E2E Colleague',
        '--role',
        'SUPPORT',
        '--password-stdin',
      ],
      `E2e-colleague-${Date.now()}`,
    ),
  ).toContain('Created');
});

test.afterAll(() => {
  // Leave nothing usable behind in the e2e database.
  operatorCli(['disable', '--email', email]);
  operatorCli(['disable', '--email', colleagueEmail]);
});

test('an operator enrols two-step verification, opens a workspace and changes it (audited)', async ({
  page,
}) => {
  // A workspace session is not an operator session: the console asks for its own sign-in.
  await page.goto('/platform/tenants');
  await expect(page).toHaveURL(/\/platform\/login/);
  await expect(
    page.getByRole('heading', { name: 'Sign in to the platform console' }),
  ).toBeVisible();

  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Continue' }).click();

  // First sign-in: two-step verification must be set up before anything else.
  await expect(page.getByRole('heading', { name: 'Set up two-step verification' })).toBeVisible();
  await expect(page.getByRole('img', { name: 'QR code for your authenticator app' })).toBeVisible();
  const secret = (await page.getByTestId('totp-secret').textContent())?.trim() ?? '';
  expect(secret).toMatch(/^[A-Z2-7]{16,}$/);
  await page.getByLabel('Verification code').fill(authenticator.generate(secret));
  await page.getByRole('button', { name: 'Turn on and sign in' }).click();

  // Signed in, back on the page that was asked for.
  await expect(page.getByRole('heading', { level: 1, name: 'Workspaces' })).toBeVisible();
  await expect(page.getByText('Platform console').first()).toBeVisible();

  // Open a workspace (this read is audited).
  await page.getByRole('searchbox', { name: 'Search name or address' }).fill(ZANZIBAR);
  const row = page.getByRole('row').filter({ hasText: ZANZIBAR });
  await expect(row).toHaveCount(1);
  await row.click();
  await expect(page).toHaveURL(/\/platform\/tenants\/[a-z0-9]+$/);
  await expect(page.getByText('Everything you open or change here is recorded')).toBeVisible();

  // An audited change: a user-limit override, with a reason.
  await page.getByRole('tab', { name: 'Limits & features' }).click();
  await page.getByLabel('Maximum users').fill('250');
  await page.getByLabel('Reason').fill('E2E: temporary limit for a pilot');
  await page.getByRole('button', { name: 'Save limits' }).click();
  await expect(page.getByText('Limits saved')).toBeVisible();
  await expect(page.getByText('/ 250')).toBeVisible();

  // The workspace's audit trail shows the change, made by this operator.
  await page.getByRole('tab', { name: 'Audit' }).click();
  const entry = page.getByRole('row').filter({ hasText: 'platform.tenant.limits_changed' }).first();
  await expect(entry).toBeVisible();
  await expect(entry).toContainText('E2E Operator');

  // And so does the platform audit log.
  await page
    .getByRole('navigation', { name: 'Console navigation' })
    .getByRole('link', { name: 'Audit log' })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: 'Platform audit log' })).toBeVisible();
  await expect(
    page.getByRole('row').filter({ hasText: 'platform.tenant.limits_changed' }).first(),
  ).toBeVisible();

  // Put the limit back to the plan's value so other tests see the seeded workspace unchanged.
  await page.goBack();
  await page.getByRole('tab', { name: 'Limits & features' }).click();
  await page.getByLabel('Maximum users').fill('');
  await page.getByLabel('Reason').fill('E2E: pilot over, back to the plan limit');
  await page.getByRole('button', { name: 'Save limits' }).click();
  await expect(page.getByText('Limits saved').last()).toBeVisible();
  await expect(page.getByLabel('Maximum users')).toHaveValue('');

  // Managing another operator takes a written reason too, and the reason lands in the audit log.
  await page
    .getByRole('navigation', { name: 'Console navigation' })
    .getByRole('link', { name: 'Operators' })
    .click();
  const colleague = page.getByRole('row').filter({ hasText: colleagueEmail });
  await expect(colleague).toContainText('Active');
  await colleague.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Disable' }).click();
  const dialog = page.getByRole('dialog', { name: 'Disable E2E Colleague?' });
  await dialog.getByRole('button', { name: 'Disable' }).click();
  await expect(dialog.getByText(/at least 3 characters/)).toBeVisible();
  await dialog.getByLabel('Reason').fill('E2E: access review');
  await dialog.getByRole('button', { name: 'Disable' }).click();
  await expect(dialog).toBeHidden();
  await expect(colleague).toContainText('Disabled');

  await page
    .getByRole('navigation', { name: 'Console navigation' })
    .getByRole('link', { name: 'Audit log' })
    .click();
  await expect(
    page
      .getByRole('row')
      .filter({ hasText: 'platform.operator.disabled' })
      .filter({ hasText: 'E2E Operator' })
      .filter({ hasText: 'Reason: E2E: access review' })
      .first(),
  ).toBeVisible();
});
