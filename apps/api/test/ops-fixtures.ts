/** Fixtures for Phase 2 tests: catalog, price list, customer and order helpers driven through the API. */
import type { OrderStatus } from '@linenflow/shared';
import type request from 'supertest';
import { api, type Session } from './helpers.js';

/** Asserts a status and returns the body, printing the response when it differs. */
export function expectStatus<T = any>(res: request.Response, status: number): T {
  if (res.status !== status) {
    throw new Error(`expected ${status}, got ${res.status}: ${JSON.stringify(res.body)}`);
  }
  return res.body as T;
}

export interface OpsFixture {
  serviceId: string;
  sheetId: string;
  towelId: string;
  priceListId: string;
  customerId: string;
  locationId: string;
}

export async function seedOps(s: Session, code = 'HTL1'): Promise<OpsFixture> {
  const service = expectStatus(
    await s.auth(api().post('/api/v1/services')).send({ code: 'WI', name: 'Wash & iron' }),
    201,
  );
  const sheet = expectStatus(
    await s
      .auth(api().post('/api/v1/linen-categories'))
      .send({ code: 'SHEET', name: 'Bed sheet', standardWeightKg: '0.600' }),
    201,
  );
  const towel = expectStatus(
    await s
      .auth(api().post('/api/v1/linen-categories'))
      .send({ code: 'TOWEL', name: 'Bath towel' }),
    201,
  );
  const list = expectStatus(
    await s
      .auth(api().post('/api/v1/price-lists'))
      .send({ name: 'Standard', currency: 'TZS', isDefault: true }),
    201,
  );
  expectStatus(
    await s.auth(api().put(`/api/v1/price-lists/${list.id}/items`)).send({
      items: [
        {
          serviceId: service.id,
          linenCategoryId: sheet.id,
          unit: 'PIECE',
          unitPrice: '1500',
          expressSurchargePct: '50',
        },
        {
          serviceId: service.id,
          linenCategoryId: towel.id,
          unit: 'PIECE',
          unitPrice: '1000',
          expressSurchargePct: '50',
        },
      ],
    }),
    200,
  );
  const customer = expectStatus(
    await s
      .auth(api().post('/api/v1/customers'))
      .send({ code, name: `Hotel ${code}`, type: 'HOTEL', paymentTermsDays: 30 }),
    201,
  );
  const location = expectStatus(
    await s
      .auth(api().post(`/api/v1/customers/${customer.id}/locations`))
      .send({ name: 'Main building', address: 'Shangani Street, Stone Town' }),
    201,
  );
  return {
    serviceId: service.id,
    sheetId: sheet.id,
    towelId: towel.id,
    priceListId: list.id,
    customerId: customer.id,
    locationId: location.id,
  };
}

export async function createOrder(
  s: Session,
  f: OpsFixture,
  branchId: string,
  opts: {
    sheets?: number;
    towels?: number;
    initialStatus?: 'SCHEDULED_COLLECTION' | 'RECEIVED';
    isExpress?: boolean;
  } = {},
) {
  return expectStatus(
    await s.auth(api().post('/api/v1/orders')).send({
      customerId: f.customerId,
      branchId,
      locationId: f.locationId,
      initialStatus: opts.initialStatus ?? 'SCHEDULED_COLLECTION',
      isExpress: opts.isExpress ?? false,
      items: [
        { serviceId: f.serviceId, linenCategoryId: f.sheetId, qtyExpected: opts.sheets ?? 100 },
        { serviceId: f.serviceId, linenCategoryId: f.towelId, qtyExpected: opts.towels ?? 50 },
      ],
    }),
    201,
  );
}

/** Moves an order through statuses that need no counts. Returns the final order. */
export async function advance(s: Session, orderId: string, statuses: OrderStatus[]) {
  let order = expectStatus(await s.auth(api().get(`/api/v1/orders/${orderId}`)), 200);
  for (const to of statuses) {
    order = expectStatus(
      await s
        .auth(api().post(`/api/v1/orders/${orderId}/transition`))
        .send({ to, version: order.version }),
      200,
    );
  }
  return order;
}

export function countsFor(order: { items: { id: string }[] }, quantities: number[]) {
  return order.items.map((i, idx) => ({ itemId: i.id, quantity: quantities[idx]! }));
}

/** From RECEIVED (or COUNTED_SORTED) to READY_FOR_DELIVERY. */
export const TO_READY: OrderStatus[] = [
  'COUNTED_SORTED',
  'WASHING',
  'DRYING',
  'IRONING',
  'QUALITY_CONTROL',
  'PACKING',
  'READY_FOR_DELIVERY',
];
