/**
 * Mobile-money payment collection: a laundry asks a customer to pay an issued invoice from a
 * mobile-money wallet, and the payment is recorded against the invoice only when the provider
 * confirms it. The providers themselves are adapters registered in the API (see docs/PAYMENTS.md);
 * none ships with the product.
 */
import { z } from 'zod';
import { positiveMoneySchema } from './operations.js';
import { tzPhoneSchema } from './validation.js';

/** Wallet brands a provider adapter can collect from. */
export const MOBILE_WALLETS = ['MPESA', 'AIRTEL_MONEY', 'MIXX'] as const;
export type MobileWallet = (typeof MOBILE_WALLETS)[number];

export const PAYMENT_REQUEST_STATUSES = [
  'PENDING',
  'SUBMITTED',
  'SUCCEEDED',
  'FAILED',
  'EXPIRED',
  'CANCELLED',
] as const;
export type PaymentRequestStatus = (typeof PAYMENT_REQUEST_STATUSES)[number];

/** Requests still waiting for the customer or the provider. */
export const OPEN_PAYMENT_REQUEST_STATUSES: readonly PaymentRequestStatus[] = [
  'PENDING',
  'SUBMITTED',
];

/** Provider keys: lower-case letters, digits and underscores (e.g. `mpesa_tz`). */
export const paymentProviderKeySchema = z
  .string()
  .trim()
  .min(2)
  .max(40)
  .regex(/^[a-z][a-z0-9_]*$/, 'Choose a payment provider');

export const paymentRequestCreateSchema = z.object({
  invoiceId: z.string().trim().min(1, 'Select an invoice').max(40),
  provider: paymentProviderKeySchema,
  /** Optional when the provider serves one wallet only. */
  wallet: z.enum(MOBILE_WALLETS).optional(),
  /** A Tanzanian mobile number (mobile money needs a 6x or 7x number), stored in E.164. */
  msisdn: tzPhoneSchema.refine((v) => /^\+255[67]\d{8}$/.test(v), {
    message: 'Enter a Tanzanian mobile number',
  }),
  amount: positiveMoneySchema,
});
export type PaymentRequestCreateInput = z.input<typeof paymentRequestCreateSchema>;

export const paymentCollectionProviderDto = z.object({
  key: z.string(),
  displayName: z.string(),
  wallets: z.array(z.enum(MOBILE_WALLETS)),
  currencies: z.array(z.string()),
});
export type PaymentCollectionProviderDto = z.infer<typeof paymentCollectionProviderDto>;

export const paymentCollectionStatusDto = z.object({
  /** True only when every check below passes. */
  available: z.boolean(),
  /** The workspace's plan includes `mobileMoneyPayments`. */
  planIncludes: z.boolean(),
  /** The platform operators have payment collection switched on. */
  platformEnabled: z.boolean(),
  /** At least one provider adapter is registered and configured. */
  providerConfigured: z.boolean(),
  providers: z.array(paymentCollectionProviderDto),
});
export type PaymentCollectionStatusDto = z.infer<typeof paymentCollectionStatusDto>;

const ref = z.object({ id: z.string(), code: z.string(), name: z.string() });

export const paymentRequestDto = z.object({
  id: z.string(),
  status: z.enum(PAYMENT_REQUEST_STATUSES),
  provider: z.string(),
  providerName: z.string(),
  wallet: z.enum(MOBILE_WALLETS),
  msisdn: z.string(),
  amount: z.string(),
  currency: z.string(),
  externalId: z.string(),
  providerReference: z.string().nullable(),
  failureCode: z.string().nullable(),
  failureMessage: z.string().nullable(),
  invoice: z.object({ id: z.string(), invoiceNumber: z.string().nullable() }),
  customer: ref,
  requestedBy: z.object({ id: z.string(), name: z.string() }).nullable(),
  payment: z.object({ id: z.string(), receiptNumber: z.string() }).nullable(),
  expiresAt: z.string(),
  completedAt: z.string().nullable(),
  createdAt: z.string(),
  version: z.number().int(),
});
export type PaymentRequestDto = z.infer<typeof paymentRequestDto>;

export const invoicePaymentRequestsDto = z.object({
  data: z.array(paymentRequestDto),
  /** The customer's invoice contact phone (or the customer's phone), to prefill the form. */
  suggestedMsisdn: z.string().nullable(),
});
export type InvoicePaymentRequestsDto = z.infer<typeof invoicePaymentRequestsDto>;
