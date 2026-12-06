import { Prisma } from '@prisma/client';

export const Decimal = Prisma.Decimal;
export type Decimal = Prisma.Decimal;

export const ZERO = new Prisma.Decimal(0);

export function dec(value: Prisma.Decimal.Value | null | undefined): Prisma.Decimal {
  return new Prisma.Decimal(value ?? 0);
}

/** Rounds half away from zero to 2 decimal places (money). */
export function round2(value: Prisma.Decimal): Prisma.Decimal {
  return value.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

/** Wire format for money: fixed 2 decimals. */
export function money(value: Prisma.Decimal.Value | null | undefined): string {
  return dec(value).toFixed(2);
}

export function moneyOrNull(value: Prisma.Decimal.Value | null | undefined): string | null {
  return value === null || value === undefined ? null : dec(value).toFixed(2);
}

export function weightOrNull(value: Prisma.Decimal.Value | null | undefined): string | null {
  return value === null || value === undefined ? null : dec(value).toFixed(3);
}

export function sum(values: Prisma.Decimal.Value[]): Prisma.Decimal {
  return values.reduce<Prisma.Decimal>((acc, v) => acc.plus(dec(v)), ZERO);
}
