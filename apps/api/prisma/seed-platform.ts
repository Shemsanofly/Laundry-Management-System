/**
 * DEVELOPMENT / DEMO SEED — platform console demo data: the subscription payments of the main demo
 * workspace (recorded by the demo platform admin, labelled DEMO-…) and one support request with a
 * reply from LinenFlow support. Never runs with NODE_ENV=production (see seed.ts). Idempotent:
 * nothing is added when the workspace already has payments or support requests.
 */
import type { PrismaClient } from '@prisma/client';
import { nextDocumentNumber } from '../src/lib/numbering.js';

const DAY = 86_400_000;

export async function seedPlatformDemo(prisma: PrismaClient, tenantId: string) {
  const admin = await prisma.platformUser.findUnique({
    where: { email: 'platform@linenflow.test' },
  });
  if (!admin) return;

  const sub = await prisma.subscription.findFirst({
    where: { tenantId },
    orderBy: { createdAt: 'desc' },
    include: { plan: true },
  });
  const hasPayments = await prisma.subscriptionPayment.count({ where: { tenantId } });
  if (sub?.currentPeriodStart && sub.currentPeriodEnd && !hasPayments) {
    // Three monthly payments: the two previous periods and the current one.
    const start = sub.currentPeriodStart.getTime();
    const periods = [
      [start - 60 * DAY, start - 30 * DAY],
      [start - 30 * DAY, start],
      [start, sub.currentPeriodEnd.getTime()],
    ];
    let n = 1;
    for (const [from, to] of periods) {
      await prisma.subscriptionPayment.create({
        data: {
          tenantId,
          subscriptionId: sub.id,
          planId: sub.planId,
          amount: sub.plan.monthlyPrice,
          currency: sub.plan.currency,
          method: 'BANK_TRANSFER',
          reference: `DEMO-${String(n++).padStart(4, '0')}`,
          paidAt: new Date(from!),
          periodStart: new Date(from!),
          periodEnd: new Date(to!),
          notes: 'Demo payment (development seed)',
          recordedById: admin.id,
        },
      });
    }
    console.log('  demo subscription payments recorded');
  }

  if (!(await prisma.supportTicket.count({ where: { tenantId } }))) {
    const owner = await prisma.user.findFirst({
      where: { tenantId, role: { key: 'owner' } },
      orderBy: { createdAt: 'asc' },
    });
    if (!owner) return;
    await prisma.$transaction(async (tx) => {
      const ticketNumber = await nextDocumentNumber(tx, tenantId, 'support_ticket', 'SUP');
      const t = await tx.supportTicket.create({
        data: {
          tenantId,
          ticketNumber,
          subject: 'How do we add a third branch?',
          category: 'QUESTION',
          priority: 'NORMAL',
          status: 'WAITING_ON_CUSTOMER',
          createdById: owner.id,
          assignedToId: admin.id,
        },
      });
      await tx.supportMessage.create({
        data: {
          tenantId,
          ticketId: t.id,
          authorUserId: owner.id,
          body: 'We are opening in Paje next month. How do we add the branch and its staff?',
        },
      });
      await tx.supportMessage.create({
        data: {
          tenantId,
          ticketId: t.id,
          authorPlatformUserId: admin.id,
          body: 'Your plan allows five branches. Go to Branches → New branch, then invite the staff from Users.',
        },
      });
    });
    console.log('  demo support request created');
  }
}
