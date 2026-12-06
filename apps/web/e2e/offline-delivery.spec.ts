import { expect, test, type APIRequestContext } from '@playwright/test';
import { DEMO_PASSWORD, drawSignature, signInAndWait, ZANZIBAR } from './helpers';

/**
 * Phase 4 exit criterion (offline sync): a driver records deliveries with no connection. They
 * are saved on the phone, sync when the connection returns, and a stop that dispatch recorded
 * in the meantime comes back as a conflict that is kept until the driver decides.
 *
 * The orders and the run are created through the API as the owner, so the test does not depend
 * on (or change) the demo seed's runs.
 */

const API = '/api/v1';

async function signInApi(request: APIRequestContext, email: string) {
  const res = await request.post(`${API}/auth/login`, {
    data: { workspace: ZANZIBAR, email, password: DEMO_PASSWORD },
  });
  expect(res.ok()).toBeTruthy();
  const body = (await res.json()) as { accessToken: string };
  const headers = { Authorization: `Bearer ${body.accessToken}` };
  return {
    async get<T>(path: string, params?: Record<string, string>): Promise<T> {
      const r = await request.get(`${API}${path}`, { headers, params });
      expect(r.ok(), `GET ${path}: ${r.status()}`).toBeTruthy();
      return (await r.json()) as T;
    },
    async post<T>(path: string, data?: unknown): Promise<T> {
      const r = await request.post(`${API}${path}`, { headers, data });
      expect(r.ok(), `POST ${path}: ${r.status()} ${await r.text()}`).toBeTruthy();
      return (await r.json()) as T;
    },
  };
}

type Named = { id: string; name: string };
type Order = { id: string; orderNumber: string; status: string };
type Run = { id: string; stops: { id: string; order: { id: string } }[] };

/** Today in the workspace's timezone (Zanzibar, UTC+3). */
function today() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Dar_es_Salaam' }).format(new Date());
}

test('driver records deliveries offline; they sync, and a conflict waits for the driver', async ({
  browser,
  request,
}) => {
  test.setTimeout(120_000);
  const owner = await signInApi(request, 'owner@zanzibar-linen.test');

  // Two drop-off orders made ready for delivery, on today's run for the Stone Town driver.
  const branch = (await owner.get<{ data: Named[] }>('/branches')).data.find(
    (b) => b.name === 'Stone Town',
  )!;
  const customer = (await owner.get<{ data: Named[] }>('/customers', { search: 'Paje Spice Spa' }))
    .data[0]!;
  const service = (await owner.get<{ data: Named[] }>('/services')).data.find(
    (s) => s.name === 'Wash & iron',
  )!;
  const category = (await owner.get<{ data: Named[] }>('/linen-categories')).data.find(
    (c) => c.name === 'Bath towel',
  )!;
  const driver = (
    await owner.get<{ data: Named[] }>('/runs/drivers', { branchId: branch.id })
  ).data.find((d) => d.name === 'Juma Haji')!;

  const orders: Order[] = [];
  for (const qty of [12, 8]) {
    let order = await owner.post<Order>('/orders', {
      customerId: customer.id,
      branchId: branch.id,
      initialStatus: 'RECEIVED',
      items: [{ serviceId: service.id, linenCategoryId: category.id, qtyExpected: qty }],
    });
    for (const to of [
      'COUNTED_SORTED',
      'WASHING',
      'DRYING',
      'QUALITY_CONTROL',
      'PACKING',
      'READY_FOR_DELIVERY',
    ]) {
      order = await owner.post<Order>(`/orders/${order.id}/transition`, {
        to,
        fromStatus: order.status,
      });
    }
    orders.push(order);
  }
  const [first, second] = orders as [Order, Order];
  const run = await owner.post<Run>('/runs', {
    branchId: branch.id,
    scheduledDate: today(),
    driverId: driver.id,
    stops: orders.map((o) => ({ orderId: o.id, type: 'DELIVERY' })),
  });
  const secondStop = run.stops.find((s) => s.order.id === second.id)!;

  // The driver opens the run on their phone and starts it while still online.
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await signInAndWait(page, ZANZIBAR, 'driver@zanzibar-linen.test');
  await page.goto(`/logistics/runs/${run.id}`);
  await page.getByRole('button', { name: 'Start run' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Start run' }).click();
  await expect(page.getByText('Run started')).toBeVisible();

  // The connection drops.
  await context.setOffline(true);
  const indicator = page.getByTestId('sync-indicator');
  await expect(indicator).toHaveAccessibleName('Offline');

  // Both deliveries are recorded offline, with the recipient's signature.
  for (const [n, order] of [first, second].entries()) {
    const stop = page.locator('li', { hasText: order.orderNumber });
    await stop.getByRole('button', { name: 'Record stop' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Received by').fill(`Front desk ${n + 1}`);
    await drawSignature(page);
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Saved on this phone — will sync').first()).toBeVisible();
    await expect(dialog).toBeHidden();
    await expect(stop.getByTestId('queued-notice')).toContainText(
      "Saved on this phone. It will sync when you're back online.",
    );
    await expect(stop.getByRole('button', { name: 'Record stop' })).toHaveCount(0);
  }
  await expect(indicator).toHaveAccessibleName('Offline · 2 waiting');

  // Meanwhile dispatch records the second stop from the office.
  await owner.post(`/runs/${run.id}/stops/${secondStop.id}/complete`, {
    outcome: 'FAILED',
    failureReason: 'Recorded by dispatch',
  });

  // Back online: the first delivery syncs; the second comes back as a conflict.
  await context.setOffline(false);
  const firstStop = page.locator('li', { hasText: first.orderNumber });
  await expect(firstStop.getByTestId('queued-notice')).toHaveCount(0, { timeout: 20_000 });
  await expect(firstStop.getByText('Front desk 1')).toBeVisible();
  await expect(firstStop.getByRole('img', { name: 'Signature' })).toBeVisible();
  const conflictStop = page.locator('li', { hasText: second.orderNumber });
  await expect(conflictStop.getByTestId('queued-notice')).toHaveAttribute(
    'data-status',
    'conflict',
  );
  await expect(conflictStop.getByTestId('queued-notice')).toContainText(
    'This stop has already been recorded.',
  );
  await expect(indicator).toHaveAccessibleName('1 needs attention');

  // The first order is delivered on the server.
  const delivered = await owner.get<Order>(`/orders/${first.id}`);
  expect(delivered.status).toBe('DELIVERED');

  // The conflict is kept until the driver discards it, with a confirmation.
  await indicator.click();
  await expect(page.getByRole('heading', { level: 1, name: 'Sync center' })).toBeVisible();
  const item = page.getByTestId('outbox-item');
  await expect(item).toHaveCount(1);
  await expect(item).toHaveAttribute('data-status', 'conflict');
  await expect(item).toContainText(`Delivery to Paje Spice Spa (${second.orderNumber})`);
  await item.getByRole('button', { name: 'Discard' }).click();
  const confirm = page.getByRole('alertdialog');
  await expect(confirm).toContainText('Discarding deletes it from this device for good.');
  await confirm.getByRole('button', { name: 'Discard' }).click();
  await expect(page.getByText('Change discarded')).toBeVisible();
  await expect(page.getByText('Nothing waiting')).toBeVisible();
  await expect(indicator).toHaveAccessibleName('All changes synced');

  await context.close();
});
