/** Phase 3 people: departments, employees, shift scheduling, attendance and their access rules. */
import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { api, createTenant, createUser, login, type Session } from './helpers.js';
import { expectStatus } from './ops-fixtures.js';

let A: Awaited<ReturnType<typeof createTenant>>;
let B: Awaited<ReturnType<typeof createTenant>>;
let owner: Session;
let ownerB: Session;
let supervisor: Session;
let supervisorUserId: string;
let operator: Session;
let driver: Session;
let manager2: Session;
let branch2: string;
let branch3: string;
const year = new Date().getUTCFullYear();
const HOUR = 3_600_000;

const iso = (ms: number) => new Date(ms).toISOString();

async function employee(s: Session, body: Record<string, unknown>) {
  return expectStatus(
    await s.auth(api().post('/api/v1/employees')).send({ branchId: A.branch.id, ...body }),
    201,
  );
}

beforeAll(async () => {
  A = await createTenant('ppl');
  B = await createTenant('pplb');
  owner = await login(A.slug, A.email);
  ownerB = await login(B.slug, B.email);
  const sup = await createUser(A.tenant.id, 'production_supervisor');
  supervisorUserId = sup.id;
  supervisor = await login(A.slug, sup.email);
  operator = await login(A.slug, (await createUser(A.tenant.id, 'laundry_operator')).email);
  driver = await login(A.slug, (await createUser(A.tenant.id, 'driver')).email);
  branch2 = (
    await prisma.branch.create({ data: { tenantId: A.tenant.id, code: 'BR2', name: 'Second' } })
  ).id;
  branch3 = (
    await prisma.branch.create({ data: { tenantId: A.tenant.id, code: 'BR3', name: 'Third' } })
  ).id;
  const mgr = await createUser(A.tenant.id, 'branch_manager', { branchIds: [branch2] });
  manager2 = await login(A.slug, mgr.email);
});

describe('departments', () => {
  it('creates, lists with counts and only deletes empty departments', async () => {
    const d = expectStatus(
      await owner
        .auth(api().post('/api/v1/departments'))
        .send({ code: 'wash', name: 'Washroom', description: 'Washers and dryers' }),
      201,
    );
    expect(d).toMatchObject({ code: 'WASH', employeeCount: 0, isActive: true });
    const dup = await owner
      .auth(api().post('/api/v1/departments'))
      .send({ code: 'WASH', name: 'Again' });
    expect(dup.status).toBe(409);

    await employee(owner, { name: 'Amina Hassan', departmentId: d.id });
    const list = expectStatus(await owner.auth(api().get('/api/v1/departments')), 200);
    expect(list.data.find((x: any) => x.id === d.id).employeeCount).toBe(1);
    const busy = await owner.auth(api().delete(`/api/v1/departments/${d.id}`));
    expect(busy.status).toBe(409);
    expect(busy.body.error.code).toBe('DEPARTMENT_IN_USE');

    const empty = expectStatus(
      await owner.auth(api().post('/api/v1/departments')).send({ code: 'IRON', name: 'Ironing' }),
      201,
    );
    expectStatus(
      await owner.auth(api().patch(`/api/v1/departments/${empty.id}`)).send({ isActive: false }),
      200,
    );
    const active = expectStatus(await owner.auth(api().get('/api/v1/departments')), 200);
    expect(active.data.map((x: any) => x.id)).not.toContain(empty.id);
    expectStatus(await owner.auth(api().delete(`/api/v1/departments/${empty.id}`)), 204);
  });
});

