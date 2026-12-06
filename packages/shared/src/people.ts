/**
 * Phase 3 people: departments, employees, shift scheduling and attendance. Request schemas and
 * response DTOs shared by the API (validation, OpenAPI) and the web app (forms, types).
 *
 * Attendance is recorded by supervisors (clock-in / clock-out on their behalf, or a manual record
 * for a missed punch). There is no biometric or device integration.
 */
import { z } from 'zod';
import { emailSchema, tzPhoneSchema } from './validation.js';

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();

const codeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .min(2, 'Must be at least 2 characters')
  .max(20, 'Must be at most 20 characters')
  .regex(/^[A-Z0-9][A-Z0-9-_]*$/, 'Use letters, numbers, hyphens and underscores');

const instant = z.iso.datetime({ offset: true, message: 'Enter a valid date and time' });
const dateOnly = z.iso.date('Enter a valid date');
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:mm');
const id = z.string().min(1).max(40);

/** Minutes after a shift's start before a clock-in counts as late. */
export const LATE_GRACE_MINUTES = 5;
/** Longest shift that can be scheduled. */
export const MAX_SHIFT_HOURS = 16;
/** Longest time between clock-in and clock-out. */
export const MAX_ATTENDANCE_HOURS = 20;

export const EMPLOYEE_STATUSES = ['ACTIVE', 'INACTIVE'] as const;
export type EmployeeStatus = (typeof EMPLOYEE_STATUSES)[number];

export const SHIFT_STATUSES = ['UPCOMING', 'IN_PROGRESS', 'ATTENDED', 'LATE', 'ABSENT'] as const;
export type ShiftStatus = (typeof SHIFT_STATUSES)[number];

// ── Requests ───────────────────────────────────────────────────────────────

export const departmentInputSchema = z.object({
  code: codeSchema,
  name: z.string().trim().min(2).max(120),
  description: optionalText(255),
  isActive: z.boolean().default(true),
});
export type DepartmentInput = z.input<typeof departmentInputSchema>;
export const departmentUpdateSchema = departmentInputSchema.partial();
export type DepartmentUpdateInput = z.input<typeof departmentUpdateSchema>;

const hourlyCostSchema = z
  .string()
  .trim()
  .regex(/^\d{1,8}(\.\d{1,2})?$/, 'Enter an amount with up to 2 decimal places');

const employeeFields = {
  name: z.string().trim().min(2, 'Enter the name').max(120),
  phone: tzPhoneSchema.nullable().optional(),
  email: emailSchema.nullable().optional(),
  jobTitle: optionalText(80),
  departmentId: id.nullable().optional(),
  branchId: id,
  /** Links the employee to their LinenFlow login, if they have one. */
  userId: id.nullable().optional(),
  hireDate: dateOnly.nullable().optional(),
  status: z.enum(EMPLOYEE_STATUSES).default('ACTIVE'),
  /** TZS per hour; used only to estimate labour cost from attendance. */
  hourlyCost: hourlyCostSchema.nullable().optional(),
  notes: optionalText(1000),
};

export const employeeInputSchema = z.object({
  ...employeeFields,
  /** Left empty, the next number (EMP-yyyy-nnnnnn) is assigned. */
  employeeNumber: z
    .string()
    .trim()
    .toUpperCase()
    .max(20)
    .regex(/^[A-Z0-9][A-Z0-9-_/]*$/, 'Use letters, numbers, hyphens and slashes')
    .or(z.literal(''))
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional(),
});
export type EmployeeInput = z.input<typeof employeeInputSchema>;

export const employeeUpdateSchema = z
  .object({
    ...employeeFields,
    employeeNumber: z
      .string()
      .trim()
      .toUpperCase()
      .min(1)
      .max(20)
      .regex(/^[A-Z0-9][A-Z0-9-_/]*$/, 'Use letters, numbers, hyphens and slashes'),
  })
  .partial()
  .extend({ version: z.number().int().min(1) });
export type EmployeeUpdateInput = z.input<typeof employeeUpdateSchema>;

export const shiftInputSchema = z
  .object({
    employeeId: id,
    startsAt: instant,
    endsAt: instant,
    task: optionalText(80),
    notes: optionalText(255),
  })
  .refine((v) => new Date(v.endsAt) > new Date(v.startsAt), {
    message: 'The shift must end after it starts',
    path: ['endsAt'],
  });
export type ShiftInput = z.input<typeof shiftInputSchema>;

export const shiftUpdateSchema = z.object({
  startsAt: instant.optional(),
  endsAt: instant.optional(),
  task: optionalText(80),
  notes: optionalText(255),
});
export type ShiftUpdateInput = z.input<typeof shiftUpdateSchema>;

export const shiftBulkSchema = z.object({
  employeeIds: z.array(id).min(1, 'Choose at least one employee').max(100),
  dates: z.array(dateOnly).min(1, 'Choose at least one day').max(31),
  /** Local time in the workspace timezone. */
  startTime: hhmm,
  /** Local time; at or before the start time means the shift ends the next day. */
  endTime: hhmm,
  task: optionalText(80),
  notes: optionalText(255),
});
export type ShiftBulkInput = z.input<typeof shiftBulkSchema>;

