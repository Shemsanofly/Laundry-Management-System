import type { Response } from 'express';

/** Neutralises spreadsheet formula injection and quotes CSV cells. */
export function csvCell(value: unknown): string {
  let s =
    value === null || value === undefined
      ? ''
      : typeof value === 'string'
        ? value
        : typeof value === 'number' || typeof value === 'boolean'
          ? String(value)
          : JSON.stringify(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

/** Sends a UTF-8 CSV (with BOM so spreadsheet apps detect the encoding) as a download. */
export function sendCsv(res: Response, filename: string, header: string[], rows: unknown[][]) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(
    '﻿' +
      [header.map(csvCell).join(','), ...rows.map((r) => r.map(csvCell).join(','))].join('\r\n'),
  );
}