describe('employees', () => {
  it('numbers employees automatically and rejects duplicate numbers', async () => {
    const before = await prisma.employee.count({ where: { tenantId: A.tenant.id } });
    const e = await employee(owner, { name: 'Baraka Juma' });
    expect(e.employeeNumber).toMatch(new RegExp(`^EMP-${year}-\\d{6}$`));
    expect(Number(e.employeeNumber.slice(-6))).toBe(before + 1);
    const manual = await employee(owner, { name: 'Chausiku Ali', employeeNumber: 'zl-007' });
    expect(manual.employeeNumber).toBe('ZL-007');
    const dup = await owner
      .auth(api().post('/api/v1/employees'))
      .send({ name: 'Duplicate', employeeNumber: 'ZL-007', branchId: A.branch.id });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('EMPLOYEE_NUMBER_TAKEN');
  });

  it('links a login once and resolves /employees/me', async () => {
    const e = await employee(owner, { name: 'Supervisor Self', userId: supervisorUserId });
    expect(e.user.id).toBe(supervisorUserId);
    const other = await owner
      .auth(api().post('/api/v1/employees'))
      .send({ name: 'Second Link', branchId: A.branch.id, userId: supervisorUserId });
    expect(other.status).toBe(409);
    expect(other.body.error.code).toBe('USER_ALREADY_LINKED');

    const me = expectStatus(await supervisor.auth(api().get('/api/v1/employees/me')), 200);
    expect(me.id).toBe(e.id);
    expect((await owner.auth(api().get('/api/v1/employees/me'))).status).toBe(404);

    const foreignUser = await createUser(B.tenant.id, 'laundry_operator');
    const foreign = await owner
      .auth(api().post('/api/v1/employees'))
      .send({ name: 'Foreign Link', branchId: A.branch.id, userId: foreignUser.id });
    expect(foreign.status).toBe(400);
  });

  it('shows pay data only to people who manage employees and keeps it out of the audit log', async () => {
    const e = await employee(owner, { name: 'Paid Person', hourlyCost: '2500' });
    expect(e.hourlyCost).toBe('2500.00');
    const seen = expectStatus(await supervisor.auth(api().get(`/api/v1/employees/${e.id}`)), 200);
    expect(seen.hourlyCost).toBeNull();
    const listed = expectStatus(
      await supervisor.auth(api().get('/api/v1/employees?search=Paid%20Person')),
      200,
    );
    expect(listed.data[0].hourlyCost).toBeNull();

    const updated = expectStatus(
      await owner
        .auth(api().patch(`/api/v1/employees/${e.id}`))
        .send({ version: e.version, hourlyCost: '3000', jobTitle: 'Ironer' }),
      200,
    );
    expect(updated).toMatchObject({ hourlyCost: '3000.00', jobTitle: 'Ironer', version: 2 });
    const logs = await prisma.auditLog.findMany({
      where: { tenantId: A.tenant.id, entityType: 'employee', entityId: e.id },
    });
    // Look at values, skipping ids: a generated id can contain these digits by chance.
    const values: string[] = [];
    const collect = (v: unknown, key = ''): void => {
      if (v && typeof v === 'object') Object.entries(v).forEach(([k, x]) => collect(x, k));
      else if (!/id$/i.test(key)) values.push(String(v));
    };
    logs.forEach((l) => collect(l.changes));
    expect(values.filter((v) => /2500|3000/.test(v))).toEqual([]);
    expect(values).toContain('[REDACTED]');

    const stale = await owner
      .auth(api().patch(`/api/v1/employees/${e.id}`))
      .send({ version: e.version, name: 'Stale' });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('VERSION_CONFLICT');
  });

  it('deletes only employees with no history', async () => {
    const free = await employee(owner, { name: 'Short Stay' });
    expectStatus(await owner.auth(api().delete(`/api/v1/employees/${free.id}`)), 204);

    const busy = await employee(owner, { name: 'Has Shift' });
    const start = Date.now() + 48 * HOUR;
    expectStatus(
      await owner
        .auth(api().post('/api/v1/shifts'))
        .send({ employeeId: busy.id, startsAt: iso(start), endsAt: iso(start + 8 * HOUR) }),
      201,
    );
    const res = await owner.auth(api().delete(`/api/v1/employees/${busy.id}`));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('EMPLOYEE_IN_USE');
  });
});

