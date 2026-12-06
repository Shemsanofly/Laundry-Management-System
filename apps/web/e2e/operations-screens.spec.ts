import { expect, test } from '@playwright/test';
import { mainNav, signInAndWait, ZANZIBAR } from './helpers';

/**
 * Every Phase 3 screen opens from the menu with the seeded demo data, shows its heading and
 * raises no uncaught error, and the machine, batch and purchase-order detail pages open from
 * their lists.
 */

const SCREENS: [link: string, heading: string][] = [
  ['Production', 'Production'],
  ['Machines', 'Machines'],
  ['Quality control', 'Quality control'],
  ['Inventory', 'Inventory'],
  ['Purchase orders', 'Purchase orders'],
  ['Suppliers', 'Suppliers'],
  ['Expenses', 'Expenses'],
  ['Utility meters', 'Utility meters'],
  ['Employees', 'Employees'],
  ['Shifts', 'Shifts'],
  ['Attendance', 'Attendance'],
];

test('Phase 3 screens open for the owner without errors', async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await signInAndWait(page, ZANZIBAR, 'owner@zanzibar-linen.test');

  for (const [link, heading] of SCREENS) {
    await mainNav(page).getByRole('link', { name: link, exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    await expect(page.getByText('Something went wrong')).toHaveCount(0);
  }

  // Detail pages from the seeded data.
  await mainNav(page).getByRole('link', { name: 'Machines', exact: true }).click();
  await page
    .getByRole('row', { name: /Washer-extractor 1/ })
    .first()
    .click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Washer-extractor 1');

  await mainNav(page).getByRole('link', { name: 'Purchase orders', exact: true }).click();
  await page
    .getByRole('row', { name: /PO-\d{4}-\d{6}/ })
    .first()
    .click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText(/PO-\d{4}-\d{6}/);

  await mainNav(page).getByRole('link', { name: 'Production', exact: true }).click();
  await page.getByRole('tab', { name: 'Batches' }).click();
  await page
    .getByRole('row', { name: /BAT-\d{4}-\d{6}/ })
    .first()
    .click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText(/BAT-\d{4}-\d{6}/);

  expect(errors).toEqual([]);
});
