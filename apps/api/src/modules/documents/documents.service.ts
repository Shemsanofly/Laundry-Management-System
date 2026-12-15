import type { CustomerStatementDto } from '@linenflow/shared';
import PDFDocument from 'pdfkit';
import { notFound } from '../../lib/errors.js';
import { dec } from '../../lib/money.js';
import type { AuthContext } from '../../middleware/authenticate.js';
import { getCreditNote } from '../finance/credit-notes.service.js';
import { getInvoice, getPayment } from '../finance/finance.service.js';
import { getQuotation } from '../finance/quotations.service.js';
import { getOrder } from '../orders/orders.service.js';
import { stopSignatureImage } from '../scanning/labels.service.js';
import { pdfLocale, pdfText, type PdfText } from './pdf-text.js';

/**
 * PDF documents (invoice, credit note, quotation, statement, receipt, delivery note) rendered with the built-in Helvetica fonts.
 * These are commercial documents only: LinenFlow is not an EFD and the documents say so.
 * Labels are printed in the requesting user's language (see pdf-text.ts).
 */

type Doc = InstanceType<typeof PDFDocument>;

const MARGIN = 48;
const INK = '#0f172a';
const MUTED = '#64748b';
const RULE = '#cbd5e1';
const ACCENT = '#0d9488';

interface Letterhead {
  name: string;
  lines: string[];
  timezone: string;
  dateFormat: string;
  text: PdfText;
}

async function letterhead(auth: AuthContext): Promise<Letterhead> {
  const [tenant, user] = await Promise.all([
    auth.db.tenant.findFirst({ where: { id: auth.tenantId }, include: { settings: true } }),
    auth.db.user.findFirst({ where: { id: auth.userId }, select: { locale: true } }),
  ]);
  if (!tenant) throw notFound('Workspace');
  const lines = [
    tenant.legalName && tenant.legalName !== tenant.name ? tenant.legalName : null,
    [tenant.address, tenant.city].filter(Boolean).join(', ') || null,
    [tenant.phone, tenant.email].filter(Boolean).join(' · ') || null,
    [tenant.tin ? `TIN ${tenant.tin}` : null, tenant.vrn ? `VRN ${tenant.vrn}` : null]
      .filter(Boolean)
      .join(' · ') || null,
  ].filter((l): l is string => !!l);
  return {
    name: tenant.name,
    lines,
    timezone: tenant.settings?.timezone ?? 'Africa/Dar_es_Salaam',
    dateFormat: tenant.settings?.dateFormat ?? 'dd/MM/yyyy',
    text: pdfText(pdfLocale(user?.locale, tenant.settings?.locale)),
  };
}

/** Formats an instant (or a `yyyy-MM-dd` date) in the workspace's timezone and date format. */
function formatDate(value: string | null, lh: Letterhead): string {
  if (!value) return '—';
  const ymd =
    value.length === 10
      ? value
      : new Intl.DateTimeFormat('en-CA', {
          timeZone: lh.timezone,
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }).format(new Date(value));
  const [y, m, d] = ymd.split('-');
  switch (lh.dateFormat) {
    case 'MM/dd/yyyy':
      return `${m}/${d}/${y}`;
    case 'yyyy-MM-dd':
      return ymd;
    case 'd MMM yyyy':
      return `${Number(d)} ${lh.text.months[Number(m) - 1]} ${y}`;
    default:
      return `${d}/${m}/${y}`;
  }
}

/** Money with the currency's usual decimals: TZS has none, USD two. */
function formatMoney(amount: string, currency: string): string {
  const digits = currency === 'TZS' ? 0 : 2;
  const n = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(Number(amount));
  return `${currency} ${n}`;
}

function formatQty(quantity: string): string {
  const d = dec(quantity);
  return d.isInteger() ? d.toFixed(0) : d.toDecimalPlaces(3).toString();
}

function render(lh: Letterhead, build: (doc: Doc) => void): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: MARGIN, bufferPages: true });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    build(doc);
    footer(doc, lh.text);
    doc.end();
  });
}

function footer(doc: Doc, text: PdfText) {
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    // The footer sits inside the bottom margin; without lifting the margin pdfkit would move the
    // text onto a new, otherwise blank page.
    const bottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    const y = doc.page.height - MARGIN + 14;
    doc
      .font('Helvetica')
      .fontSize(7.5)
      .fillColor(MUTED)
      .text(text.footer, MARGIN, y, {
        width: doc.page.width - MARGIN * 2 - 60,
        lineBreak: false,
      })
      .text(text.page(i + 1, range.count), doc.page.width - MARGIN - 60, y, {
        width: 60,
        align: 'right',
        lineBreak: false,
      });
    doc.page.margins.bottom = bottom;
  }
}