describe('shifts', () => {
  it('rejects overlapping and over-long shifts', async () => {
    const e = await employee(owner, { name: 'Shift Rules' });
    const start = Date.now() + 72 * HOUR;
    const first = expectStatus(
      await owner.auth(api().post('/api/v1/shifts')).send({
        employeeId: e.id,
        startsAt: iso(start),
        endsAt: iso(start + 8 * HOUR),
        task: 'Washers',
      }),
      201,
    );
    expect(first).toMatchObject({ hours: '8.00', status: 'UPCOMING', editable: true });
    const overlap = await owner.auth(api().post('/api/v1/shifts')).send({
      employeeId: e.id,
      startsAt: iso(start + 7 * HOUR),
      endsAt: iso(start + 12 * HOUR),
    });
    expect(overlap.status).toBe(409);
    expect(overlap.body.error.code).toBe('SHIFT_OVERLAP');
    // Back to back is fine.
    expectStatus(
      await owner.auth(api().post('/api/v1/shifts')).send({
        employeeId: e.id,
        startsAt: iso(start + 8 * HOUR),
        endsAt: iso(start + 12 * HOUR),
      }),
      201,
    );
    const long = await owner.auth(api().post('/api/v1/shifts')).send({
      employeeId: e.id,
      startsAt: iso(start + 24 * HOUR),
      endsAt: iso(start + 41 * HOUR),
    });
    expect(long.status).toBe(400);

    const moved = expectStatus(
      await owner
        .auth(api().patch(`/api/v1/shifts/${first.id}`))
        .send({ startsAt: iso(start - HOUR) }),
      200,
    );
    expect(moved.hours).toBe('9.00');
  });

  it('schedules in bulk in the workspace timezone, including overnight shifts', async () => {
    const e1 = await employee(owner, { name: 'Bulk One' });
    const e2 = await employee(owner, { name: 'Bulk Two' });
    const day = expectStatus(
      await owner.auth(api().post('/api/v1/shifts/bulk')).send({
        employeeIds: [e1.id, e2.id],
        dates: ['2030-01-07', '2030-01-08', '2030-01-07'],
        startTime: '07:00',
        endTime: '15:00',
        task: 'Ironing',
      }),
      201,
    );
    expect(day.data).toHaveLength(4);
    const mine = day.data.filter((s: any) => s.employee.id === e1.id);
    expect(mine.map((s: any) => [s.startsAt, s.endsAt])).toEqual([
      ['2030-01-07T04:00:00.000Z', '2030-01-07T12:00:00.000Z'],
      ['2030-01-08T04:00:00.000Z', '2030-01-08T12:00:00.000Z'],
    ]);

    const night = expectStatus(
      await owner.auth(api().post('/api/v1/shifts/bulk')).send({
        employeeIds: [e1.id],
        dates: ['2030-01-09'],
        startTime: '22:00',
        endTime: '06:00',
      }),
      201,
    );
    expect(night.data[0]).toMatchObject({
      startsAt: '2030-01-09T19:00:00.000Z',
      endsAt: '2030-01-10T03:00:00.000Z',
      hours: '8.00',
    });

    // All or nothing: one clash means no shift is created.
    const count = await prisma.shift.count({ where: { tenantId: A.tenant.id } });
    const clash = await owner.auth(api().post('/api/v1/shifts/bulk')).send({
      employeeIds: [e2.id, e1.id],
      dates: ['2030-01-10'],
      startTime: '01:00',
      endTime: '05:00',
    });
    expect(clash.status).toBe(409);
    expect(clash.body.error.code).toBe('SHIFT_OVERLAP');
    expect(clash.body.error.message).toContain('Bulk One');
    expect(await prisma.shift.count({ where: { tenantId: A.tenant.id } })).toBe(count);

    const listed = expectStatus(
      await owner.auth(
        api().get(`/api/v1/shifts?from=2030-01-07&to=2030-01-09&employeeId=${e1.id}`),
      ),
      200,
    );
    expect(listed.data).toHaveLength(3);
    const wide = await owner.auth(api().get('/api/v1/shifts?from=2030-01-01&to=2030-03-31'));
    expect(wide.status).toBe(400);
  });
});

