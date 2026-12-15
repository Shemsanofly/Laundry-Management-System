import { notFound } from '../../lib/errors.js';
import {
  CONTRACT_STATUSES,
  CUSTOMER_TYPES,
  contactDto,
  contactInputSchema,
  contactUpdateSchema,
  contractDto,
  contractInputSchema,
  contractStatusSchema,
  contractUpdateSchema,
  customerDto,
  customerInputSchema,
  customerSummaryDto,
  customerStatementDto,
  customerUpdateSchema,
  locationDto,
  locationInputSchema,
  locationUpdateSchema,
  statementQuerySchema,
} from '@linenflow/shared';
import { z } from 'zod';
import { ApiRouter } from '../../lib/api-router.js';
import { sendCsv } from '../../lib/csv.js';
import { auditByUser } from '../../lib/audit.js';
import { paginatedSchema, paginationQuery, searchQuery, sortOrder } from '../../lib/pagination.js';
import { requestMeta } from '../../lib/request-meta.js';
import { idParams } from '../auth/auth.schemas.js';
import { sendPdf } from '../../lib/pdf-response.js';
import { statementPdf } from '../documents/documents.service.js';
import { staffStatement } from '../finance/statements.service.js';
import * as customers from './customers.service.js';

const childParams = z.object({ id: z.string().min(1).max(40), childId: z.string().min(1).max(40) });

const filters = z.object({
  search: searchQuery,
  type: z.enum(CUSTOMER_TYPES).optional(),
  status: z.enum(['active', 'inactive']).optional(),
  sort: z.enum(['name', 'code', 'createdAt']).default('name'),
  order: sortOrder.default('asc'),
});

export const customersRouter = new ApiRouter('/customers', 'Customers')
  .route({
    method: 'get',
    path: '/',
    summary: 'List customers',
    description: 'Also used by order, invoice and payment forms to pick a customer.',
    anyPermission: ['customers.view', 'orders.create', 'invoices.create', 'payments.create'],
    query: filters.extend(paginationQuery),
    response: paginatedSchema(customerSummaryDto),
    handler: ({ auth, query }) => customers.listCustomers(auth, query),
  })
  .route({
    method: 'get',
    path: '/export',
    summary: 'Export the filtered customer list as CSV',
    permission: 'customers.export',
    query: filters,
    handler: async ({ req, res, auth, query }) => {
      const page = await customers.listCustomers(auth, { ...query, page: 1, pageSize: 10_000 });
      await auditByUser(auth.db, auth, requestMeta(req), 'customer.exported', 'customer', '-', {
        rows: page.data.length,
      });
      sendCsv(
        res,
        `customers-${new Date().toISOString().slice(0, 10)}.csv`,
        [
          'code',
          'name',
          'type',
          'city',
          'phone',
          'email',
          'currency',
          'active',
          'open_orders',
          'outstanding',
        ],
        page.data.map((c) => [
          c.code,
          c.name,
          c.type,
          c.city,
          c.phone,
          c.email,
          c.currency,
          c.isActive ? 'yes' : 'no',
          c.openOrders,
          c.outstanding,
        ]),
      );
    },
  })
  .route({
    method: 'post',
    path: '/',
    summary: 'Create a customer',
    permission: 'customers.create',
    body: customerInputSchema,
    response: customerDto,
    status: 201,
    handler: ({ req, auth, body }) => customers.createCustomer(auth, body, requestMeta(req)),
  })
  .route({
    method: 'get',
    path: '/:id',
    summary: 'Get a customer with locations, contacts and balance',
    permission: 'customers.view',
    params: idParams,
    response: customerDto,
    handler: ({ auth, params }) => customers.getCustomer(auth, params.id),
  })
  .route({
    method: 'get',
    path: '/:id/statement',
    summary: 'Account statement for a period and currency',
    description:
      'Opening balance, every invoice, credit note and payment dated in the period (voids as reversing entries on the day they happened), closing balance, and today’s open invoices with aging. Defaults: the last three calendar months to today, in the customer’s currency. Users limited to some branches get 403 STATEMENT_NEEDS_ALL_BRANCHES.',
    permission: ['invoices.view', 'payments.view'],
    params: idParams,
    query: statementQuerySchema,
    response: customerStatementDto,
    handler: ({ auth, params, query }) => staffStatement(auth, params.id, query),
  })
  .route({
    method: 'get',
    path: '/:id/statement.pdf',
    summary: 'Account statement (PDF, in the user’s language)',
    permission: ['invoices.view', 'payments.view'],
    params: idParams,
    query: statementQuerySchema,
    handler: async ({ res, auth, params, query }) =>
      sendPdf(res, await statementPdf(auth, await staffStatement(auth, params.id, query))),
  })
  .route({
    method: 'patch',
    path: '/:id',
    summary: 'Update a customer',
    permission: 'customers.edit',
    params: idParams,
    body: customerUpdateSchema,
    response: customerDto,
    handler: ({ req, auth, params, body }) =>
      customers.updateCustomer(auth, params.id, body, requestMeta(req)),
  })
  .route({
    method: 'delete',
    path: '/:id',
    summary: 'Delete a customer with no history',
    permission: 'customers.delete',
    params: idParams,
    handler: async ({ req, auth, params }) => {
      await customers.deleteCustomer(auth, params.id, requestMeta(req));
    },
  })
  .route({
    method: 'get',
    path: '/:id/locations',
    summary: 'List a customer’s locations',
    anyPermission: ['customers.view', 'orders.create', 'orders.edit'],
    params: idParams,
    response: z.object({ data: z.array(locationDto) }),
    handler: async ({ auth, params }) => {
      const owner = await auth.db.customer.findFirst({
        where: { id: params.id },
        select: { id: true },
      });
      if (!owner) throw notFound('Customer');
      const rows = await auth.db.customerLocation.findMany({
        where: { customerId: params.id },
        orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
      });
      return { data: rows.map(customers.toLocationDto) };
    },
  })
  .route({
    method: 'post',
    path: '/:id/locations',
    summary: 'Add a location',
    permission: 'customers.edit',
    params: idParams,
    body: locationInputSchema,
    response: locationDto,
    status: 201,
    handler: ({ req, auth, params, body }) =>
      customers.createLocation(auth, params.id, body, requestMeta(req)),
  })
  .route({
    method: 'patch',
    path: '/:id/locations/:childId',
    summary: 'Update a location',
    permission: 'customers.edit',
    params: childParams,
    body: locationUpdateSchema,
    response: locationDto,
    handler: ({ req, auth, params, body }) =>
      customers.updateLocation(auth, params.id, params.childId, body, requestMeta(req)),
  })
  .route({
    method: 'delete',
    path: '/:id/locations/:childId',
    summary: 'Delete an unused location',
    permission: 'customers.edit',
    params: childParams,
    handler: async ({ req, auth, params }) => {
      await customers.deleteLocation(auth, params.id, params.childId, requestMeta(req));
    },
  })
  .route({
    method: 'post',
    path: '/:id/contacts',
    summary: 'Add a contact person',
    permission: 'customers.edit',
    params: idParams,
    body: contactInputSchema,
    response: contactDto,
    status: 201,
    handler: ({ req, auth, params, body }) =>
      customers.createContact(auth, params.id, body, requestMeta(req)),
  })
  .route({
    method: 'patch',
    path: '/:id/contacts/:childId',
    summary: 'Update a contact person',
    permission: 'customers.edit',
    params: childParams,
    body: contactUpdateSchema,
    response: contactDto,
    handler: ({ req, auth, params, body }) =>
      customers.updateContact(auth, params.id, params.childId, body, requestMeta(req)),
  })
  .route({
    method: 'delete',
    path: '/:id/contacts/:childId',
    summary: 'Remove a contact person',
    permission: 'customers.edit',
    params: childParams,
    handler: async ({ req, auth, params }) => {
      await customers.deleteContact(auth, params.id, params.childId, requestMeta(req));
    },
  })
  .route({
    method: 'post',
    path: '/:id/contracts',
    summary: 'Create a draft contract',
    permission: 'contracts.create',
    params: idParams,
    body: contractInputSchema,
    response: contractDto,
    status: 201,
    handler: ({ req, auth, params, body }) =>
      customers.createContract(auth, params.id, body, requestMeta(req)),
  });

