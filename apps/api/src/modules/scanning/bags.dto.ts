import type { OrderBagDto } from '@linenflow/shared';

export function toBagDto(b: {
  id: string;
  code: string;
  sequence: number;
  label: string | null;
  pieceCount: number | null;
  lastCheckpoint: OrderBagDto['lastCheckpoint'];
  lastScannedAt: Date | null;
}): OrderBagDto {
  return {
    id: b.id,
    code: b.code,
    sequence: b.sequence,
    label: b.label,
    pieceCount: b.pieceCount,
    lastCheckpoint: b.lastCheckpoint,
    lastScannedAt: b.lastScannedAt?.toISOString() ?? null,
  };
}
