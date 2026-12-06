/**
 * Request schemas shared by the API (validation) and the web app (form validation).
 * Keeping them in one place guarantees the UI and API agree on every rule.
 */
import { z } from 'zod';
import { ALL_PERMISSIONS, type PermissionKey } from './permissions.js';
import {
  DATE_FORMATS,
  SUPPORTED_CURRENCIES,
  SUPPORTED_LOCALES,
  emailSchema,
  passwordSchema,
  slugSchema,
  tzPhoneSchema,
} from './validation.js';

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();

export const loginSchema = z.object({
  workspace: slugSchema,
  email: emailSchema,
  password: z.string().min(1, 'Password is required').max(128),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const twoFactorLoginSchema = z.object({
  challengeToken: z.string().min(1),
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Enter the 6-digit code'),
});
export type TwoFactorLoginInput = z.infer<typeof twoFactorLoginSchema>;

export const signupSchema = z.object({
  companyName: z.string().trim().min(2).max(120),
  workspace: slugSchema,
  ownerName: z.string().trim().min(2).max(120),
  email: emailSchema,
  phone: tzPhoneSchema.optional(),
  password: passwordSchema,
});
export type SignupInput = z.infer<typeof signupSchema>;

export const forgotPasswordSchema = z.object({
  workspace: slugSchema,
  email: emailSchema,
});
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;

export const resetPasswordSchema = z.object({
  token: z.string().min(20).max(200),
  password: passwordSchema,
});
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: passwordSchema,
});
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

export const twoFactorCodeSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Enter the 6-digit code'),
});

export const twoFactorDisableSchema = z.object({
  password: z.string().min(1).max(128),
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Enter the 6-digit code'),
});

export const permissionKeySchema = z
  .string()
  .refine((v): v is PermissionKey => (ALL_PERMISSIONS as readonly string[]).includes(v), {
    message: 'Unknown permission',
  });

export const roleCreateSchema = z.object({
  name: z.string().trim().min(2).max(80),
  description: optionalText(255),
  audience: z.enum(['STAFF', 'CUSTOMER']).default('STAFF'),
  permissions: z.array(permissionKeySchema).max(500).default([]),
});
export type RoleCreateInput = z.input<typeof roleCreateSchema>;

export const roleUpdateSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  description: optionalText(255),
  permissions: z.array(permissionKeySchema).max(500).optional(),
});
export type RoleUpdateInput = z.input<typeof roleUpdateSchema>;

export const branchCreateSchema = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .min(2)
    .max(12)
    .regex(/^[A-Z0-9-]+$/, 'Use letters, numbers and hyphens'),
  name: z.string().trim().min(2).max(120),
  address: optionalText(255),
  city: optionalText(80),
  phone: tzPhoneSchema.nullable().optional(),
  email: emailSchema.nullable().optional(),
  isActive: z.boolean().default(true),
  /** Daily washing target in kg, shown on the production board. */
  dailyTargetKg: z
    .string()
    .trim()
    .regex(/^\d{1,6}(\.\d{1,2})?$/, 'Enter kilograms with up to 2 decimal places')
    .nullable()
    .optional(),
});
export type BranchCreateInput = z.input<typeof branchCreateSchema>;
export const branchUpdateSchema = branchCreateSchema.partial();
export type BranchUpdateInput = z.input<typeof branchUpdateSchema>;

export const userCreateSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: emailSchema,
  phone: tzPhoneSchema.nullable().optional(),
  jobTitle: optionalText(80),
  roleId: z.string().min(1),
  branchIds: z.array(z.string().min(1)).max(100).default([]),
  password: passwordSchema,
  locale: z.enum(SUPPORTED_LOCALES).optional(),
});
export type UserCreateInput = z.input<typeof userCreateSchema>;

export const userUpdateSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  phone: tzPhoneSchema.nullable().optional(),
  jobTitle: optionalText(80),
  roleId: z.string().min(1).optional(),
  branchIds: z.array(z.string().min(1)).max(100).optional(),
  status: z.enum(['ACTIVE', 'DISABLED']).optional(),
});
export type UserUpdateInput = z.input<typeof userUpdateSchema>;

export const adminResetPasswordSchema = z.object({ password: passwordSchema });

export const profileUpdateSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  phone: tzPhoneSchema.nullable().optional(),
  locale: z.enum(SUPPORTED_LOCALES).optional(),
});
export type ProfileUpdateInput = z.input<typeof profileUpdateSchema>;

export const tenantProfileUpdateSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  legalName: optionalText(160),
  tin: optionalText(32),
  vrn: optionalText(32),
  email: emailSchema.nullable().optional(),
  phone: tzPhoneSchema.nullable().optional(),
  address: optionalText(255),
  city: optionalText(80),
  country: z.string().trim().length(2).toUpperCase().optional(),
  website: z
    .union([z.literal(''), z.url().max(191)])
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional(),
  brandColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, 'Use a hex colour such as #0D9488')
    .nullable()
    .optional(),
});
export type TenantProfileUpdateInput = z.input<typeof tenantProfileUpdateSchema>;

const tariffSchema = z
  .string()
  .trim()
  .regex(/^\d{1,8}(\.\d{1,2})?$/, 'Enter an amount with up to 2 decimal places');

export const tenantSettingsUpdateSchema = z.object({
  defaultCurrency: z.enum(SUPPORTED_CURRENCIES).optional(),
  timezone: z.string().min(3).max(64).optional(),
  locale: z.enum(SUPPORTED_LOCALES).optional(),
  dateFormat: z.enum(DATE_FORMATS).optional(),
  vatEnabled: z.boolean().optional(),
  vatRatePercent: z.coerce.number().min(0).max(100).optional(),
  invoicePrefix: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2,6}$/, '2–6 letters')
    .optional(),
  orderPrefix: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2,6}$/, '2–6 letters')
    .optional(),
  sessionTimeoutMinutes: z.coerce.number().int().min(15).max(1440).optional(),
  /** Utility tariffs in TZS, used only for estimated batch energy and water costs. */
  electricityTariffPerKwh: tariffSchema.nullable().optional(),
  waterTariffPerM3: tariffSchema.nullable().optional(),
});
export type TenantSettingsUpdateInput = z.input<typeof tenantSettingsUpdateSchema>;
