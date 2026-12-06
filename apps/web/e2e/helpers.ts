import { expect, type Page } from '@playwright/test';

/** Demo accounts created by apps/api/prisma/seed.ts (development/e2e only). */
export const DEMO_PASSWORD = 'LinenFlow#2026';
export const ZANZIBAR = 'zanzibar-linen';
export const PEMBA = 'pemba-laundry';

export async function signIn(
  page: Page,
  workspace: string,
  email: string,
  password = DEMO_PASSWORD,
) {
  await page.goto('/login');
  await page.getByLabel('Workspace').fill(workspace);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

export async function signInAndWait(
  page: Page,
  workspace: string,
  email: string,
  password = DEMO_PASSWORD,
) {
  await signIn(page, workspace, email, password);
  await expect(
    page.getByRole('heading', { level: 1, name: /Good (morning|afternoon|evening)/ }),
  ).toBeVisible();
}

export function mainNav(page: Page) {
  return page.getByRole('navigation', { name: 'Main navigation' });
}

/** Draws a short zig-zag on the stop dialog's signature pad (pointer events, like a finger). */
export async function drawSignature(page: Page) {
  const pad = page.getByTestId('signature-pad');
  await pad.scrollIntoViewIfNeeded();
  const box = await pad.boundingBox();
  if (!box) throw new Error('Signature pad is not visible');
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + 24, y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) {
    await page.mouse.move(box.x + 24 + i * 24, y + (i % 2 ? -24 : 24), { steps: 3 });
  }
  await page.mouse.up();
  await expect(pad).toHaveAttribute('aria-label', 'Signature pad, signed');
}
