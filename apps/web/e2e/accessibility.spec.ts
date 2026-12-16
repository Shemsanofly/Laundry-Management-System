import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { signIn, signInAndWait, ZANZIBAR } from './helpers';

/**
 * Automated accessibility checks (axe-core, WCAG 2.1 A and AA rules) on the platform console and
 * the workspace pages added with it. Every page is scanned after its data has loaded, and each
 * dialog is scanned while open. Automated rules catch only part of WCAG: keyboard order, screen
 * reader wording and zoom still need a person.
 */

const apiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../api');
const { authenticator } = createRequire(path.join(apiDir, 'package.json'))('otplib') as {
  authenticator: { generate: (secret: string) => string };
};
const DATABASE_URL =
  process.env.E2E_DATABASE_URL ?? 'postgresql://linenflow:linenflow@127.0.0.1:5432/linenflow_e2e';

const email = `e2e.a11y.${Date.now()}@linenflow.test`;
const password = `E2e-a11y-${Date.now()}`;

function operatorCli(args: string[], input?: string) {
  return execFileSync('pnpm', ['exec', 'tsx', 'src/scripts/operator.ts', ...args], {
    cwd: apiDir,
    input,
    env: { ...process.env, DATABASE_URL, NODE_ENV: 'development' },
    stdio: ['pipe', 'pipe', 'pipe'],
  }).toString();
}

/** Opens a page and waits for its heading and for loading placeholders to go. */
async function open(page: Page, url: string) {
  await page.goto(url);
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  await expect(page.locator('[data-slot="skeleton"]')).toHaveCount(0, { timeout: 15_000 });
}

/** The part of the browser's Animation API used below (the e2e config has no DOM types). */
interface RunningAnimation {
  effect: { getComputedTiming(): { iterations?: number } } | null;
  finished: Promise<unknown>;
}

/** Waits for finite animations and transitions (fades, slides) to end; spinners are skipped. */
async function settle(page: Page) {
  await page.waitForTimeout(600);
  await page.evaluate(() => {
    const doc = (globalThis as unknown as { document: { getAnimations(): RunningAnimation[] } })
      .document;
    return Promise.all(
      doc
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    );
  });
}

async function violationsOn(page: Page) {
  await settle(page);
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  return violations;
}

/** Waits (up to 15 s) for notification toasts to close; carries on if they stay. */
async function waitForToasts(page: Page) {
  await page
    .locator('[data-sonner-toast]')
    .first()
    .waitFor({ state: 'detached', timeout: 15_000 })
    .catch(() => undefined);
}

/**
 * Scans the page and returns one readable line per violation (rule, impact, first targets).
 * Axe measures colours as they are at that instant, so a notification toast that slides in during
 * a scan (reminders arrive in bursts) can show up half faded; a page with findings is scanned once
 * more after the toasts have closed and the page has settled, and only what is still there is
 * reported.
 */
async function scan(page: Page, where: string): Promise<string[]> {
  let violations = await violationsOn(page);
  if (violations.length > 0) {
    await waitForToasts(page);
    violations = await violationsOn(page);
  }
  return violations.map(
    (v) =>
      `${where}: ${v.id} (${v.impact}) ${v.help} — ${v.nodes
        .slice(0, 3)
        .map((n) => `${n.target.join(' ')} ${n.html.replace(/\s+/g, ' ').slice(0, 160)}`)
        .join(' | ')}${v.nodes.length > 3 ? ` (+${v.nodes.length - 3} more)` : ''}`,
  );
}

test.beforeAll(() => {
  operatorCli(
    ['create', '--email', email, '--name', 'E2E A11y', '--role', 'SUPER_ADMIN', '--password-stdin'],
    password,
  );
});

test.afterAll(() => {
  operatorCli(['disable', '--email', email]);
});

