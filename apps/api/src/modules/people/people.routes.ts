import {
  EMPLOYEE_STATUSES,
  attendanceDto,
  attendanceInputSchema,
  attendanceSummaryDto,
  attendanceUpdateSchema,
  clockInSchema,
  clockOutSchema,
  departmentDto,
  departmentInputSchema,
  departmentUpdateSchema,
  employeeDto,
  employeeInputSchema,
  employeeUpdateSchema,
  shiftBulkSchema,
  shiftDto,
  shiftInputSchema,
  shiftUpdateSchema,
} from '@linenflow/shared';
import { z } from 'zod';
import { ApiRouter } from '../../lib/api-router.js';
import { paginatedSchema, paginationQuery, searchQuery } from '../../lib/pagination.js';
import { requestMeta } from '../../lib/request-meta.js';
import { idParams } from '../auth/auth.schemas.js';
import * as attendance from './attendance.service.js';
import * as employees from './employees.service.js';

const dateOnly = z.iso.date('Enter a valid date');
const optionalId = z.string().min(1).max(40).optional();
const boolFlag = z
  .enum(['true', 'false'])
  .default('false')
  .transform((v) => v === 'true');

export const departmentsRouter = new ApiRouter('/departments', 'People')
  .route({
    method: 'get',
    path: '/',
    summary: 'List departments',
    permission: 'employees.view',
    query: z.object({ includeInactive: boolFlag }),
    response: z.object({ data: z.array(departmentDto) }),
    handler: ({ auth, query }) => employees.listDepartments(auth, query.includeInactive),
  })
  .route({
    method: 'post',
    path: '/',
    summary: 'Create a department',
    permission: 'employees.edit',
    body: departmentInputSchema,
    response: departmentDto,
    status: 201,
    handler: ({ req, auth, body }) => employees.createDepartment(auth, body, requestMeta(req)),
  })
  .route({
    method: 'get',
    path: '/:id',
    summary: 'Get a department',
    permission: 'employees.view',
    params: idParams,
    response: departmentDto,
    handler: ({ auth, params }) => employees.getDepartment(auth, params.id),
  })
  .route({
    method: 'patch',
    path: '/:id',
    summary: 'Update a department',
    permission: 'employees.edit',
    params: idParams,
    body: departmentUpdateSchema,
    response: departmentDto,
    handler: ({ req, auth, params, body }) =>
      employees.updateDepartment(auth, params.id, body, requestMeta(req)),
  })
  .route({
    method: 'delete',
    path: '/:id',
    summary: 'Delete a department with no employees',
    permission: 'employees.edit',
    params: idParams,
    handler: ({ req, auth, params }) =>
      employees.deleteDepartment(auth, params.id, requestMeta(req)),
  });

export const employeesRouter = new ApiRouter('/employees', 'People')
  .route({
    method: 'get',
    path: '/',
    summary: 'List employees',
    description: '`hourlyCost` is returned only to users who hold `employees.edit`.',
    permission: 'employees.view',
    query: z
      .object({
        search: searchQuery,
        branchId: optionalId,
        departmentId: optionalId,
        status: z.enum(EMPLOYEE_STATUSES).optional(),
      })
      .extend(paginationQuery),
    response: paginatedSchema(employeeDto),
    handler: ({ auth, query }) => employees.listEmployees(auth, query),
  })
  .route({
    method: 'get',
    path: '/me',
    summary: 'The employee record linked to my login',
    description: 'Not found when the signed-in user has no employee record.',
    response: employeeDto,
    handler: ({ auth }) => employees.getMyEmployee(auth),
  })
  .route({
    method: 'post',
    path: '/',
    summary: 'Create an employee',
    description: 'Without an employee number the next `EMP-yyyy-nnnnnn` number is assigned.',
    permission: ['employees.create', 'employees.edit'],
    body: employeeInputSchema,
    response: employeeDto,
    status: 201,
    handler: ({ req, auth, body }) => employees.createEmployee(auth, body, requestMeta(req)),
  })
  .route({
    method: 'get',
    path: '/:id',
    summary: 'Get an employee',
    permission: 'employees.view',
    params: idParams,
    response: employeeDto,
    handler: ({ auth, params }) => employees.getEmployee(auth, params.id),
  })
  .route({
    method: 'patch',
    path: '/:id',
    summary: 'Update an employee',
    description: 'Send the `version` you read; a stale version returns 409 `VERSION_CONFLICT`.',
    permission: 'employees.edit',
    params: idParams,
    body: employeeUpdateSchema,
    response: employeeDto,
    handler: ({ req, auth, params, body }) =>
      employees.updateEmployee(auth, params.id, body, requestMeta(req)),
  })
  .route({
    method: 'delete',
    path: '/:id',
    summary: 'Delete an employee with no shifts, attendance or production records',
    permission: 'employees.delete',
    params: idParams,
    handler: ({ req, auth, params }) => employees.deleteEmployee(auth, params.id, requestMeta(req)),
  });