export const contractsRouter = new ApiRouter('/contracts', 'Contracts')
  .route({
    method: 'get',
    path: '/',
    summary: 'List contracts',
    permission: 'contracts.view',
    query: z.object({
      customerId: z.string().min(1).max(40).optional(),
      status: z.enum(CONTRACT_STATUSES).optional(),
    }),
    response: z.object({ data: z.array(contractDto) }),
    handler: ({ auth, query }) => customers.listContracts(auth, query),
  })
  .route({
    method: 'get',
    path: '/:id',
    summary: 'Get a contract',
    permission: 'contracts.view',
    params: idParams,
    response: contractDto,
    handler: ({ auth, params }) => customers.getContract(auth, params.id),
  })
  .route({
    method: 'patch',
    path: '/:id',
    summary: 'Update a contract',
    description: 'Changing an active contract also requires `contracts.approve`.',
    permission: 'contracts.edit',
    params: idParams,
    body: contractUpdateSchema,
    response: contractDto,
    handler: ({ req, auth, params, body }) =>
      customers.updateContract(auth, params.id, body, requestMeta(req)),
  })
  .route({
    method: 'post',
    path: '/:id/status',
    summary: 'Activate or terminate a contract',
    permission: 'contracts.approve',
    params: idParams,
    body: contractStatusSchema,
    response: contractDto,
    handler: ({ req, auth, params, body }) =>
      customers.setContractStatus(auth, params.id, body.status, requestMeta(req)),
  })
  .route({
    method: 'delete',
    path: '/:id',
    summary: 'Delete a draft contract',
    permission: 'contracts.delete',
    params: idParams,
    handler: async ({ req, auth, params }) => {
      await customers.deleteContract(auth, params.id, requestMeta(req));
    },
  });
