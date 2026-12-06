/**
 * DEVELOPMENT / DEMO SEED — Phase 4 customer-portal data for the "zanzibar-linen" demo workspace:
 * a portal account for Shangani Heritage Hotel (SHH), one pending and one scheduled collection
 * request, a complaint answered by staff (with an internal note the customer never sees) and a
 * delivery the customer has confirmed.
 *
 * All names and figures are fictional demo values. Records are created through the service
 * functions the API uses, so numbering, notifications and the audit trail are consistent. Only
 * called from prisma/seed.ts, never with NODE_ENV=production.
 */
import {
  collectionRequestCreateSchema,
  collectionRequestScheduleSchema,
  complaintMessageSchema,
  deliveryConfirmSchema,
  portalComplaintCreateSchema,
} from '@linenflow/shared';
import type { PrismaClient } from '@prisma/client';
import { addDays, localDate } from '../src/lib/dates.js';
import { hashPassword } from '../src/lib/password.js';
import * as requests from '../src/modules/collection-requests/requests.service.js';
import * as complaints from '../src/modules/complaints/complaints.service.js';
import * as portal from '../src/modules/portal/portal.service.js';
import { contextFor, meta } from './seed-operations.js';

const TZ = 'Africa/Dar_es_Salaam';
export const PORTAL_DEMO_EMAIL = 'portal@shangani-heritage.test';

export async function seedPortal(prisma: PrismaClient, tenantId: string, password: string) {
  const existing = await prisma.user.count({
    where: { tenantId, role: { audience: 'CUSTOMER' } },
  });
  if (existing > 0) {
    console.log('  demo portal data already present — skipping');
    return;
  }
  const customer = await prisma.customer.findFirst({ where: { tenantId, code: 'SHH' } });
  const role = await prisma.role.findFirst({ where: { tenantId, key: 'customer' } });
  if (!customer || !role) {
    console.log('  demo customer SHH or the customer role is missing — portal seed skipped');
    return;
  }
  await prisma.user.create({
    data: {
      tenantId,
      roleId: role.id,
      customerId: customer.id,
      email: PORTAL_DEMO_EMAIL,
      name: 'Mariam Juma',
      jobTitle: 'Executive Housekeeper',
      locale: 'en',
      passwordHash: await hashPassword(password),
    },
  });

  const owner = await contextFor(prisma, tenantId, 'owner@zanzibar-linen.test');
  const customerAuth = await contextFor(prisma, tenantId, PORTAL_DEMO_EMAIL);
  const branch = await prisma.branch.findUniqueOrThrow({
    where: { tenantId_code: { tenantId, code: 'STN' } },
  });
  const [service, sheets, towels, pillows] = await Promise.all([
    prisma.service.findFirstOrThrow({ where: { tenantId, code: 'WI' } }),
    prisma.linenCategory.findFirstOrThrow({ where: { tenantId, code: 'SHEET-K' } }),
    prisma.linenCategory.findFirstOrThrow({ where: { tenantId, code: 'TOWEL-B' } }),
    prisma.linenCategory.findFirstOrThrow({ where: { tenantId, code: 'PILLOW' } }),
  ]);
  const today = localDate(new Date(), TZ);
  const inDays = (n: number) => localDate(addDays(new Date(`${today}T09:00:00+03:00`), n), TZ);

  // A pending request the operations team still has to schedule.
  await requests.portalCreateRequest(
    customerAuth,
    collectionRequestCreateSchema.parse({
      requestedDate: inDays(2),
      timeWindow: 'MORNING',
      notes: 'Wedding party this weekend: extra towels expected.',
      lines: [
        { linenCategoryId: towels.id, quantity: 180 },
        { linenCategoryId: sheets.id, quantity: 60 },
      ],
    }),
    meta,
    TZ,
  );

  // A request already scheduled into a collection order.
  const scheduled = await requests.portalCreateRequest(
    customerAuth,
    collectionRequestCreateSchema.parse({
      requestedDate: inDays(1),
      timeWindow: 'AFTERNOON',
      isExpress: true,
      lines: [
        { linenCategoryId: sheets.id, quantity: 80 },
        { linenCategoryId: pillows.id, quantity: 160 },
      ],
    }),
    meta,
    TZ,
  );
  await requests.scheduleRequest(
    owner,
    scheduled.id,
    collectionRequestScheduleSchema.parse({
      version: scheduled.version,
      branchId: branch.id,
      isExpress: true,
      collectionDate: new Date(`${inDays(1)}T14:00:00+03:00`).toISOString(),
      items: [
        { serviceId: service.id, linenCategoryId: sheets.id, qtyExpected: 80 },
        { serviceId: service.id, linenCategoryId: pillows.id, qtyExpected: 160 },
      ],
    }),
    meta,
  );

  // A complaint with a staff reply and an internal note.
  const complaint = await complaints.portalCreateComplaint(
    customerAuth,
    portalComplaintCreateSchema.parse({
      category: 'QUALITY',
      subject: 'Grey marks on king-size sheets',
      description:
        'Around ten king-size sheets from the last delivery have grey marks along the hem.',
    }),
    meta,
  );
  await complaints.addStaffMessage(
    owner,
    complaint.id,
    complaintMessageSchema.parse({
      body: 'Check the ironer belt on line 2; the marks match its pattern.',
      isInternal: true,
    }),
    meta,
  );
  await complaints.addStaffMessage(
    owner,
    complaint.id,
    complaintMessageSchema.parse({
      body: 'Thank you, Mariam. We will collect the affected sheets tomorrow and rewash them free of charge.',
    }),
    meta,
  );

  // The most recent delivered order, confirmed by the customer.
  const delivered = await prisma.laundryOrder.findFirst({
    where: {
      tenantId,
      customerId: customer.id,
      status: { in: ['DELIVERED', 'PARTIALLY_DELIVERED', 'COMPLETED'] },
      customerConfirmation: null,
    },
    orderBy: { deliveredAt: 'desc' },
  });
  if (delivered) {
    await portal.confirmDelivery(
      customerAuth,
      delivered.id,
      deliveryConfirmSchema.parse({ confirmation: 'CONFIRMED', note: 'All bags received.' }),
      meta,
    );
  }
  console.log('  demo portal data created (portal account, requests, complaint, confirmation)');
}
