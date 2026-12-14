import { describe, expect, it } from 'vitest';
import { redactPayload } from '../src/modules/payment-collection/redact.js';

describe('provider callback redaction', () => {
  it('masks phone numbers in fields, free text and plain numbers', () => {
    const out = JSON.stringify(
      redactPayload({
        msisdn: '+255712345678',
        PartyA: 255712345679,
        note: 'paid from 0712 345 670',
        amount: 15000,
      }),
    );
    expect(out).not.toMatch(/712345678|712345679|345 670/);
    expect(out).toContain('"amount":15000');
  });

  it('redacts Name/Value pairs by the pair name', () => {
    const out = redactPayload({
      CallbackMetadata: {
        Item: [
          { Name: 'Amount', Value: 15000 },
          { Name: 'PhoneNumber', Value: 255712345678 },
          { Name: 'FirstName', Value: 'Asha' },
          { Name: 'MpesaReceiptNumber', Value: 'QK7XYZ' },
        ],
      },
    }) as { CallbackMetadata: { Item: { Name: string; Value: unknown }[] } };
    const items = Object.fromEntries(out.CallbackMetadata.Item.map((i) => [i.Name, i.Value]));
    expect(items.Amount).toBe(15000);
    expect(String(items.PhoneNumber)).not.toContain('712345678');
    expect(items.FirstName).toBe('[REDACTED]');
    expect(items.MpesaReceiptNumber).toBe('QK7XYZ');
  });

  it('removes credentials and payer names', () => {
    const out = redactPayload({ api_key: 'k', payer_name: 'Asha Juma', signature: 's' });
    expect(out).toEqual({
      api_key: '[REDACTED]',
      payer_name: '[REDACTED]',
      signature: '[REDACTED]',
    });
  });
});