export const clockInSchema = z.object({
  employeeId: id,
  /** Defaults to now. */
  at: instant.optional(),
  /** Defaults to the employee's shift that covers the time, or starts within two hours of it. */
  shiftId: id.optional(),
  notes: optionalText(255),
});
export type ClockInInput = z.input<typeof clockInSchema>;

export const clockOutSchema = z.object({
  at: instant.optional(),
  notes: optionalText(255),
});
export type ClockOutInput = z.input<typeof clockOutSchema>;

export const attendanceInputSchema = z
  .object({
    employeeId: id,
    clockInAt: instant,
    clockOutAt: instant,
    shiftId: id.nullable().optional(),
    notes: optionalText(255),
  })
  .refine((v) => new Date(v.clockOutAt) > new Date(v.clockInAt), {
    message: 'Clock-out must be after clock-in',
    path: ['clockOutAt'],
  });
export type AttendanceInput = z.input<typeof attendanceInputSchema>;

export const attendanceUpdateSchema = z.object({
  clockInAt: instant.optional(),
  /** Null re-opens the record. */
  clockOutAt: instant.nullable().optional(),
  notes: optionalText(255),
});
export type AttendanceUpdateInput = z.input<typeof attendanceUpdateSchema>;

// ── Responses ──────────────────────────────────────────────────────────────

const ref = z.object({ id: z.string(), code: z.string(), name: z.string() });

export const departmentDto = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  isActive: z.boolean(),
  employeeCount: z.number().int(),
  createdAt: z.string(),
});
export type DepartmentDto = z.infer<typeof departmentDto>;

export const employeeRefDto = z.object({
  id: z.string(),
  employeeNumber: z.string(),
  name: z.string(),
});
export type EmployeeRefDto = z.infer<typeof employeeRefDto>;

export const employeeDto = z.object({
  id: z.string(),
  employeeNumber: z.string(),
  name: z.string(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  jobTitle: z.string().nullable(),
  status: z.enum(EMPLOYEE_STATUSES),
  hireDate: z.string().nullable(),
  branch: ref,
  department: ref.nullable(),
  user: z.object({ id: z.string(), name: z.string(), email: z.string() }).nullable(),
  /**
   * Pay data: only returned to users who hold `employees.edit`; null for everyone else (and when
   * not set).
   */
  hourlyCost: z.string().nullable(),
  notes: z.string().nullable(),
  /** Open attendance record (clocked in and not yet out), if any. */
  clockedInAt: z.string().nullable(),
  openAttendanceId: z.string().nullable(),
  version: z.number().int(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type EmployeeDto = z.infer<typeof employeeDto>;

export const shiftDto = z.object({
  id: z.string(),
  employee: employeeRefDto,
  branch: ref,
  startsAt: z.string(),
  endsAt: z.string(),
  hours: z.string(),
  task: z.string().nullable(),
  notes: z.string().nullable(),
  status: z.enum(SHIFT_STATUSES),
  /** Minutes the clock-in was after the start (beyond the grace period counts as late). */
  lateMinutes: z.number().int().nullable(),
  attendanceId: z.string().nullable(),
  /** Whether the shift can still be edited or deleted. */
  editable: z.boolean(),
});
export type ShiftDto = z.infer<typeof shiftDto>;

export const attendanceDto = z.object({
  id: z.string(),
  employee: employeeRefDto,
  branch: ref,
  clockInAt: z.string(),
  clockOutAt: z.string().nullable(),
  /** Hours between clock-in and clock-out (2 dp); null while clocked in. */
  hours: z.string().nullable(),
  shift: z
    .object({
      id: z.string(),
      startsAt: z.string(),
      endsAt: z.string(),
      task: z.string().nullable(),
    })
    .nullable(),
  lateMinutes: z.number().int().nullable(),
  notes: z.string().nullable(),
  recordedBy: z.object({ id: z.string(), name: z.string() }).nullable(),
  createdAt: z.string(),
});
export type AttendanceDto = z.infer<typeof attendanceDto>;

export const attendanceSummaryRowDto = z.object({
  employee: employeeRefDto,
  branch: ref,
  scheduledShifts: z.number().int(),
  attendedShifts: z.number().int(),
  /** Shifts that have ended without any attendance. */
  absentShifts: z.number().int(),
  lateCount: z.number().int(),
  scheduledHours: z.string(),
  /** Closed attendance records only. */
  hoursWorked: z.string(),
  /** Records still clocked in (not counted in hours). */
  openRecords: z.number().int(),
  /** hoursWorked × hourly cost, TZS. Only for users with `employees.edit`; an estimate. */
  estimatedLabourCost: z.string().nullable(),
});
export type AttendanceSummaryRowDto = z.infer<typeof attendanceSummaryRowDto>;

export const attendanceSummaryDto = z.object({
  from: z.string(),
  to: z.string(),
  rows: z.array(attendanceSummaryRowDto),
  totals: z.object({
    scheduledShifts: z.number().int(),
    attendedShifts: z.number().int(),
    absentShifts: z.number().int(),
    lateCount: z.number().int(),
    scheduledHours: z.string(),
    hoursWorked: z.string(),
    openRecords: z.number().int(),
    estimatedLabourCost: z.string().nullable(),
  }),
});
export type AttendanceSummaryDto = z.infer<typeof attendanceSummaryDto>;
