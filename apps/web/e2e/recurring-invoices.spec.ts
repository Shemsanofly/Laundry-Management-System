import { expect, test } from '@playwright/test';
import { signInAndWait, ZANZIBAR } from './helpers';

/**
 * A recurring invoice from start to end: staff sets up a weekly schedule that started ten days
 * ago, bills the week that has ended with "Bill now", finds the draft invoice linked back to the
 * schedule, then pauses, resumes and ends it. A new schedule per run keeps the test repeatable.
 */

/** A calendar date in the demo workspace's time zone, `days` from today. */
function workspaceDate(days: number) {
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Dar_es_Salaam',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

test('a weekly recurring invoice bills an ended week, then is paused, resumed and ended', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const name = `e2e: weekly towel rental ${Date.now()}`;
  await signInAndWait(page, ZANZIBAR, 'owner@zanzibar-linen.test');

  await page.goto('/recurring-invoices/new');
  await expect(
    page.getByRole('heading', { level: 1, name: 'New recurring invoice' }),
  ).toBeVisible();
  await page.getByRole('textbox', { name: 'Schedule', exact: true }).fill(name);
  await page.getByRole('combobox', { name: 'Customer' }).click();
  await page.getByPlaceholder('Search customers…').fill('Shangani');
  await page.getByRole('option', { name: /Shangani Heritage Hotel/ }).click();
  await page.getByRole('combobox', { name: 'Frequency' }).click();
  await page.getByRole('option', { name: 'Weekly' }).click();
  await page.getByLabel('Start date').fill(workspaceDate(-10));
  await page.getByRole('switch', { name: /Include delivered orders/ }).click();
  await page.getByRole('button', { name: 'Add charge' }).click();
  await page.getByLabel('Description').fill('Pool towel rental');
  await page.getByLabel('Quantity').fill('40');
  await page.getByLabel(/^Unit price/).fill('500');
  await page.getByRole('button', { name: 'New schedule' }).click();

  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  await expect(page.getByText('No period has been billed yet.')).toBeVisible();

  // The first week has ended: billing it now makes a draft invoice.
  await page.getByRole('button', { name: 'Bill now' }).click();
  await expect(page.getByText('Billing done for the periods that have ended')).toBeVisible();
  const history = page.getByRole('table').filter({ hasText: 'Period' }).last();
  await expect(history.getByText('Draft made')).toBeVisible();
  await history.getByRole('link', { name: 'Draft' }).click();
  await expect(page.getByText(/Made by a recurring schedule for/)).toBeVisible();
  await expect(page.getByText(/Pool towel rental \(/)).toBeVisible();
  await page.getByRole('link', { name }).click();

  // Pause, resume and end.
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  await page.getByRole('button', { name: 'Pause' }).click();
  await expect(page.getByText('Schedule paused')).toBeVisible();
  await page.getByRole('button', { name: 'Resume' }).click();
  await expect(page.getByText('Schedule resumed')).toBeVisible();
  await page.getByRole('button', { name: 'End schedule' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'End schedule' }).click();
  await expect(page.getByText('Schedule ended')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Bill now' })).toHaveCount(0);
});
