import { formatTanzanianPhone, type PaymentRequestDto } from '@linenflow/shared';

/** Codes LinenFlow itself sets; a provider's own codes are shown as they come. */
const KNOWN_FAILURES = ['INITIATE_NO_ANSWER', 'AMOUNT_MISMATCH', 'PROVIDER_FAILED', 'REJECTED'];

/** Why a request failed or needs attention, in the reader's language. */
export function failureText(
  t: (key: string, opts?: Record<string, unknown>) => string,
  r: Pick<PaymentRequestDto, 'failureCode'>,
): string | null {
  if (!r.failureCode) return null;
  return KNOWN_FAILURES.includes(r.failureCode)
    ? t(`paymentRequests.failure.${r.failureCode}`)
    : t('paymentRequests.failure.provider', { code: r.failureCode });
}

/** `+255712345678` → `+255 712 345 678`. */
export function displayPhone(msisdn: string): string {
  return formatTanzanianPhone(msisdn);
}