function header(doc: Doc, lh: Letterhead, title: string, meta: [string, string][]) {
  const width = doc.page.width - MARGIN * 2;
  const top = MARGIN;
  doc
    .font('Helvetica-Bold')
    .fontSize(16)
    .fillColor(INK)
    .text(lh.name, MARGIN, top, { width: width * 0.55 });
  doc.font('Helvetica').fontSize(8.5).fillColor(MUTED);
  for (const line of lh.lines) doc.text(line, { width: width * 0.55 });
  const leftBottom = doc.y;

  const rightX = MARGIN + width * 0.58;
  const rightW = width * 0.42;
  doc
    .font('Helvetica-Bold')
    .fontSize(18)
    .fillColor(ACCENT)
    .text(title, rightX, top, { width: rightW, align: 'right' });
  doc.moveDown(0.3);
  for (const [label, value] of meta) {
    const y = doc.y;
    doc
      .font('Helvetica')
      .fontSize(8.5)
      .fillColor(MUTED)
      .text(label, rightX, y, { width: rightW * 0.45 });
    doc
      .font('Helvetica-Bold')
      .fillColor(INK)
      .text(value, rightX + rightW * 0.45, y, { width: rightW * 0.55, align: 'right' });
  }
  doc.y = Math.max(leftBottom, doc.y) + 16;
  rule(doc);
  doc.moveDown(0.8);
}

function rule(doc: Doc) {
  doc
    .moveTo(MARGIN, doc.y)
    .lineTo(doc.page.width - MARGIN, doc.y)
    .lineWidth(0.6)
    .strokeColor(RULE)
    .stroke();
}

function block(doc: Doc, label: string, lines: (string | null | undefined)[]) {
  doc
    .font('Helvetica-Bold')
    .fontSize(8)
    .fillColor(MUTED)
    .text(label.toUpperCase(), MARGIN, doc.y, { characterSpacing: 0.6 });
  doc.moveDown(0.2);
  const present = lines.filter((l): l is string => !!l);
  present.forEach((l, i) => {
    doc
      .font(i === 0 ? 'Helvetica-Bold' : 'Helvetica')
      .fontSize(9.5)
      .fillColor(INK)
      .text(l);
  });
  doc.moveDown(1);
}

interface Column {
  label: string;
  width: number;
  align?: 'left' | 'right' | 'center';
}

function table(doc: Doc, columns: Column[], rows: string[][]) {
  const total = doc.page.width - MARGIN * 2;
  const widths = columns.map((c) => c.width * total);
  const drawHeader = () => {
    let x = MARGIN;
    const y = doc.y;
    doc.font('Helvetica-Bold').fontSize(8).fillColor(MUTED);
    columns.forEach((c, i) => {
      doc.text(c.label.toUpperCase(), x + 4, y, {
        width: widths[i]! - 8,
        align: c.align ?? 'left',
      });
      x += widths[i]!;
    });
    doc.y = y + 14;
    rule(doc);
    doc.y += 4;
  };
  drawHeader();
  for (const row of rows) {
    doc.font('Helvetica').fontSize(9);
    const height = Math.max(
      ...row.map((cell, i) => doc.heightOfString(cell, { width: widths[i]! - 8 })),
    );
    if (doc.y + height > doc.page.height - MARGIN - 30) {
      doc.addPage();
      drawHeader();
    }
    const y = doc.y;
    let x = MARGIN;
    row.forEach((cell, i) => {
      doc
        .fillColor(INK)
        .text(cell, x + 4, y, { width: widths[i]! - 8, align: columns[i]!.align ?? 'left' });
      x += widths[i]!;
    });
    doc.y = y + height + 5;
  }
  rule(doc);
  doc.moveDown(0.6);
}

function totals(doc: Doc, rows: [string, string, boolean?][]) {
  const width = doc.page.width - MARGIN * 2;
  const x = MARGIN + width * 0.55;
  const w = width * 0.45;
  if (doc.y + rows.length * 16 > doc.page.height - MARGIN - 30) doc.addPage();
  for (const [label, value, strong] of rows) {
    const y = doc.y;
    doc
      .font(strong ? 'Helvetica-Bold' : 'Helvetica')
      .fontSize(strong ? 11 : 9.5)
      .fillColor(strong ? INK : MUTED);
    doc.text(label, x, y, { width: w * 0.5 });
    doc.fillColor(INK).text(value, x + w * 0.5, y, { width: w * 0.5 - 4, align: 'right' });
    doc.moveDown(0.35);
  }
  doc.moveDown(0.8);
}

