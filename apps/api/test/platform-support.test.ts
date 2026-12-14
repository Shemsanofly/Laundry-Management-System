/**
 * Support requests: the workspace side (who sees what, isolation between workspaces, internal
 * notes never leak, works while read-only) and the operator side (reply, note, assign, status,
 * notifications, audit).
 */
import { describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { api, createTenant, createUser, login, loginAs } from './helpers.js';
import { createOperator, operatorSession, PLATFORM } from './platform-helpers.js';

const ticket = (subject = 'Printer labels are blank') => ({
  subject,
  category: 'PROBLEM',
  priority: 'HIGH',
  message: 'Since this morning the bag labels print without text.',
});

describe('workspace support requests', () => {
  it('lets any staff user open requests and see only their own; settings editors see all', async () => {
    const a = await createTenant('sup-a', 'basic');
    const owner = await login(a.slug, a.email);
    const staffUser = await createUser(a.tenant.id, 'receptionist');
    const colleague = await createUser(a.tenant.id, 'driver');
    const staff = await loginAs(a.slug, staffUser);
    const other = await loginAs(a.slug, colleague);

    // No plan feature is needed ('basic' has none).
    const created = await staff.auth(api().post('/api/v1/support').send(ticket()));
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      ticketNumber: expect.stringMatching(/^SUP-\d{4}-\d{6}$/),
      status: 'OPEN',
      priority: 'HIGH',
      createdBy: { id: staffUser.id },
      messages: [expect.objectContaining({ fromSupport: false, isInternal: false })],
    });
    const second = await owner.auth(
      api()
        .post('/api/v1/support')
        .send({ ...ticket('Billing question'), category: 'BILLING' }),
    );
    expect(second.body.ticketNumber).not.toBe(created.body.ticketNumber);

    const mine = await staff.auth(api().get('/api/v1/support'));
    expect(mine.body.data.map((t: { id: string }) => t.id)).toEqual([created.body.id]);
    const theirs = await other.auth(api().get(`/api/v1/support/${created.body.id}`));
    expect(theirs.status).toBe(404);
    const theirReply = await other.auth(
      api().post(`/api/v1/support/${created.body.id}/messages`).send({ body: 'Me too' }),
    );
    expect(theirReply.status).toBe(404);
    const all = await owner.auth(api().get('/api/v1/support'));
    expect(all.body.data).toHaveLength(2);
    const ownerReply = await owner.auth(
      api().post(`/api/v1/support/${created.body.id}/messages`).send({ body: 'Adding details' }),
    );
    expect(ownerReply.status).toBe(201);
    expect(ownerReply.body.messages).toHaveLength(2);

    const invalid = await staff.auth(
      api()
        .post('/api/v1/support')
        .send({ ...ticket(), category: 'GOSSIP' }),
    );
    expect(invalid.status).toBe(422);
  });

  it('keeps workspaces apart and never shows internal notes', async () => {
    const a = await createTenant('sup-iso-a');
    const b = await createTenant('sup-iso-b');
    const ownerA = await login(a.slug, a.email);
    const ownerB = await login(b.slug, b.email);
    const { session } = await operatorSession('SUPPORT');
    const t = await ownerA.auth(api().post('/api/v1/support').send(ticket()));

    expect((await ownerB.auth(api().get(`/api/v1/support/${t.body.id}`))).status).toBe(404);
    expect(
      (
        await ownerB.auth(
          api().post(`/api/v1/support/${t.body.id}/messages`).send({ body: 'Hijack' }),
        )
      ).status,
    ).toBe(404);
    expect((await ownerB.auth(api().get('/api/v1/support'))).body.data).toEqual([]);

    const note = await session.auth(
      api()
        .post(`${PLATFORM}/support/${t.body.id}/messages`)
        .send({ body: 'Internal: known bug in label firmware', internal: true }),
    );
    expect(note.status).toBe(201);
    expect(note.body.messages.at(-1)).toMatchObject({ isInternal: true, fromSupport: true });
    const reply = await session.auth(
      api()
        .post(`${PLATFORM}/support/${t.body.id}/messages`)
        .send({ body: 'Please update the printer driver.' }),
    );
    expect(reply.body.messages).toHaveLength(3);

    const seen = await ownerA.auth(api().get(`/api/v1/support/${t.body.id}`));
    expect(seen.body.messages).toHaveLength(2);
    expect(JSON.stringify(seen.body)).not.toContain('Internal: known bug');
    const fromSupport = seen.body.messages[1];
    expect(fromSupport).toMatchObject({ fromSupport: true, isInternal: false, author: null });

    // The creator is notified of the reply (not of the internal note).
    const notes = await prisma.notification.findMany({
      where: { tenantId: a.tenant.id, type: { startsWith: 'support.' } },
    });
    expect(notes.map((n) => n.type)).toEqual(['support.reply']);
    expect(notes[0]!.link).toBe(`/support/${t.body.id}`);
  });

  it('works while the workspace is read-only, and rejects operator tokens', async () => {
    const t = await createTenant('sup-ro');
    await prisma.subscription.updateMany({
      where: { tenantId: t.tenant.id },
      data: { status: 'EXPIRED', trialEndsAt: new Date(Date.now() - 1000) },
    });
    const owner = await login(t.slug, t.email);
    const blocked = await owner.auth(
      api().post('/api/v1/branches').send({ code: 'NEW', name: 'New branch' }),
    );
    expect(blocked.status).toBe(402);
    const res = await owner.auth(
      api()
        .post('/api/v1/support')
        .send({ ...ticket('Renew my plan'), category: 'BILLING' }),
    );
    expect(res.status).toBe(201);

    const { session } = await operatorSession('SUPER_ADMIN');
    const asOperator = await session.auth(api().get('/api/v1/support'));
    expect(asOperator.status).toBe(401);
  });
});

