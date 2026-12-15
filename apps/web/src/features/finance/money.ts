/**
 * Money helpers for the finance screens. Amounts travel as decimal strings with at most two
 * decimals; arithmetic happens in integer minor units (cents) so sums never drift.
 * Largest amount the API accepts is 12 integer digits, well inside Number.MAX_SAFE_INTEGER.
 */

const MONEY_RE = /^\d{1,12}(\.\d{1,2})?$/;

export function isMoney(value: string): boolean {
  return MONEY_RE.test(value.trim());
}

/** "1234.5" → 123450. Invalid input → null. */
export function toMinor(value: string | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const v = value.trim();
  if (!MONEY_RE.test(v)) return null;
  const [whole, frac = ''] = v.split('.');
  return Number(whole) * 100 + Number(frac.padEnd(2, '0'));
}

/** Like toMinor but for API values that are always valid (e.g. "1500.00"); invalid → 0. */
export function minor(value: string): number {
  return toMinor(value) ?? 0;
}

/** 123450 → "1234.50" */
export function fromMinor(value: number): string {
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(Math.round(value));
  const whole = Math.floor(abs / 100);
  const cents = String(abs % 100).padStart(2, '0');
  return `${sign}${whole}.${cents}`;
}

/** Value to put in an amount input: no trailing ".00". */
export function inputAmount(value: number): string {
  const s = fromMinor(value);
  return s.endsWith('.00') ? s.slice(0, -3) : s;
}

/** Calendar dates (YYYY-MM-DD) are shown at noon UTC so no timezone moves them a day. */
export function dateOnlyAsInstant(value: string | null | undefined): string | null {
  return value ? `${value}T12:00:00Z` : null;
}

/** Start or end of a local calendar day as an ISO instant (for datetime filters). */
export function dayBound(value: string, end: boolean): string | undefined {
  if (!value) return undefined;
  const d = new Date(`${value}T${end ? '23:59:59.999' : '00:00:00'}`);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

/** A Date as the value of an <input type="datetime-local"> in the browser's timezone. */
export function toDateTimeLocal(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const QUANTITY_RE = /^\d{1,8}(\.\d{1,3})?$/;

/** Divides by a power of ten, rounding half away from zero (as the API's ROUND_HALF_UP does). */
function divRound(value: bigint, divisor: bigint): bigint {
  return (value + divisor / 2n) / divisor;
}

/**
 * Quantity (up to 3 decimals) × unit price, in cents, rounded like the API. BigInt keeps the
 * product exact: thousandths of a unit times cents can pass Number.MAX_SAFE_INTEGER.
 * Invalid input → null.
 */
export function lineAmountMinor(quantity: string, unitPrice: string): number | null {
  const q = quantity.trim();
  const price = toMinor(unitPrice);
  if (!QUANTITY_RE.test(q) || price === null) return null;
  const [whole, frac = ''] = q.split('.');
  const thousandths = BigInt(whole!) * 1000n + BigInt(frac.padEnd(3, '0'));
  return Number(divRound(thousandths * BigInt(price), 1000n));
}

/** VAT in cents on an amount in cents at a rate such as "18.00", rounded like the API. */
export function taxMinor(amountMinor: number, ratePct: string): number {
  const rate = Math.round(Number(ratePct) * 100);
  if (!Number.isFinite(rate) || rate <= 0) return 0;
  return Number(divRound(BigInt(amountMinor) * BigInt(rate), 10000n));
}