export const shiftsRouter = new ApiRouter('/shifts', 'People')
  .route({
    method: 'get',
    path: '/',
    summary: 'List shifts in a period (at most 62 days, workspace timezone)',
    permission: 'employees.view',
    query: z.object({
      from: dateOnly,
      to: dateOnly,
      branchId: optionalId,
      employeeId: optionalId,
    }),
    response: z.object({ data: z.array(shiftDto) }),
    handler: ({ auth, query }) => attendance.listShifts(auth, query),
  })
  .route({
    method: 'post',
    path: '/',
    summary: 'Schedule a shift',
    permission: 'employees.edit',
    body: shiftInputSchema,
    response: shiftDto,
    status: 201,
    handler: ({ req, auth, body }) => attendance.createShift(auth, body, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/bulk',
    summary: 'Schedule the same shift for several employees and days',
    description:
      'Times are local to the workspace timezone; an end time at or before the start time ends ' +
      'the next day. All shifts are created, or none (409 `SHIFT_OVERLAP`).',
    permission: 'employees.edit',
    body: shiftBulkSchema,
    response: z.object({ data: z.array(shiftDto) }),
    status: 201,
    handler: ({ req, auth, body }) => attendance.bulkCreateShifts(auth, body, requestMeta(req)),
  })
  .route({
    method: 'get',
    path: '/:id',
    summary: 'Get a shift',
    permission: 'employees.view',
    params: idParams,
    response: shiftDto,
    handler: ({ auth, params }) => attendance.getShift(auth, params.id),
  })
  .route({
    method: 'patch',
    path: '/:id',
    summary: 'Change a shift with no attendance (until 24 hours after its start)',
    permission: 'employees.edit',
    params: idParams,
    body: shiftUpdateSchema,
    response: shiftDto,
    handler: ({ req, auth, params, body }) =>
      attendance.updateShift(auth, params.id, body, requestMeta(req)),
  })
  .route({
    method: 'delete',
    path: '/:id',
    summary: 'Delete a shift with no attendance (until 24 hours after its start)',
    permission: 'employees.edit',
    params: idParams,
    handler: ({ req, auth, params }) => attendance.deleteShift(auth, params.id, requestMeta(req)),
  });

export const attendanceRouter = new ApiRouter('/attendance', 'People')
  .route({
    method: 'get',
    path: '/',
    summary: 'List attendance records',
    permission: 'employees.view',
    query: z
      .object({
        from: dateOnly.optional(),
        to: dateOnly.optional(),
        branchId: optionalId,
        employeeId: optionalId,
        openOnly: boolFlag,
      })
      .extend(paginationQuery),
    response: paginatedSchema(attendanceDto),
    handler: ({ auth, query }) => attendance.listAttendance(auth, query),
  })
  .route({
    method: 'get',
    path: '/summary',
    summary: 'Attendance per employee for a period (at most 92 days)',
    description:
      '`estimatedLabourCost` (hours worked × hourly cost) is returned only to users who hold ' +
      '`employees.edit`. Records still clocked in are counted as open, not in hours.',
    permission: 'employees.view',
    query: z.object({ from: dateOnly, to: dateOnly, branchId: optionalId }),
    response: attendanceSummaryDto,
    handler: ({ auth, query }) => attendance.attendanceSummary(auth, query),
  })
  .route({
    method: 'post',
    path: '/clock-in',
    summary: 'Clock an employee in',
    description:
      'Links the shift that covers the time, or starts within two hours of it, unless a shift ' +
      'is given. 409 `ALREADY_CLOCKED_IN` when the employee has an open record.',
    permission: 'employees.edit',
    body: clockInSchema,
    response: attendanceDto,
    status: 201,
    handler: ({ req, auth, body }) => attendance.clockIn(auth, body, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/',
    summary: 'Record a complete attendance entry (missed punch)',
    permission: 'employees.edit',
    body: attendanceInputSchema,
    response: attendanceDto,
    status: 201,
    handler: ({ req, auth, body }) => attendance.createAttendance(auth, body, requestMeta(req)),
  })
  .route({
    method: 'get',
    path: '/:id',
    summary: 'Get an attendance record',
    permission: 'employees.view',
    params: idParams,
    response: attendanceDto,
    handler: ({ auth, params }) => attendance.getAttendance(auth, params.id),
  })
  .route({
    method: 'post',
    path: '/:id/clock-out',
    summary: 'Clock an employee out',
    permission: 'employees.edit',
    params: idParams,
    body: clockOutSchema,
    response: attendanceDto,
    handler: ({ req, auth, params, body }) =>
      attendance.clockOut(auth, params.id, body, requestMeta(req)),
  })
  .route({
    method: 'patch',
    path: '/:id',
    summary: 'Correct an attendance record',
    permission: 'employees.edit',
    params: idParams,
    body: attendanceUpdateSchema,
    response: attendanceDto,
    handler: ({ req, auth, params, body }) =>
      attendance.updateAttendance(auth, params.id, body, requestMeta(req)),
  })
  .route({
    method: 'delete',
    path: '/:id',
    summary: 'Delete an attendance record',
    permission: 'employees.edit',
    params: idParams,
    handler: ({ req, auth, params }) =>
      attendance.deleteAttendance(auth, params.id, requestMeta(req)),
  });