describe('operator support console', () => {
  it('lists across workspaces, assigns, changes status and audits', async () => {
    const a = await createTenant('sup-op');
    const creator = await login(a.slug, a.email);
    const { operator, session } = await operatorSession('SUPPORT');
    const t = await creator.auth(api().post('/api/v1/support').send(ticket()));

    const list = await session.auth(
      api().get(`${PLATFORM}/support`).query({ tenantId: a.tenant.id, status: 'open' }),
    );
    expect(list.status).toBe(200);
    expect(list.body.data).toEqual([
      expect.objectContaining({
        id: t.body.id,
        tenant: expect.objectContaining({ id: a.tenant.id }),
        createdByEmail: a.email,
        assignedTo: null,
      }),
    ]);
    const byPriority = await session.auth(
      api().get(`${PLATFORM}/support`).query({ tenantId: a.tenant.id, priority: 'LOW' }),
    );
    expect(byPriority.body.data).toEqual([]);

    const assignees = await session.auth(api().get(`${PLATFORM}/support/assignees`));
    expect(assignees.body.data.some((o: { id: string }) => o.id === operator.id)).toBe(true);
    const billing = await createOperator('BILLING');
    const badAssignee = await session.auth(
      api()
        .patch(`${PLATFORM}/support/${t.body.id}`)
        .send({ assignedToId: billing.id, version: t.body.version }),
    );
    expect(badAssignee.status).toBe(422);

    const assigned = await session.auth(
      api()
        .patch(`${PLATFORM}/support/${t.body.id}`)
        .send({ assignedToId: operator.id, status: 'IN_PROGRESS', version: t.body.version }),
    );
    expect(assigned.status).toBe(200);
    expect(assigned.body).toMatchObject({
      assignedTo: { id: operator.id },
      status: 'IN_PROGRESS',
      resolvedAt: null,
    });
    const stale = await session.auth(
      api()
        .patch(`${PLATFORM}/support/${t.body.id}`)
        .send({ status: 'RESOLVED', version: t.body.version }),
    );
    expect(stale.status).toBe(409);
    const resolved = await session.auth(
      api()
        .patch(`${PLATFORM}/support/${t.body.id}`)
        .send({ status: 'RESOLVED', version: assigned.body.version }),
    );
    expect(resolved.body.resolvedAt).not.toBeNull();

    // The workspace reopens it by replying; once closed it cannot be replied to.
    const reopened = await creator.auth(
      api().post(`/api/v1/support/${t.body.id}/messages`).send({ body: 'Still broken' }),
    );
    expect(reopened.body.status).toBe('OPEN');
    const closed = await session.auth(
      api()
        .patch(`${PLATFORM}/support/${t.body.id}`)
        .send({ status: 'CLOSED', version: reopened.body.version }),
    );
    expect(closed.body.status).toBe('CLOSED');
    const late = await creator.auth(
      api().post(`/api/v1/support/${t.body.id}/messages`).send({ body: 'Hello?' }),
    );
    expect(late.status).toBe(409);

    const statusNotes = await prisma.notification.count({
      where: { tenantId: a.tenant.id, type: 'support.status_changed' },
    });
    expect(statusNotes).toBe(3);
    const audit = await prisma.auditLog.findMany({
      where: { tenantId: a.tenant.id, actorPlatformUserId: operator.id },
      select: { action: true },
    });
    expect(audit.map((x) => x.action)).toEqual([
      'platform.support.updated',
      'platform.support.updated',
      'platform.support.updated',
    ]);
    expect((await session.auth(api().get(`${PLATFORM}/support/nope`))).status).toBe(404);
  });
});