test('platform console pages have no automatically detectable accessibility violations', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const found: string[] = [];

  await page.goto('/platform/login');
  await expect(
    page.getByRole('heading', { name: 'Sign in to the platform console' }),
  ).toBeVisible();
  found.push(...(await scan(page, 'sign-in')));
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'Set up two-step verification' })).toBeVisible();
  found.push(...(await scan(page, 'two-step setup')));
  const secret = (await page.getByTestId('totp-secret').textContent())?.trim() ?? '';
  await page.getByLabel('Verification code').fill(authenticator.generate(secret));
  await page.getByRole('button', { name: 'Turn on and sign in' }).click();
  await page.waitForURL((u) => !u.pathname.includes('/login'));

  const pages: [string, string][] = [
    ['/platform', 'Overview'],
    ['/platform/tenants', 'Workspaces'],
    ['/platform/plans', 'Plans'],
    ['/platform/revenue', 'Revenue'],
    ['/platform/support', 'Support requests'],
    ['/platform/flags', 'Feature flags'],
    ['/platform/health', 'System health'],
    ['/platform/audit', 'Platform audit log'],
    ['/platform/operators', 'Operators'],
    ['/platform/account', 'My account'],
  ];
  for (const [url, heading] of pages) {
    await page.goto(url);
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    found.push(...(await scan(page, url)));
  }

  // Dialogs: a new plan and a new operator.
  await page.goto('/platform/plans');
  await page.getByRole('button', { name: 'New plan' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  found.push(...(await scan(page, 'new plan dialog')));
  await page.keyboard.press('Escape');

  await page.goto('/platform/operators');
  await page.getByRole('button', { name: 'New operator' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  found.push(...(await scan(page, 'new operator dialog')));
  await page.keyboard.press('Escape');

  // A workspace and each of its tabs.
  await page.goto('/platform/tenants');
  await page.getByRole('row').filter({ hasText: ZANZIBAR }).click();
  await expect(page).toHaveURL(/\/platform\/tenants\/[a-z0-9]+$/);
  const tabs = page.getByRole('tab');
  await expect(tabs.first()).toBeVisible();
  const count = await tabs.count();
  expect(count).toBeGreaterThan(3);
  for (let i = 0; i < count; i++) {
    const name = (await tabs.nth(i).textContent())?.trim() ?? String(i);
    await tabs.nth(i).click();
    found.push(...(await scan(page, `workspace tab ${name}`)));
  }

  // A support request.
  await page.goto('/platform/support');
  const request = page.getByRole('row', { name: /SUP-/ }).first();
  await request.click();
  await expect(page).toHaveURL(/\/platform\/support\/[a-z0-9]+$/);
  await expect(page.getByRole('heading', { name: 'Conversation' })).toBeVisible();
  found.push(...(await scan(page, 'support request')));

  expect(found, found.join('\n')).toEqual([]);
});

test('workspace billing, support and messaging pages have no automatically detectable accessibility violations', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const found: string[] = [];
  await signInAndWait(page, ZANZIBAR, `owner@${ZANZIBAR}.test`);
  const pages: [string, string][] = [
    ['/settings?tab=billing', 'Settings'],
    ['/settings?tab=messaging', 'Settings'],
    ['/settings?tab=integrations', 'Settings'],
    ['/settings/messages', 'Message log'],
    ['/support', 'Help & support'],
    ['/payment-requests', 'Mobile-money requests'],
    ['/audit-log', 'Audit log'],
  ];
  for (const [url, heading] of pages) {
    await page.goto(url);
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    found.push(...(await scan(page, url)));
  }
  await page.goto('/support?new=billing');
  await expect(page.getByRole('dialog')).toBeVisible();
  found.push(...(await scan(page, 'new support request dialog')));

  expect(found, found.join('\n')).toEqual([]);
});

// Both themes can be chosen by the user, so the workspace and the portal are scanned in each.
for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(`${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test('every workspace page has no automatically detectable accessibility violations', async ({
      page,
    }) => {
      test.setTimeout(240_000);
      const found: string[] = [];
      await signInAndWait(page, ZANZIBAR, `owner@${ZANZIBAR}.test`);
      found.push(...(await scan(page, 'home')));
      for (const url of [
        '/notifications',
        '/profile',
        '/orders',
        '/orders/new',
        '/discrepancies',
        '/logistics',
        '/customers',
        '/catalog',
        '/invoices',
        '/credit-notes',
        '/quotations',
        '/quotations/new',
        '/recurring-invoices',
        '/recurring-invoices/new',
        '/payments',
        '/reports',
        '/production',
        '/machines',
        '/quality',
        '/inventory',
        '/purchase-orders',
        '/suppliers',
        '/expenses',
        '/utilities',
        '/employees',
        '/shifts',
        '/attendance',
        '/collection-requests',
        '/complaints',
        '/scan',
        '/sync',
        '/users',
        '/roles',
        '/branches',
        '/settings',
      ]) {
        await open(page, url);
        found.push(...(await scan(page, url)));
      }
      // Detail pages: the first order, customer, invoice, credit note, quotation and recurring
      // invoice (all seeded).
      for (const list of [
        '/orders',
        '/customers',
        '/invoices',
        '/credit-notes',
        '/quotations',
        '/recurring-invoices',
      ]) {
        await open(page, list);
        await page.getByRole('row').nth(1).click();
        await expect(page).toHaveURL(new RegExp(`${list}/[a-z0-9]+$`));
        await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
        await expect(page.locator('[data-slot="skeleton"]')).toHaveCount(0, { timeout: 15_000 });
        found.push(...(await scan(page, `${list} detail`)));
        if (list === '/customers') {
          await page.getByRole('tab', { name: 'Statement' }).click();
          await expect(page.getByRole('heading', { name: 'Account activity' })).toBeVisible();
          found.push(...(await scan(page, 'customer statement')));
        }
      }
      // The credit note dialog, on the seeded part-paid invoice.
      await open(page, '/invoices?status=PARTIALLY_PAID');
      await page.getByRole('row').nth(1).click();
      await page.getByRole('button', { name: 'Issue credit note' }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      found.push(...(await scan(page, 'credit note dialog')));
      await page.keyboard.press('Escape');

      expect(found, found.join('\n')).toEqual([]);
    });

    test('customer portal pages have no automatically detectable accessibility violations', async ({
      page,
    }) => {
      test.setTimeout(120_000);
      const found: string[] = [];
      await signIn(page, ZANZIBAR, 'portal@shangani-heritage.test');
      await expect(page).toHaveURL(/\/portal/);
      for (const url of [
        '/portal',
        '/portal/orders',
        '/portal/requests',
        '/portal/deliveries',
        '/portal/invoices',
        '/portal/statement',
        '/portal/quotations',
        '/portal/issues',
        '/portal/complaints',
        '/portal/agreements',
        '/portal/reports',
      ]) {
        await open(page, url);
        found.push(...(await scan(page, url)));
      }
      expect(found, found.join('\n')).toEqual([]);
    });
  });
}