function stamp(doc: Doc, text: string, color: string) {
  doc.save();
  doc.rotate(-24, { origin: [doc.page.width / 2, doc.page.height / 2] });
  doc
    .font('Helvetica-Bold')
    .fontSize(84)
    .fillColor(color)
    .fillOpacity(0.12)
    .text(text, 0, doc.page.height / 2 - 50, { width: doc.page.width, align: 'center' });
  doc.restore();
  doc.fillOpacity(1);
}

function safeName(s: string) {
  return s.replace(/[^A-Za-z0-9._-]+/g, '-');
}

export async function invoicePdf(auth: AuthContext, id: string) {
  const [inv, lh] = await Promise.all([getInvoice(auth, id), letterhead(auth)]);
  const T = lh.text;
  const title = inv.status === 'DRAFT' ? T.invoice.draftTitle : T.invoice.title;
  const buffer = await render(lh, (doc) => {
    if (inv.status === 'VOID') stamp(doc, T.void, '#dc2626');
    if (inv.status === 'DRAFT') stamp(doc, T.draft, MUTED);
    header(doc, lh, title, [
      [T.invoice.number, inv.invoiceNumber ?? T.invoice.notIssued],
      [T.invoice.issueDate, formatDate(inv.issueDate, lh)],
      [T.invoice.dueDate, formatDate(inv.dueDate, lh)],
      [T.invoice.currency, inv.currency],
    ]);
    block(doc, T.invoice.billTo, [
      inv.billingName ?? inv.customer.name,
      inv.billingAddress,
      inv.billingTin ? `TIN ${inv.billingTin}` : null,
      inv.billingVrn ? `VRN ${inv.billingVrn}` : null,
      T.customerCode(inv.customer.code),
    ]);
    table(
      doc,
      [
        { label: T.invoice.description, width: 0.52 },
        { label: T.invoice.qty, width: 0.12, align: 'right' },
        { label: T.invoice.unitPrice, width: 0.17, align: 'right' },
        { label: T.amount, width: 0.19, align: 'right' },
      ],
      inv.lines.map((l) => [
        l.description,
        `${formatQty(l.quantity)} ${l.unit}`,
        formatMoney(l.unitPrice, inv.currency),
        formatMoney(l.amount, inv.currency),
      ]),
    );
    const vat = dec(inv.vatRatePct);
    totals(doc, [
      [T.invoice.subtotal, formatMoney(inv.subtotal, inv.currency)],
      ...(vat.greaterThan(0)
        ? ([[T.invoice.vat(vat.toString()), formatMoney(inv.taxTotal, inv.currency)]] as [
            string,
            string,
          ][])
        : []),
      [T.invoice.total, formatMoney(inv.total, inv.currency), true],
      [T.invoice.paid, formatMoney(inv.amountPaid, inv.currency)],
      ...(dec(inv.amountCredited).greaterThan(0)
        ? ([[T.invoice.credited, formatMoney(inv.amountCredited, inv.currency)]] as [
            string,
            string,
          ][])
        : []),
      [T.invoice.balance, formatMoney(inv.balance, inv.currency), true],
    ]);
    if (inv.notes) block(doc, T.notes, [' ', inv.notes]);
    if (inv.status === 'VOID' && inv.voidReason)
      block(doc, T.invoice.voided, [' ', inv.voidReason]);
  });
  return { filename: `${safeName(inv.invoiceNumber ?? `draft-${inv.id}`)}.pdf`, buffer };
}

