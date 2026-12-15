/**
 * Chart building blocks shared by the dashboard and the reports. Colours come from the theme's
 * CSS variables so charts follow light and dark mode; every chart also renders a visually hidden
 * data table for screen readers.
 */
import * as React from 'react';
import { cn } from '@/lib/utils';

export interface SrColumn<T> {
  label: string;
  value: (row: T) => React.ReactNode;
}

/** Visually hidden table that carries a chart's data for assistive technology. */
export function SrDataTable<T>({
  caption,
  columns,
  rows,
}: {
  caption: string;
  columns: SrColumn<T>[];
  rows: T[];
}) {
  return (
    <table className="sr-only">
      <caption>{caption}</caption>
      <thead>
        <tr>
          {columns.map((c) => (
            <th key={c.label} scope="col">
              {c.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i}>
            {columns.map((c) => (
              <td key={c.label}>{c.value(r)}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Legend rendered in HTML (wraps on small screens and reads naturally). */
export function ChartLegend({
  items,
  className,
}: {
  items: { label: string; color: string }[];
  className?: string;
}) {
  return (
    <ul className={cn('text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-xs', className)}>
      {items.map((i) => (
        <li key={i.label} className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm" style={{ background: i.color }} aria-hidden />
          {i.label}
        </li>
      ))}
    </ul>
  );
}

/** Wraps a chart: hidden from the accessibility tree (the data table stands in for it). */
export function ChartFrame({
  height = 240,
  children,
  className,
}: {
  height?: number;
  children: React.ReactNode;
  className?: string;
}) {
  // Hidden from assistive tech: each chart has an SrDataTable alternative. Charts set
  // accessibilityLayer={false} so nothing inside can take keyboard focus.
  return (
    <div className={cn('w-full', className)} style={{ height }} aria-hidden>
      {children}
    </div>
  );
}