describe('attendance', () => {
  it('clocks in against the current shift and detects lateness and absence', async () => {
    const e = await employee(owner, { name: 'Late Comer' });
    const now = Date.now();
    const shift = expectStatus(
      await owner.auth(api().post('/api/v1/shifts')).send({
        employeeId: e.id,
        startsAt: iso(now - HOUR),
        endsAt: iso(now + 7 * HOUR),
      }),
      201,
    );
    const inRec = expectStatus(
      await owner
        .auth(api().post('/api/v1/attendance/clock-in'))
        .send({ employeeId: e.id, at: iso(now - 50 * 60_000) }),
      201,
    );
    expect(inRec.shift.id).toBe(shift.id);
    expect(inRec.lateMinutes).toBe(10);
    expect(inRec.clockOutAt).toBeNull();

    const again = await owner
      .auth(api().post('/api/v1/attendance/clock-in'))
      .send({ employeeId: e.id });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('ALREADY_CLOCKED_IN');

    const emp = expectStatus(await owner.auth(api().get(`/api/v1/employees/${e.id}`)), 200);
    expect(emp.openAttendanceId).toBe(inRec.id);

    const s = expectStatus(await owner.auth(api().get(`/api/v1/shifts/${shift.id}`)), 200);
    expect(s).toMatchObject({ status: 'LATE', lateMinutes: 10, editable: false });
    const locked = await owner.auth(api().delete(`/api/v1/shifts/${shift.id}`));
    expect(locked.status).toBe(409);
    expect(locked.body.error.code).toBe('SHIFT_ATTENDED');

    const early = await owner
      .auth(api().post(`/api/v1/attendance/${inRec.id}/clock-out`))
      .send({ at: iso(now - 55 * 60_000) });
    expect(early.status).toBe(400);
    const future = await owner
      .auth(api().post(`/api/v1/attendance/${inRec.id}/clock-out`))
      .send({ at: iso(now + HOUR) });
    expect(future.status).toBe(400);
    const out = expectStatus(
      await owner
        .auth(api().post(`/api/v1/attendance/${inRec.id}/clock-out`))
        .send({ at: iso(now - 20 * 60_000) }),
      200,
    );
    expect(out.hours).toBe('0.50');
    const twice = await owner.auth(api().post(`/api/v1/attendance/${inRec.id}/clock-out`)).send({});
    expect(twice.status).toBe(409);

    // A shift that ended with nobody clocked in is an absence.
    const missed = expectStatus(
      await owner.auth(api().post('/api/v1/shifts')).send({
        employeeId: e.id,
        startsAt: iso(now - 30 * HOUR),
        endsAt: iso(now - 22 * HOUR),
      }),
      201,
    );
    expect(missed.status).toBe('ABSENT');
    const upcoming = expectStatus(
      await owner.auth(api().post('/api/v1/shifts')).send({
        employeeId: e.id,
        startsAt: iso(now + 20 * HOUR),
        endsAt: iso(now + 28 * HOUR),
      }),
      201,
    );
    expect(upcoming.status).toBe('UPCOMING');
  });

  it('enforces clock-in time limits, overlaps and corrections', async () => {
    const e = await employee(owner, { name: 'Punch Rules' });
    const now = Date.now();
    const old = await owner
      .auth(api().post('/api/v1/attendance/clock-in'))
      .send({ employeeId: e.id, at: iso(now - 8 * 24 * HOUR) });
    expect(old.status).toBe(400);
    const ahead = await owner
      .auth(api().post('/api/v1/attendance/clock-in'))
      .send({ employeeId: e.id, at: iso(now + HOUR) });
    expect(ahead.status).toBe(400);

    const manual = expectStatus(
      await owner.auth(api().post('/api/v1/attendance')).send({
        employeeId: e.id,
        clockInAt: iso(now - 30 * HOUR),
        clockOutAt: iso(now - 22 * HOUR),
        notes: 'Forgot to clock in',
      }),
      201,
    );
    expect(manual.hours).toBe('8.00');
    expect(manual.shift).toBeNull();
    const overlap = await owner.auth(api().post('/api/v1/attendance')).send({
      employeeId: e.id,
      clockInAt: iso(now - 25 * HOUR),
      clockOutAt: iso(now - 20 * HOUR),
    });
    expect(overlap.status).toBe(409);
    expect(overlap.body.error.code).toBe('ATTENDANCE_OVERLAP');
    const tooLong = await owner.auth(api().post('/api/v1/attendance')).send({
      employeeId: e.id,
      clockInAt: iso(now - 50 * HOUR),
      clockOutAt: iso(now - 29 * HOUR),
    });
    expect(tooLong.status).toBe(400);

    const fixed = expectStatus(
      await owner
        .auth(api().patch(`/api/v1/attendance/${manual.id}`))
        .send({ clockOutAt: iso(now - 23 * HOUR) }),
      200,
    );
    expect(fixed.hours).toBe('7.00');
    const log = await prisma.auditLog.findFirst({
      where: { tenantId: A.tenant.id, action: 'attendance.updated', entityId: manual.id },
    });
    expect(log?.changes).toMatchObject({ clockOutAt: { from: iso(now - 22 * HOUR) } });

    const listed = expectStatus(
      await owner.auth(api().get(`/api/v1/attendance?employeeId=${e.id}`)),
      200,
    );
    expect(listed.data).toHaveLength(1);
    expect(listed.data[0].recordedBy.name).toBe('Owner');
    expectStatus(await owner.auth(api().delete(`/api/v1/attendance/${manual.id}`)), 204);
  });

  it('summarises scheduled, attended, absent and late shifts with labour cost', async () => {
    const e = await employee(owner, {
      name: 'Summary Person',
      branchId: branch3,
      hourlyCost: '2500',
    });
    expectStatus(
      await owner.auth(api().post('/api/v1/shifts/bulk')).send({
        employeeIds: [e.id],
        dates: ['2026-11-02', '2026-11-03'],
        startTime: '07:00',
        endTime: '15:00',
      }),
      201,
    );
    // 07:12 to 15:00 local (UTC+3) on the 2nd: late, 7.8 hours. Absent on the 3rd.
    const rec = expectStatus(
      await owner.auth(api().post('/api/v1/attendance')).send({
        employeeId: e.id,
        clockInAt: '2026-11-02T04:12:00.000Z',
        clockOutAt: '2026-11-02T12:00:00.000Z',
      }),
      201,
    );
    expect(rec.lateMinutes).toBe(12);

    const url = `/api/v1/attendance/summary?from=2026-11-02&to=2026-11-03&branchId=${branch3}`;
    const sum = expectStatus(await owner.auth(api().get(url)), 200);
    expect(sum.rows).toHaveLength(1);
    expect(sum.rows[0]).toMatchObject({
      scheduledShifts: 2,
      attendedShifts: 1,
      absentShifts: 1,
      lateCount: 1,
      scheduledHours: '16.00',
      hoursWorked: '7.80',
      openRecords: 0,
      estimatedLabourCost: '19500.00',
    });
    expect(sum.totals).toMatchObject({ hoursWorked: '7.80', estimatedLabourCost: '19500.00' });

    const view = expectStatus(await supervisor.auth(api().get(url)), 200);
    expect(view.rows[0].estimatedLabourCost).toBeNull();
    expect(view.totals.estimatedLabourCost).toBeNull();
  });
});