export async function creditNotePdf(auth: AuthContext, id: string) {
  const [cn, lh] = await Promise.all([getCreditNote(auth, id), letterhead(auth)]);
  const T = lh.text;
  const buffer = await render(lh, (doc) => {
    if (cn.status === 'VOID') stamp(doc, T.void, '#dc2626');
    header(doc, lh, T.creditNote.title, [
      [T.creditNote.number, cn.creditNoteNumber],
      [T.creditNote.issueDate, formatDate(cn.issueDate, lh)],
      [T.creditNote.invoiceNumber, cn.invoice.invoiceNumber ?? '—'],
      [T.creditNote.currency, cn.currency],
    ]);
    block(doc, T.creditNote.creditTo, [
      cn.billingName ?? cn.customer.name,
      cn.billingAddress,
      cn.billingTin ? `TIN ${cn.billingTin}` : null,
      cn.billingVrn ? `VRN ${cn.billingVrn}` : null,
      T.customerCode(cn.customer.code),
    ]);
    block(doc, T.creditNote.reason, [' ', cn.reason]);
    table(
      doc,
      [
        { label: T.invoice.description, width: 0.52 },
        { label: T.invoice.qty, width: 0.12, align: 'right' },
        { label: T.invoice.unitPrice, width: 0.17, align: 'right' },
        { label: T.amount, width: 0.19, align: 'right' },
      ],
      cn.lines.map((l) => [
        l.description,
        `${formatQty(l.quantity)} ${l.unit}`,
        formatMoney(l.unitPrice, cn.currency),
        formatMoney(l.amount, cn.currency),
      ]),
    );
    const vat = dec(cn.vatRatePct);
    totals(doc, [
      [T.invoice.subtotal, formatMoney(cn.subtotal, cn.currency)],
      ...(vat.greaterThan(0)
        ? ([[T.invoice.vat(vat.toString()), formatMoney(cn.taxTotal, cn.currency)]] as [
            string,
            string,
          ][])
        : []),
      [T.creditNote.totalCredit, formatMoney(cn.total, cn.currency), true],
    ]);
    if (cn.status === 'VOID' && cn.voidReason) block(doc, T.invoice.voided, [' ', cn.voidReason]);
  });
  return { filename: `${safeName(cn.creditNoteNumber)}.pdf`, buffer };
}

export async function quotationPdf(auth: AuthContext, id: string) {
  const [q, lh, customer] = await Promise.all([
    getQuotation(auth, id),
    letterhead(auth),
    auth.db.quotation
      .findFirst({ where: { id }, select: { customer: true } })
      .then((r) => r?.customer ?? null),
  ]);
  const T = lh.text;
  const Q = T.quotation;
  const m = (v: string) => formatMoney(v, q.currency);
  const buffer = await render(lh, (doc) => {
    if (q.status === 'DRAFT') stamp(doc, T.draft, MUTED);
    else if (q.expired) stamp(doc, Q.expired, MUTED);
    else if (Q.statuses[q.status]) {
      stamp(doc, Q.statuses[q.status]!, q.status === 'ACCEPTED' ? ACCENT : '#dc2626');
    }
    header(doc, lh, q.status === 'DRAFT' ? Q.draftTitle : Q.title, [
      [Q.number, q.quotationNumber ?? Q.notSent],
      [Q.issueDate, formatDate(q.issueDate, lh)],
      [Q.validUntil, formatDate(q.validUntil, lh)],
      [Q.currency, q.currency],
    ]);
    block(doc, Q.preparedFor, [
      q.customer.name,
      [customer?.billingAddress, customer?.city].filter(Boolean).join(', ') || null,
      customer?.tin ? `TIN ${customer.tin}` : null,
      customer?.vrn ? `VRN ${customer.vrn}` : null,
      T.customerCode(q.customer.code),
    ]);
    block(doc, Q.subject, [' ', q.title]);
    table(
      doc,
      [
        { label: T.invoice.description, width: 0.52 },
        { label: T.invoice.qty, width: 0.12, align: 'right' },
        { label: T.invoice.unitPrice, width: 0.17, align: 'right' },
        { label: T.amount, width: 0.19, align: 'right' },
      ],
      q.lines.map((l) => [
        l.description,
        `${formatQty(l.quantity)} ${Q.units[l.unit] ?? l.unit}`,
        m(l.unitPrice),
        m(l.amount),
      ]),
    );
    const vat = dec(q.vatRatePct);
    totals(doc, [
      [T.invoice.subtotal, m(q.subtotal)],
      ...(vat.greaterThan(0)
        ? ([[T.invoice.vat(vat.toString()), m(q.taxTotal)]] as [string, string][])
        : []),
      [Q.estimate, m(q.total), true],
    ]);
    if (q.notes) block(doc, Q.terms, [' ', q.notes]);
    doc
      .font('Helvetica')
      .fontSize(8.5)
      .fillColor(MUTED)
      .text(Q.disclaimer, MARGIN, doc.y, {
        width: doc.page.width - MARGIN * 2,
      });
  });
  return { filename: `${safeName(q.quotationNumber ?? `draft-quotation-${q.id}`)}.pdf`, buffer };
}

