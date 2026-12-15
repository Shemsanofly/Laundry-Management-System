import { expect, test, type Page } from '@playwright/test';
import { drawSignature, mainNav, signInAndWait, ZANZIBAR } from './helpers';

/**
 * Phase 2 exit criterion: the whole order-to-cash flow through the real UI and API.
 * An order is dropped off, processed, delivered on a run recorded by the driver, invoiced and
 * issued, partly credited with a credit note, paid in full, and shown on the customer's statement. Uses "Paje Spice Spa" from the demo operations seed.
 */

const CUSTOMER = 'Paje Spice Spa';

async function pickOption(page: Page, trigger: string, option: string) {
  await page.getByRole('combobox', { name: trigger }).click();
  await page.getByRole('option', { name: option, exact: true }).click();
}

async function advance(page: Page, to: string) {
  await page.getByRole('button', { name: to, exact: true }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText(to);
}

test('order to cash: drop-off, processing, delivery run, invoice, credit note and payment', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  await signInAndWait(page, ZANZIBAR, 'owner@zanzibar-linen.test');

  // 1. A customer drops off 40 bath towels at the Stone Town counter.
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
  await page.getByRole('spinbutton', { name: 'Quantity' }).fill('40');
  await page.getByRole('button', { name: 'Create order' }).click();

  const heading = page.getByRole('heading', { level: 1 });
  await expect(heading).toContainText('Received');
  const orderNumber = (await heading.locator('.tabular').first().textContent())!.trim();
  expect(orderNumber).toMatch(/^ORD-\d{4}-\d{6}$/);
  const orderUrl = page.url();

  // 2. Through the laundry workflow.
  for (const step of [
    'Counted & sorted',
    'Washing',
    'Drying',
    'Quality control',
    'Packing',
    'Ready for delivery',
  ]) {
    await advance(page, step);
  }

  // 3. The owner plans a delivery run for the Stone Town driver.
  await mainNav(page).getByRole('link', { name: 'Collections & deliveries', exact: true }).click();
  await page.getByRole('button', { name: 'Plan run' }).click();
  const plan = page.getByRole('dialog');
  await plan.getByRole('combobox', { name: 'Branch' }).click();
  await page.getByRole('option', { name: 'Stone Town', exact: true }).click();
  await plan.getByRole('combobox', { name: 'Driver' }).click();
  await page.getByRole('option', { name: 'Juma Haji' }).click();
  await plan
    .getByRole('group', { name: /To deliver/ })
    .locator('label', { hasText: orderNumber })
    .click();
  await plan.getByRole('button', { name: 'Plan run' }).click();
  await expect(page.getByText(/Run .+ planned/)).toBeVisible();
  await expect(page).toHaveURL(/\/logistics\/runs\//);
  const runUrl = page.url();

  // 4. The driver starts the run and records the delivery on their phone.
  const driverContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const driver = await driverContext.newPage();
  await signInAndWait(driver, ZANZIBAR, 'driver@zanzibar-linen.test');
  await driver.goto(runUrl);
  await driver.getByRole('button', { name: 'Start run' }).click();
  await driver.getByRole('alertdialog').getByRole('button', { name: 'Start run' }).click();
  await expect(driver.getByText('Run started')).toBeVisible();
  const stop = driver.locator('li', { hasText: orderNumber });
  await stop.getByRole('button', { name: 'Record stop' }).click();
  const record = driver.getByRole('dialog');
  await expect(record.getByRole('spinbutton')).toHaveValue('40');
  await record.getByLabel('Received by').fill('Front desk');
  // Phase 4: a completed delivery needs the recipient's signature.
  await drawSignature(driver);
  await record.getByRole('button', { name: 'Save' }).click();
  await expect(driver.getByText('All stops are done. The run is complete.')).toBeVisible();
  await driverContext.close();

  await page.goto(orderUrl);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Delivered');

  // 5. Accounts bill the delivered order and issue the invoice.
  await mainNav(page).getByRole('link', { name: 'Invoices', exact: true }).click();
  await page.getByRole('button', { name: 'Create invoice' }).click();
  const create = page.getByRole('dialog');
  await create.getByRole('combobox', { name: 'Customer' }).click();
  await page.getByPlaceholder('Search customers…').fill('Paje');
  await page.getByRole('option', { name: new RegExp(CUSTOMER) }).click();
  await create.getByRole('checkbox', { name: orderNumber }).check();
  await create.getByRole('button', { name: 'Create draft' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Draft invoice' })).toBeVisible();

  await page.getByRole('button', { name: 'Issue invoice' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Issue invoice' }).click();
  await expect(page.getByText(/Invoice INV-\d{4}-\d{6} issued/)).toBeVisible();
  const invoiceHeading = page.getByRole('heading', { level: 1 });
  await expect(invoiceHeading).toContainText(/Invoice INV-\d{4}-\d{6}/);
  await expect(invoiceHeading).toContainText('Issued');

  // Issuing completes the order.
  const invoiceUrl = page.url();
  await page.goto(orderUrl);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Completed');
  await page.goto(invoiceUrl);

  // 6. Two towels came back torn: a credit note takes them off the bill. The issued invoice
  // itself is not changed.
  await page.getByRole('button', { name: 'Issue credit note' }).click();
  const credit = page.getByRole('dialog', { name: /Credit note for invoice INV-/ });
  await credit.getByLabel('Reason').fill('Two bath towels returned torn');
  await credit.getByRole('combobox', { name: 'Copy a line from the invoice…' }).click();
  await page.getByRole('option').first().click();
  await credit.getByRole('textbox', { name: 'Line 1 quantity' }).fill('2');
  await credit.getByRole('button', { name: 'Issue credit note' }).click();
  await expect(page.getByText(/Credit note CN-\d{4}-\d{6} issued/)).toBeVisible();
  await expect(credit).toBeHidden();
  await expect(page.getByRole('link', { name: /^CN-\d{4}-\d{6}$/ })).toBeVisible();

  // 7. The customer pays the balance by bank transfer; the invoice is settled.
  await page.getByRole('button', { name: 'Record payment' }).click();
  const pay = page.getByRole('dialog');
  // Opened from the invoice, the form suggests paying the whole balance: 40 towels × TZS 1,500,
  // less the 2 towels credited.
  await expect(pay.getByRole('textbox', { name: 'Amount (TZS)' })).toHaveValue('57000');
  await pay.getByLabel('Reference').fill(`E2E-${orderNumber}`);
  await pay.getByRole('button', { name: 'Record payment' }).click();
  await expect(page.getByText(/Payment RCT-\d{4}-\d{6} recorded/)).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Paid');
  await expect(page.getByText('No payments applied yet.')).toHaveCount(0);
  const invoiceNumber = /INV-\d{4}-\d{6}/.exec(
    (await page.getByRole('heading', { level: 1 }).textContent()) ?? '',
  )![0];
  const creditNoteNumber = (await page.getByRole('link', { name: /^CN-/ }).textContent())!.trim();

  // 8. The customer's account statement lists the invoice, the credit note and the payment, each
  // linking back to its document, and the PDF downloads.
  await mainNav(page).getByRole('link', { name: 'Customers', exact: true }).click();
  await page.getByRole('row', { name: new RegExp(CUSTOMER) }).click();
  await page.getByRole('tab', { name: 'Statement' }).click();
  await expect(page.getByRole('heading', { name: 'Account activity' })).toBeVisible();
  for (const number of [invoiceNumber, creditNoteNumber]) {
    await expect(page.getByRole('link', { name: number, exact: true }).first()).toBeVisible();
  }
  await expect(
    page.getByRole('row', { name: /Payment.*RCT-\d{4}-\d{6}.*Bank transfer/ }).first(),
  ).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download PDF' }).click();
  expect((await download).suggestedFilename()).toMatch(/^statement-.+-TZS-\d{4}-\d{2}-\d{2}\.pdf$/);
  await page.getByRole('link', { name: creditNoteNumber, exact: true }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText(creditNoteNumber);
});
