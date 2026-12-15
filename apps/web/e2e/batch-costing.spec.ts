import { expect, test, type Page } from '@playwright/test';
import { mainNav, signInAndWait, ZANZIBAR } from './helpers';

/**
 * Phase 3 exit criterion: batch costing and cost per kilogram, through the real UI and API.
 *
 * An order is dropped off and sorted, washed in a batch on washer W-02 with detergent recorded
 * and the machine's meters read, and the batch's cost is then checked in Reports. The demo seed
 * sets the (fictional) tariffs: electricity 357 TZS/kWh and water 1,650 TZS/m³.
 */

const CUSTOMER = 'Paje Spice Spa';
const ENERGY_KWH = '6'; // 6 kWh × 357 = 2,142 TZS
const WATER_LITRES = '400'; // 0.4 m³ × 1,650 = 660 TZS

async function pickOption(page: Page, trigger: string, option: string | RegExp) {
  await page.getByRole('combobox', { name: trigger }).click();
  await page.getByRole('option', { name: option }).first().click();
}

test('batch costing: wash a load with chemicals and meter readings, then read its cost', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await signInAndWait(page, ZANZIBAR, 'owner@zanzibar-linen.test');

  // 1. Thirty bath towels are dropped off and sorted.
  await mainNav(page).getByRole('link', { name: 'Orders', exact: true }).click();
  await page.getByRole('link', { name: 'New order' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'New order' })).toBeVisible();
  await page.getByRole('combobox', { name: 'Customer', exact: true }).click();
  await page.getByPlaceholder('Search customers…').fill('Paje');
  await page.getByRole('option', { name: new RegExp(CUSTOMER) }).click();
  await pickOption(page, 'Branch', 'Stone Town');
  await pickOption(page, 'How the linen arrives', 'Dropped off at the counter');
  await pickOption(page, 'Service', 'Wash & iron');
  await pickOption(page, 'Linen type', 'Bath towel');
  await page.getByRole('spinbutton', { name: 'Quantity' }).fill('30');
  await page.getByRole('button', { name: 'Create order' }).click();
  const heading = page.getByRole('heading', { level: 1 });
  await expect(heading).toContainText('Received');
  const orderNumber = (await heading.locator('.tabular').first().textContent())!.trim();
  await page.getByRole('button', { name: 'Counted & sorted', exact: true }).click();
  await expect(heading).toContainText('Counted & sorted');

  // 2. The supervisor plans a wash batch on W-02 with that order.
  await mainNav(page).getByRole('link', { name: 'Production', exact: true }).click();
  await page.getByRole('button', { name: 'New batch' }).click();
  const dialog = page.getByRole('dialog', { name: 'Plan a batch' });
  const branch = dialog.getByRole('combobox', { name: 'Branch' });
  if (await branch.isVisible()) await pickOption(page, 'Branch', 'Stone Town');
  await pickOption(page, 'Machine', /W-02/);
  await dialog.getByLabel(new RegExp(orderNumber)).check();
  await dialog.getByLabel('Weight (kg)', { exact: true }).fill('21');
  await dialog.getByRole('button', { name: 'Plan batch' }).click();

  // 3. On the batch page: start, record detergent, complete with the washer's meter readings.
  await expect(page.getByRole('heading', { level: 1 })).toContainText(/BAT-\d{4}-\d{6}/);
  const batchNumber = (await page.getByRole('heading', { level: 1 }).textContent())!.match(
    /BAT-\d{4}-\d{6}/,
  )![0];
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  const start = page.getByRole('dialog', { name: `Start batch ${batchNumber}` });
  await start.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(start).toBeHidden();

  await page.getByRole('button', { name: 'Record chemicals' }).click();
  const chem = page.getByRole('dialog', { name: `Chemicals for ${batchNumber}` });
  await chem.getByRole('combobox', { name: 'Item' }).click();
  await page.getByRole('option', { name: /Laundry detergent powder/ }).click();
  await chem.getByLabel('Quantity').fill('0.6');
  await chem.getByRole('button', { name: 'Record chemicals' }).click();
  await expect(chem).toBeHidden();
  await expect(page.getByText('Laundry detergent powder')).toBeVisible();

  await page.getByRole('button', { name: 'Complete', exact: true }).click();
  const done = page.getByRole('dialog', { name: `Complete batch ${batchNumber}` });
  await done.getByLabel('Electricity (kWh)').fill(ENERGY_KWH);
  await done.getByLabel('Water (litres)').fill(WATER_LITRES);
  await done.getByRole('button', { name: 'Complete', exact: true }).click();
  await expect(done).toBeHidden();

  // 4. Reports → Batch costs: the meter readings are costed at the tariffs (calculated), the
  //    detergent at its stock cost (measured).
  await page.getByRole('link', { name: 'View batch costs' }).click();
  await expect(page.getByRole('tab', { name: 'Batch costs', selected: true })).toBeVisible();
  await page.getByRole('row', { name: new RegExp(batchNumber) }).click();
  const cost = page.getByRole('dialog', { name: `Batch ${batchNumber}` });
  const row = (name: string) => cost.getByRole('row', { name: new RegExp(`^${name}`) });
  await expect(row('Electricity')).toContainText('Calculated');
  await expect(row('Electricity')).toContainText('6 kWh');
  await expect(row('Electricity')).toContainText('2,142');
  await expect(row('Water')).toContainText('Calculated');
  await expect(row('Water')).toContainText('660');
  await expect(row('Chemicals')).toContainText('Measured');
  await expect(cost.getByText('Laundry detergent powder')).toBeVisible();
  await expect(cost.getByText(orderNumber)).toBeVisible();
  await expect(cost.getByText(/per kg/)).toBeVisible();
  await page.keyboard.press('Escape');

  // 5. Cost per kg: every component states its basis, and estimates are never called measured.
  await page.getByRole('tab', { name: 'Cost per kg' }).click();
  await expect(page.getByText('Kilograms washed', { exact: true })).toBeVisible();
  const breakdown = page.getByRole('table').filter({ hasText: 'Basis' });
  for (const name of ['Chemicals', 'Electricity', 'Water', 'Labour', 'Maintenance', 'Overheads']) {
    await expect(breakdown.getByRole('row', { name: new RegExp(`^${name}`) })).toContainText(
      /Measured|Calculated|Estimated|Allocated|Not recorded/,
    );
  }
  await expect(breakdown.getByRole('row', { name: /^Chemicals/ })).toContainText('Measured');
});
