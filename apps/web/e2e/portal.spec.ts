import { expect, type Page, test } from '@playwright/test';
import { DEMO_PASSWORD, signIn, signInAndWait, ZANZIBAR } from './helpers';

/** Portal account for Shangani Heritage Hotel, created by apps/api/prisma/seed-portal.ts. */
const PORTAL_EMAIL = 'portal@shangani-heritage.test';

async function signInPortal(page: Page) {
  await signIn(page, ZANZIBAR, PORTAL_EMAIL);
  await expect(page).toHaveURL(/\/portal$/);
  await expect(page.getByRole('heading', { level: 1, name: /^Welcome, / })).toBeVisible();
}

function portalNav(page: Page) {
  return page.getByRole('navigation', { name: 'Main navigation' });
}

test('a customer requests a collection and sees it scheduled by the laundry', async ({
  page,
  browser,
}) => {
  test.setTimeout(90_000);
  await signInPortal(page);

  // Request a collection with one estimated item.
  await portalNav(page).getByRole('link', { name: 'Requests', exact: true }).click();
  // The overview has the same button; wait for the requests page before clicking.
  await expect(page.getByRole('heading', { level: 1, name: 'Collection requests' })).toBeVisible();
  await page.getByRole('button', { name: 'Request a collection' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Add an item' }).click();
  await dialog.getByRole('combobox', { name: 'Item' }).click();
  await page.getByRole('option', { name: 'Bath towel' }).click();
  await dialog.getByRole('spinbutton', { name: 'Pieces' }).fill('40');
  await dialog.getByLabel('Notes for the laundry').fill('e2e: towels from the spa');
  await dialog.getByRole('button', { name: 'Send request' }).click();
  const toast = page.getByText(/^Request \S+ sent$/);
  await expect(toast).toBeVisible();
  const requestNumber = (await toast.textContent())!.replace(/^Request (\S+) sent$/, '$1');
  const row = page.getByRole('row').filter({ hasText: requestNumber });
  await expect(row.getByText('Requested', { exact: true })).toBeVisible();

  // Front desk schedules it, which creates the collection order.
  const staffContext = await browser.newContext();
  const staff = await staffContext.newPage();
  await signInAndWait(staff, ZANZIBAR, 'owner@zanzibar-linen.test');
  await staff.goto('/collection-requests');
  const staffRow = staff.getByRole('row').filter({ hasText: requestNumber });
  await staffRow.getByRole('button', { name: 'Schedule' }).click();
  const schedule = staff.getByRole('dialog');
  await schedule.getByRole('combobox', { name: 'Branch' }).click();
  await staff.getByRole('option', { name: 'Stone Town' }).click();
  await expect(schedule.getByRole('spinbutton', { name: 'Quantity' })).toHaveValue('40');
  await schedule.getByRole('button', { name: 'Schedule' }).click();
  await expect(staff.getByText(new RegExp(`^${requestNumber} scheduled as order `))).toBeVisible();
  await staffContext.close();

  // The customer sees the new status (live update or on reload).
  await page.reload();
  await expect(
    page
      .getByRole('row')
      .filter({ hasText: requestNumber })
      .getByText('Scheduled', { exact: true }),
  ).toBeVisible();
});

test('a customer follows a complaint but never sees the staff internal note', async ({ page }) => {
  await signInPortal(page);
  await portalNav(page).getByRole('link', { name: 'Complaints', exact: true }).click();
  await page.getByRole('row').filter({ hasText: 'Grey marks on king-size sheets' }).click();
  await expect(page.getByText(/collect the affected sheets tomorrow/)).toBeVisible();
  await expect(page.getByText(/ironer belt/)).toHaveCount(0);
});

test('a customer reads their account statement and downloads it', async ({ page }) => {
  await signInPortal(page);
  await portalNav(page).getByRole('link', { name: 'Statement', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Account statement' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Statement summary' })).toContainText(
    'Closing balance',
  );
  await expect(page.getByRole('heading', { name: /^Open invoices on / })).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download PDF' }).click();
  expect((await download).suggestedFilename()).toMatch(/^statement-.+\.pdf$/);
});

test('portal users are confined to the portal and their own organisation', async ({ page }) => {
  await signInPortal(page);

  // Staff screens redirect back into the portal…
  await page.goto('/orders');
  await expect(page).toHaveURL(/\/portal$/);

  // …and the API refuses staff endpoints for a portal token, whatever the UI shows.
  const login = await page.request.post('/api/v1/auth/login', {
    data: { workspace: ZANZIBAR, email: PORTAL_EMAIL, password: DEMO_PASSWORD },
  });
  expect(login.ok()).toBe(true);
  const { accessToken } = (await login.json()) as { accessToken: string };
  const headers = { Authorization: `Bearer ${accessToken}` };
  expect((await page.request.get('/api/v1/orders', { headers })).status()).toBe(403);
  expect((await page.request.get('/api/v1/customers', { headers })).status()).toBe(403);

  // The session is bound to Shangani Heritage Hotel; nothing in the request can change that.
  const account = (await (
    await page.request.get('/api/v1/portal/account', { headers })
  ).json()) as {
    customer: { name: string };
  };
  expect(account.customer.name).toBe('Shangani Heritage Hotel');

  // The statement is always the signed-in customer's own; the back-office one is refused.
  const statement = (await (
    await page.request.get('/api/v1/portal/statement', { headers })
  ).json()) as { customer: { name: string } };
  expect(statement.customer.name).toBe('Shangani Heritage Hotel');
  expect((await page.request.get('/api/v1/customers/any/statement', { headers })).status()).toBe(
    403,
  );

  // An id from another customer is not found, not forbidden (no existence leak).
  const foreign = await page.request.get('/api/v1/portal/orders/does-not-belong-here', { headers });
  expect(foreign.status()).toBe(404);
});