describe('cross-tenant isolation', () => {
  it('never shows or changes another workspace’s people records', async () => {
    const d = expectStatus(
      await owner.auth(api().post('/api/v1/departments')).send({ code: 'ISO', name: 'Isolated' }),
      201,
    );
    const e = await employee(owner, { name: 'Isolated Person' });
    const start = Date.now() + 96 * HOUR;
    const shift = expectStatus(
      await owner
        .auth(api().post('/api/v1/shifts'))
        .send({ employeeId: e.id, startsAt: iso(start), endsAt: iso(start + 4 * HOUR) }),
      201,
    );
    const rec = expectStatus(
      await owner.auth(api().post('/api/v1/attendance')).send({
        employeeId: e.id,
        clockInAt: iso(Date.now() - 10 * HOUR),
        clockOutAt: iso(Date.now() - 9 * HOUR),
      }),
      201,
    );

    for (const path of [
      `/api/v1/departments/${d.id}`,
      `/api/v1/employees/${e.id}`,
      `/api/v1/shifts/${shift.id}`,
      `/api/v1/attendance/${rec.id}`,
    ]) {
      expect((await ownerB.auth(api().get(path))).status).toBe(404);
      expect((await ownerB.auth(api().delete(path))).status).toBe(404);
    }
    expect(
      (
        await ownerB
          .auth(api().patch(`/api/v1/employees/${e.id}`))
          .send({ version: 1, name: 'Taken Over' })
      ).status,
    ).toBe(404);
    expect(
      (await ownerB.auth(api().post('/api/v1/attendance/clock-in')).send({ employeeId: e.id }))
        .status,
    ).toBe(404);
    expect(
      (
        await ownerB.auth(api().post('/api/v1/shifts')).send({
          employeeId: e.id,
          startsAt: iso(start + 10 * HOUR),
          endsAt: iso(start + 12 * HOUR),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await ownerB.auth(api().post('/api/v1/employees')).send({
          name: 'Wrong Branch',
          branchId: A.branch.id,
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await ownerB.auth(api().post('/api/v1/employees')).send({
          name: 'Wrong Department',
          branchId: B.branch.id,
          departmentId: d.id,
        })
      ).status,
    ).toBe(400);

    const listed = expectStatus(
      await ownerB.auth(api().get('/api/v1/employees?pageSize=100')),
      200,
    );
    expect(listed.data.map((x: any) => x.id)).not.toContain(e.id);
    const att = expectStatus(await ownerB.auth(api().get('/api/v1/attendance?pageSize=100')), 200);
    expect(att.data.map((x: any) => x.id)).not.toContain(rec.id);
    const depts = expectStatus(await ownerB.auth(api().get('/api/v1/departments')), 200);
    expect(depts.data.map((x: any) => x.id)).not.toContain(d.id);
  });
});

describe('permissions', () => {
  it('blocks roles without employee rights and keeps managers to their branches', async () => {
    const e = await employee(owner, { name: 'Main Branch Person' });

    expect(
      (
        await operator
          .auth(api().post('/api/v1/employees'))
          .send({ name: 'Nope', branchId: A.branch.id })
      ).status,
    ).toBe(403);
    expect(
      (await operator.auth(api().post('/api/v1/attendance/clock-in')).send({ employeeId: e.id }))
        .status,
    ).toBe(403);
    expect((await operator.auth(api().get('/api/v1/employees'))).status).toBe(403);
    expect((await driver.auth(api().get('/api/v1/employees'))).status).toBe(403);
    expect((await driver.auth(api().get('/api/v1/attendance'))).status).toBe(403);
    // View-only supervisors cannot schedule or record.
    expect(
      (
        await supervisor.auth(api().post('/api/v1/shifts')).send({
          employeeId: e.id,
          startsAt: iso(Date.now() + 100 * HOUR),
          endsAt: iso(Date.now() + 104 * HOUR),
        })
      ).status,
    ).toBe(403);
    expect(
      (await supervisor.auth(api().post('/api/v1/attendance/clock-in')).send({ employeeId: e.id }))
        .status,
    ).toBe(403);

    // A manager of the second branch neither sees nor schedules main-branch staff.
    expect((await manager2.auth(api().get(`/api/v1/employees/${e.id}`))).status).toBe(404);
    const list = expectStatus(
      await manager2.auth(api().get('/api/v1/employees?pageSize=100')),
      200,
    );
    expect(list.data.every((x: any) => x.branch.id === branch2)).toBe(true);
    expect(
      (
        await manager2.auth(api().post('/api/v1/shifts')).send({
          employeeId: e.id,
          startsAt: iso(Date.now() + 100 * HOUR),
          endsAt: iso(Date.now() + 104 * HOUR),
        })
      ).status,
    ).toBe(404);
    expect(
      (await manager2.auth(api().post('/api/v1/attendance/clock-in')).send({ employeeId: e.id }))
        .status,
    ).toBe(404);
    expect(
      (
        await manager2
          .auth(api().post('/api/v1/employees'))
          .send({ name: 'Into Main', branchId: A.branch.id })
      ).status,
    ).toBe(404);
    const own = await employee(manager2, { name: 'Second Branch Person', branchId: branch2 });
    expect(own.branch.id).toBe(branch2);
    expect(
      (
        await manager2
          .auth(api().patch(`/api/v1/employees/${own.id}`))
          .send({ version: own.version, branchId: A.branch.id })
      ).status,
    ).toBe(404);
  });
});
