/**
 * Texts of customer messages, in English and Kiswahili.
 *
 * SMS: the body below, kept to one 160-character GSM-7 segment where the laundry name allows (no
 * links, no characters outside GSM-7). WhatsApp: a template approved in Meta Business Manager,
 * named per event (default `linenflow_<event>`, overridable with WHATSAPP_TEMPLATES) and filled
 * with the same values as positional body parameters, in the order of TEMPLATE_PARAMS.
 */
import type { CustomerMessageEvent, MessageLocale } from '@linenflow/shared';
import { env } from '../../config/env.js';
import { logger } from '../../lib/logger.js';

export interface MessageValues {
  /** The laundry's (workspace's) name. */
  laundry: string;
  order?: string;
  invoice?: string;
  /** Amount with currency, e.g. `TZS 150,000`. */
  amount?: string;
  /** dd/MM/yyyy. */
  date?: string;
}

type Render = (v: Required<Pick<MessageValues, 'laundry'>> & MessageValues) => string;

const TEXTS: Record<MessageLocale, Record<CustomerMessageEvent, Render>> = {
  en: {
    'collection.scheduled': (v) =>
      `${v.laundry}: collection of your linen (order ${v.order}) is scheduled for ${v.date}.`,
    'order.received': (v) =>
      `${v.laundry}: we have received your order ${v.order}. We will let you know when it is ready.`,
    'order.ready': (v) => `${v.laundry}: order ${v.order} is clean, packed and ready for delivery.`,
    'order.out_for_delivery': (v) => `${v.laundry}: order ${v.order} is out for delivery today.`,
    'order.delivered': (v) =>
      `${v.laundry}: order ${v.order} has been delivered. Please check the counts. Thank you!`,
    'invoice.issued': (v) =>
      `${v.laundry}: invoice ${v.invoice} for ${v.amount} has been issued${v.date ? `, due ${v.date}` : ''}.`,
    'invoice.overdue': (v) =>
      `${v.laundry}: invoice ${v.invoice} (${v.amount} outstanding) was due on ${v.date}. Please arrange payment.`,
  },
  sw: {
    'collection.scheduled': (v) =>
      `${v.laundry}: ukusanyaji wa nguo zako (oda ${v.order}) umepangwa tarehe ${v.date}.`,
    'order.received': (v) =>
      `${v.laundry}: tumepokea oda yako ${v.order}. Tutakujulisha ikiwa tayari.`,
    'order.ready': (v) =>
      `${v.laundry}: oda ${v.order} imesafishwa, imefungwa na iko tayari kuletwa.`,
    'order.out_for_delivery': (v) => `${v.laundry}: oda ${v.order} iko njiani kukufikia leo.`,
    'order.delivered': (v) =>
      `${v.laundry}: oda ${v.order} imefikishwa. Tafadhali hakiki idadi. Asante!`,
    'invoice.issued': (v) =>
      `${v.laundry}: ankara ${v.invoice} ya ${v.amount} imetolewa${v.date ? `, inalipwa ifikapo ${v.date}` : ''}.`,
    'invoice.overdue': (v) =>
      `${v.laundry}: ankara ${v.invoice} (deni ${v.amount}) ilipaswa kulipwa tarehe ${v.date}. Tafadhali lipa.`,
  },
};

/** Positional WhatsApp template parameters ({{1}}, {{2}} …) per event. */
export const TEMPLATE_PARAMS: Record<CustomerMessageEvent, (keyof MessageValues)[]> = {
  'collection.scheduled': ['laundry', 'order', 'date'],
  'order.received': ['laundry', 'order'],
  'order.ready': ['laundry', 'order'],
  'order.out_for_delivery': ['laundry', 'order'],
  'order.delivered': ['laundry', 'order'],
  'invoice.issued': ['laundry', 'invoice', 'amount', 'date'],
  'invoice.overdue': ['laundry', 'invoice', 'amount', 'date'],
};

/** The laundry name as shown in a message: short enough to keep an SMS in one segment. */
export function shortName(name: string): string {
  const clean = name.replace(/[^\x20-\x7E]/g, '').trim() || name.trim();
  return clean.length > 30 ? `${clean.slice(0, 29).trimEnd()}.` : clean;
}

export function renderSms(
  event: CustomerMessageEvent,
  locale: MessageLocale,
  values: MessageValues,
): string {
  return TEXTS[locale][event]({ ...values, laundry: shortName(values.laundry) });
}

/** Default template name for an event: `linenflow_order_ready`, … */
export function defaultTemplateName(event: CustomerMessageEvent): string {
  return `linenflow_${event.replace(/\./g, '_')}`;
}

let overrides: Record<string, string> | null = null;

function templateOverrides(): Record<string, string> {
  if (overrides) return overrides;
  overrides = {};
  if (env.WHATSAPP_TEMPLATES) {
    try {
      const parsed = JSON.parse(env.WHATSAPP_TEMPLATES) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          if (typeof v === 'string' && /^[a-z0-9_]{1,120}$/.test(v)) overrides[k] = v;
        }
      }
    } catch {
      logger.warn('WHATSAPP_TEMPLATES is not valid JSON; using the default template names');
    }
  }
  return overrides;
}

export function whatsappTemplate(
  event: CustomerMessageEvent,
  locale: MessageLocale,
  values: MessageValues,
): { name: string; language: string; params: string[] } {
  const v = { ...values, laundry: shortName(values.laundry) };
  return {
    name: templateOverrides()[event] ?? defaultTemplateName(event),
    language: locale,
    // WhatsApp rejects empty parameters; a missing value becomes a dash.
    params: TEMPLATE_PARAMS[event].map((k) => (v[k] ? String(v[k]) : '-')),
  };
}

/** `2026-12-14` / Date → `14/12/2026`. */
export function displayDate(value: Date | string | null | undefined): string | undefined {
  if (!value) return undefined;
  const iso = typeof value === 'string' ? value : value.toISOString();
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}

/** `TZS`, 150000.5 → `TZS 150,000.50`; whole amounts lose the decimals. */
export function displayAmount(
  currency: string,
  value: { toFixed(digits: number): string },
): string {
  const [int, dec] = value.toFixed(2).split('.');
  const grouped = int!.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${currency} ${dec === '00' ? grouped : `${grouped}.${dec}`}`;
}
