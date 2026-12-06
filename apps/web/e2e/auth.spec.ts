import { expect, test } from '@playwright/test';
import { mainNav, signIn, signInAndWait, ZANZIBAR } from './helpers';

test('owner signs in, sees the workspace and signs out', async ({ page }) => {
  await signInAndWait(page, ZANZIBAR, 'owner@zanzibar-linen.test');
  await expect(page.getByText('Zanzibar Linen Services').first()).toBeVisible();
  await expect(mainNav(page).getByRole('link', { name: 'Users', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login/);

  // The session is gone: protected pages redirect back to sign-in.
  await page.goto('/users');
  await expect(page).toHaveURL(/\/login\?next=%2Fusers/);
});

test('wrong password shows a generic error', async ({ page }) => {
  await signIn(page, ZANZIBAR, 'owner@zanzibar-linen.test', 'not-the-password-1');
  await expect(page.getByRole('alert')).toContainText(
    'The workspace, email or password is incorrect.',
  );
  await expect(page).toHaveURL(/\/login/);
});

test('session survives a page reload via the refresh cookie', async ({ page }) => {
  await signInAndWait(page, ZANZIBAR, 'owner@zanzibar-linen.test');
  await page.reload();
  await expect(
    page.getByRole('heading', { level: 1, name: /Good (morning|afternoon|evening)/ }),
  ).toBeVisible();
});
