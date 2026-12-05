import { z } from 'zod';

/** Lowercase letters, digits and single hyphens; 3–40 chars. Used for workspace URLs. */
export const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, 'Must be at least 3 characters')
  .max(40, 'Must be at most 40 characters')
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use lowercase letters, numbers and hyphens only');

export const emailSchema = z.string().trim().toLowerCase().max(191).pipe(z.email());

export const PASSWORD_MIN_LENGTH = 10;

export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Must be at least ${PASSWORD_MIN_LENGTH} characters`)
  .max(128, 'Must be at most 128 characters')
  .regex(/[A-Za-z]/, 'Must contain a letter')
  .regex(/[0-9]/, 'Must contain a number');

/**
 * Tanzanian phone numbers. Accepts local (`0712 345 678`) and international (`+255 712 345 678`,
 * `255712345678`) forms and normalizes to E.164 (`+255712345678`).
 * Mobile prefixes start with 6 or 7; fixed lines (e.g. Zanzibar 024) start with 2.
 */
export function normalizeTanzanianPhone(input: string): string | null {
  const digits = input.replace(/[\s\-().]/g, '');
  let national: string | null = null;
  if (/^\+255\d{9}$/.test(digits)) national = digits.slice(4);
  else if (/^255\d{9}$/.test(digits)) national = digits.slice(3);
  else if (/^0\d{9}$/.test(digits)) national = digits.slice(1);
  if (!national || !/^[2-7]\d{8}$/.test(national)) return null;
  return `+255${national}`;
}

export const tzPhoneSchema = z
  .string()
  .trim()
  .transform((value, ctx) => {
    const normalized = normalizeTanzanianPhone(value);
    if (!normalized) {
      ctx.addIssue({ code: 'custom', message: 'Enter a valid Tanzanian phone number' });
      return z.NEVER;
    }
    return normalized;
  });

/** Formats an E.164 Tanzanian number for display: `+255 712 345 678`. */
export function formatTanzanianPhone(e164: string): string {
  const m = /^\+255(\d{3})(\d{3})(\d{3})$/.exec(e164);
  return m ? `+255 ${m[1]} ${m[2]} ${m[3]}` : e164;
}

export const SUPPORTED_CURRENCIES = ['TZS', 'USD'] as const;
export type Currency = (typeof SUPPORTED_CURRENCIES)[number];

export const SUPPORTED_LOCALES = ['en', 'sw'] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];

export const DATE_FORMATS = ['dd/MM/yyyy', 'MM/dd/yyyy', 'yyyy-MM-dd', 'd MMM yyyy'] as const;
export type DateFormat = (typeof DATE_FORMATS)[number];

export const DEFAULT_TIMEZONE = 'Africa/Dar_es_Salaam';

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export interface Paginated<T> {
  data: T[];
  meta: { page: number; pageSize: number; total: number; totalPages: number };
}
