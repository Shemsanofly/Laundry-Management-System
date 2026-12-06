import { expect, test } from '@playwright/test';
import { DEMO_PASSWORD, mainNav, PEMBA, signInAndWait, ZANZIBAR } from './helpers';

test('a laundry operator only sees the modules their role allows', async ({ page }) => {
  await signInAndWait(page, ZANZIBAR, 'operator@zanzibar-linen.test');
  await expect(mainNav(page).getByRole('link', { name: 'Users', exact: true })).toHaveCount(0);
  await expect(mainNav(page).getByRole('link', { name: 'Settings', exact: true })).toHaveCount(0);

  // Typing the URL shows the no-access page…
  await page.goto('/users');
  await expect(page.getByRole('heading', { name: 'No access' })).toBeVisible();

  // …and the API itself refuses with a valid operator token, independent of the UI.
  const login = await page.request.post('/api/v1/auth/login', {
    data: { workspace: ZANZIBAR, email: 'operator@zanzibar-linen.test', password: DEMO_PASSWORD },
  });
  expect(login.ok()).toBe(true);
  const { accessToken } = (await login.json()) as { accessToken: string };
  const res = await page.request.get('/api/v1/users', {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  expect(res.status()).toBe(403);
});

test('workspaces are isolated: another tenant never sees Zanzibar users', async ({ page }) => {
  await signInAndWait(page, PEMBA, 'owner@pemba-laundry.test');
  await mainNav(page).getByRole('link', { name: 'Users', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Users' })).toBeVisible();
  await expect(page.getByText('owner@pemba-laundry.test')).toBeVisible();
  await expect(page.getByText(/zanzibar-linen\.test/)).toHaveCount(0);

  // Same check through the command palette search.
  await page.keyboard.press('Control+k');
  await page.keyboard.type('Asha');
  await expect(page.getByText('No results found.')).toBeVisible();
});

test('the owner adds a user who can then sign in with the assigned role', async ({
  page,
  browser,
}) => {
  const email = `e2e.${Date.now()}@zanzibar-linen.test`;
  const password = 'E2e-initial-pass-1';
  await signInAndWait(page, ZANZIBAR, 'owner@zanzibar-linen.test', DEMO_PASSWORD);
  await mainNav(page).getByRole('link', { name: 'Users', exact: true }).click();
  await page.getByRole('button', { name: 'Add user' }).click();

  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name').fill('Neema Hassan');
  await dialog.getByLabel('Email').fill(email);
  await dialog.getByRole('combobox').click();
  await page.getByRole('option', { name: 'Receptionist' }).click();
  await dialog.getByLabel('Initial password').fill(password);
  await dialog.getByRole('button', { name: 'Create user' }).click();
  await expect(page.getByText('Neema Hassan was added')).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: email })).toHaveCount(1);

  const other = await browser.newContext();
  const page2 = await other.newPage();
  await signInAndWait(page2, ZANZIBAR, email, password);
  await expect(mainNav(page2).getByRole('link', { name: 'Users' })).toHaveCount(0);
  await other.close();
});