export async function statementPdf(auth: AuthContext, st: CustomerStatementDto) {
  const lh = await letterhead(auth);
  const T = lh.text;
  const S = T.statement;
  const m = (v: string) => formatMoney(v, st.currency);
  const d = (v: string | null) => formatDate(v, lh);
  const buffer = await render(lh, (doc) => {
    header(doc, lh, S.title, [
      [S.period, S.dateRange(d(st.from), d(st.to))],
      [S.currency, st.currency],
      [S.generated, d(st.generatedAt)],
    ]);
    block(doc, S.account, [
      st.customer.name,
      [st.customer.billingAddress, st.customer.city].filter(Boolean).join(', ') || null,
      st.customer.tin ? `TIN ${st.customer.tin}` : null,
      st.customer.vrn ? `VRN ${st.customer.vrn}` : null,
      T.customerCode(st.customer.code),
    ]);
    totals(doc, [
      [S.openingBalance, m(st.openingBalance)],
      [S.totalDebits, m(st.totalDebits)],
      [S.totalCredits, m(st.totalCredits)],
      [S.closingBalance, m(st.closingBalance), true],
    ]);
    const details = (e: CustomerStatementDto['entries'][number]) =>
      [
        S.entries[e.type] ?? e.type,
        e.relatedNumber ? S.against(e.relatedNumber) : null,
        e.dueDate && e.type === 'INVOICE' ? S.due(d(e.dueDate)) : null,
        e.method ? (T.receipt.methods[e.method] ?? e.method) : null,
        e.reference,
      ]
        .filter(Boolean)
        .join(' · ');
    table(
      doc,
      [
        { label: S.date, width: 0.12 },
        { label: S.document, width: 0.17 },
        { label: S.details, width: 0.29 },
        { label: S.debit, width: 0.14, align: 'right' },
        { label: S.credit, width: 0.14, align: 'right' },
        { label: S.balance, width: 0.14, align: 'right' },
      ],
      [
        [d(st.from), '', S.openingBalance, '', '', m(st.openingBalance)],
        ...st.entries.map((e) => [
          d(e.date),
          e.number,
          details(e),
          dec(e.debit).isZero() ? '' : m(e.debit),
          dec(e.credit).isZero() ? '' : m(e.credit),
          m(e.balance),
        ]),
        [d(st.to), '', S.closingBalance, '', '', m(st.closingBalance)],
      ],
    );
    if (!st.entries.length) block(doc, ' ', [' ', S.noEntries]);

    doc
      .font('Helvetica-Bold')
      .fontSize(10)
      .fillColor(INK)
      .text(S.openInvoices(d(st.asOf)), MARGIN, doc.y);
    doc.moveDown(0.5);
    if (st.openInvoices.length) {
      table(
        doc,
        [
          { label: S.invoice, width: 0.2 },
          { label: S.issued, width: 0.15 },
          { label: S.dueDate, width: 0.15 },
          { label: S.daysOverdue, width: 0.14, align: 'right' },
          { label: T.invoice.total, width: 0.18, align: 'right' },
          { label: S.balance, width: 0.18, align: 'right' },
        ],
        st.openInvoices.map((i) => [
          i.invoiceNumber,
          d(i.issueDate),
          d(i.dueDate),
          i.daysOverdue > 0 ? String(i.daysOverdue) : '—',
          m(i.total),
          m(i.balance),
        ]),
      );
    } else {
      block(doc, ' ', [' ', S.noOpenInvoices]);
    }
    const a = st.aging;
    table(
      doc,
      S.agingBuckets.map((label) => ({ label, width: 0.2, align: 'right' as const })),
      [[m(a.current), m(a.days1to30), m(a.days31to60), m(a.days61to90), m(a.over90)]],
    );
    if (dec(st.unapplied).greaterThan(0)) totals(doc, [[S.unapplied, m(st.unapplied)]]);
    doc
      .font('Helvetica')
      .fontSize(8.5)
      .fillColor(MUTED)
      .text(S.explanation, MARGIN, doc.y, {
        width: doc.page.width - MARGIN * 2,
      });
  });
  const name = `statement-${safeName(st.customer.code)}-${st.currency}-${st.to}.pdf`;
  return { filename: name, buffer };
}

