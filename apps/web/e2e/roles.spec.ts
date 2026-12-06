import { expect, test } from '@playwright/test';
import { mainNav, signInAndWait, ZANZIBAR } from './helpers';

test('the owner role is protected and cannot be edited', async ({ page }) => {
  await signInAndWait(page, ZANZIBAR, 'owner@zanzibar-linen.test');
  await mainNav(page).getByRole('link', { name: 'Roles & permissions', exact: true }).click();
  await page.getByRole('link', { name: 'Business Owner' }).click();
  await expect(page.getByText(/always has every permission/)).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'Orders: View', exact: true })).toBeDisabled();
});

test('a custom role can be created, granted permissions and deleted', async ({ page }) => {
  const name = `Night shift ${Date.now()}`;
  await signInAndWait(page, ZANZIBAR, 'owner@zanzibar-linen.test');
  await mainNav(page).getByRole('link', { name: 'Roles & permissions', exact: true }).click();
  await page.getByRole('button', { name: 'New role' }).click();
  await page.getByRole('dialog').getByLabel('Role name').fill(name);
  await page.getByRole('dialog').getByRole('button', { name: 'Create role' }).click();
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();

  // Granting "edit" also grants "view".
  await page.getByRole('checkbox', { name: 'Orders: Edit', exact: true }).click();
  await expect(page.getByRole('checkbox', { name: 'Orders: View', exact: true })).toBeChecked();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText(`Role "${name}" saved`)).toBeVisible();

  await page.reload();
  await expect(page.getByRole('checkbox', { name: 'Orders: Edit', exact: true })).toBeChecked();

  await page.getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page).toHaveURL(/\/roles$/);
  await expect(page.getByRole('link', { name })).toHaveCount(0);
});