export async function receiptPdf(auth: AuthContext, id: string) {
  const [p, lh] = await Promise.all([getPayment(auth, id), letterhead(auth)]);
  const T = lh.text;
  const buffer = await render(lh, (doc) => {
    if (p.status === 'VOID') stamp(doc, T.void, '#dc2626');
    header(doc, lh, T.receipt.title, [
      [T.receipt.number, p.receiptNumber],
      [T.receipt.date, formatDate(p.receivedAt, lh)],
      [T.receipt.method, T.receipt.methods[p.method] ?? p.method],
      ...(p.reference ? ([[T.receipt.reference, p.reference]] as [string, string][]) : []),
    ]);
    block(doc, T.receipt.receivedFrom, [p.customer.name, T.customerCode(p.customer.code)]);
    totals(doc, [[T.receipt.amountReceived, formatMoney(p.amount, p.currency), true]]);
    if (p.allocations.length) {
      table(
        doc,
        [
          { label: T.receipt.appliedTo, width: 0.7 },
          { label: T.amount, width: 0.3, align: 'right' },
        ],
        p.allocations.map((a) => [a.invoiceNumber ?? '—', formatMoney(a.amount, p.currency)]),
      );
    }
    if (dec(p.unapplied).greaterThan(0)) {
      totals(doc, [[T.receipt.unapplied, formatMoney(p.unapplied, p.currency)]]);
    }
    if (p.notes) block(doc, T.notes, [' ', p.notes]);
  });
  return { filename: `${safeName(p.receiptNumber)}.pdf`, buffer };
}

export async function deliveryNotePdf(auth: AuthContext, orderId: string) {
  const [o, lh] = await Promise.all([getOrder(auth, orderId), letterhead(auth)]);
  const location = o.location
    ? await auth.db.customerLocation.findFirst({ where: { id: o.location.id } })
    : null;
  const lastDelivery = [...o.stops]
    .reverse()
    .find((s) => s.type === 'DELIVERY' && s.status === 'COMPLETED');
  const signature = lastDelivery?.signatureUrl
    ? await stopSignatureImage(auth, lastDelivery.id)
    : null;
  const T = lh.text;
  const D = T.deliveryNote;
  const buffer = await render(lh, (doc) => {
    header(doc, lh, D.title, [
      [D.orderNumber, o.orderNumber],
      [D.orderDate, formatDate(o.createdAt, lh)],
      [D.delivered, formatDate(o.deliveredAt, lh)],
      ...(o.customerReference
        ? ([[D.yourReference, o.customerReference]] as [string, string][])
        : []),
    ]);
    block(doc, D.deliverTo, [
      o.customer.name,
      location?.name,
      location ? [location.address, location.city].filter(Boolean).join(', ') : null,
      location?.contactName ? T.attention(location.contactName) : null,
    ]);
    table(
      doc,
      [
        { label: D.item, width: 0.46 },
        { label: D.collected, width: 0.18, align: 'right' },
        { label: D.received, width: 0.18, align: 'right' },
        { label: D.deliveredQty, width: 0.18, align: 'right' },
      ],
      o.items.map((i) => [
        `${i.linenCategory.name} · ${i.service.name}`,
        i.qtyCollected?.toString() ?? '—',
        i.qtyReceived?.toString() ?? '—',
        i.qtyDelivered?.toString() ?? '—',
      ]),
    );
    const open = o.discrepancies.filter((d) => d.status === 'OPEN');
    if (open.length) {
      block(doc, D.openDiscrepancies, [
        ' ',
        ...open.map(
          (d) =>
            `${D.discrepancyTypes[d.type] ?? d.type}: ${d.quantity} × ${d.item?.label ?? D.itemFallback}`,
        ),
      ]);
    }
    doc.moveDown(1.5);
    const width = doc.page.width - MARGIN * 2;
    const y = Math.min(doc.y + 30, doc.page.height - MARGIN - 70);
    for (const [i, label] of [D.receivedBy, D.deliveredBy].entries()) {
      const x = MARGIN + i * (width / 2 + 10);
      doc
        .moveTo(x, y)
        .lineTo(x + width / 2 - 10, y)
        .lineWidth(0.6)
        .strokeColor(INK)
        .stroke();
      doc
        .font('Helvetica')
        .fontSize(8)
        .fillColor(MUTED)
        .text(label, x, y + 4);
    }
    if (lastDelivery?.recipientName) {
      doc
        .font('Helvetica')
        .fontSize(9)
        .fillColor(INK)
        .text(T.recordedRecipient(lastDelivery.recipientName), MARGIN, y + 24);
    }
    if (signature) {
      // The signature the recipient drew on the driver's phone.
      doc.image(signature, MARGIN, y + 38, { fit: [(doc.page.width - MARGIN * 2) / 2 - 10, 56] });
    }
  });
  return { filename: `${safeName(o.orderNumber)}-delivery-note.pdf`, buffer };
}
