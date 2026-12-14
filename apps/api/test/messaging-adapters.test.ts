/**
 * SMS (Africa's Talking) and WhatsApp (Cloud API) adapters: the HTTP requests they build, how they
 * read provider answers, and that credentials and phone numbers never reach logs or errors.
 * `fetch` is stubbed: nothing here talks to a real provider.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  AFRICASTALKING_URLS,
  AfricasTalkingSmsAdapter,
} from '../src/integrations/messaging/africastalking.js';
import {
  ChannelSendError,
  redactPhoneNumbers,
  UnconfiguredAdapter,
  type FetchLike,
} from '../src/integrations/messaging/channel.js';
import { channelAdapter } from '../src/integrations/messaging/registry.js';
import { WhatsAppCloudAdapter } from '../src/integrations/messaging/whatsapp-cloud.js';
import {
  renderSms,
  whatsappTemplate,
  defaultTemplateName,
} from '../src/modules/messaging/templates.js';
import { CUSTOMER_MESSAGE_EVENTS } from '@linenflow/shared';

const AT_KEY = 'atsk_test_secret_key_0123456789';
const WA_TOKEN = 'EAAG-test-access-token-0123456789';

function stubFetch(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn: FetchLike = async (url, init) => {
    calls.push({ url, init });
    return new Response(body === undefined ? '' : JSON.stringify(body), { status });
  };
  return { fn, calls };
}

const atOk = {
  SMSMessageData: {
    Message: 'Sent to 1/1 Total Cost: TZS 20.0000',
    Recipients: [
      {
        statusCode: 101,
        number: '+255712345678',
        status: 'Success',
        cost: 'TZS 20.0000',
        messageId: 'ATXid_abc123',
      },
    ],
  },
};

function atAdapter(fetchImpl: FetchLike, environment: 'sandbox' | 'production' = 'sandbox') {
  return new AfricasTalkingSmsAdapter(
    { username: 'sandbox', apiKey: AT_KEY, senderId: 'LINENFLOW', environment },
    fetchImpl,
  );
}

async function sendError(p: Promise<unknown>): Promise<ChannelSendError> {
  try {
    await p;
  } catch (err) {
    expect(err).toBeInstanceOf(ChannelSendError);
    return err as ChannelSendError;
  }
  throw new Error('expected the send to fail');
}

describe("Africa's Talking SMS adapter", () => {
  it('posts a form-encoded request with the apiKey header to the sandbox URL', async () => {
    const stub = stubFetch(201, atOk);
    const result = await atAdapter(stub.fn).send({ to: '+255712345678', body: 'Hello there' });
    expect(result).toEqual({ providerMessageId: 'ATXid_abc123' });
    expect(stub.calls).toHaveLength(1);
    const { url, init } = stub.calls[0]!;
    expect(url).toBe('https://api.sandbox.africastalking.com/version1/messaging');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({
      apiKey: AT_KEY,
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    });
    const form = new URLSearchParams(String(init.body));
    expect(Object.fromEntries(form)).toEqual({
      username: 'sandbox',
      to: '+255712345678',
      message: 'Hello there',
      from: 'LINENFLOW',
    });
    // The key travels only in the header.
    expect(String(init.body)).not.toContain(AT_KEY);
  });

  it('uses the production URL in production', async () => {
    const stub = stubFetch(201, atOk);
    await atAdapter(stub.fn, 'production').send({ to: '+255712345678', body: 'x' });
    expect(stub.calls[0]!.url).toBe(AFRICASTALKING_URLS.production);
    expect(AFRICASTALKING_URLS.production).toBe(
      'https://api.africastalking.com/version1/messaging',
    );
  });

  it('treats a rejected number as permanent and provider trouble as retryable', async () => {
    const invalid = stubFetch(201, {
      SMSMessageData: {
        Message: 'Sent to 0/1',
        Recipients: [{ statusCode: 403, number: '+255712345678', status: 'InvalidPhoneNumber' }],
      },
    });
    const e1 = await sendError(atAdapter(invalid.fn).send({ to: '+255712345678', body: 'x' }));
    expect(e1.retryable).toBe(false);
    expect(e1.providerCode).toBe('403');

    const gateway = stubFetch(201, {
      SMSMessageData: { Recipients: [{ statusCode: 501, status: 'GatewayError' }] },
    });
    expect(
      (await sendError(atAdapter(gateway.fn).send({ to: '+255712345678', body: 'x' }))).retryable,
    ).toBe(true);

    const unauthorized = stubFetch(401, { error: 'bad key' });
    expect(
      (await sendError(atAdapter(unauthorized.fn).send({ to: '+255712345678', body: 'x' })))
        .retryable,
    ).toBe(false);

    const down = stubFetch(503, undefined);
    expect(
      (await sendError(atAdapter(down.fn).send({ to: '+255712345678', body: 'x' }))).retryable,
    ).toBe(true);

    const offline: FetchLike = async () => {
      throw new TypeError('fetch failed');
    };
    const e5 = await sendError(atAdapter(offline).send({ to: '+255712345678', body: 'x' }));
    expect(e5.retryable).toBe(true);
    expect(e5.providerCode).toBe('NETWORK');
  });

  it('never puts the key or the full number in an error', async () => {
    const stub = stubFetch(201, {
      SMSMessageData: { Message: 'Invalid number +255712345678', Recipients: [] },
    });
    const err = await sendError(atAdapter(stub.fn).send({ to: '+255712345678', body: 'x' }));
    expect(err.message).not.toContain(AT_KEY);
    expect(err.message).not.toContain('255712345678');
    expect(err.message).toContain('+2557*****678');
  });
});

describe('WhatsApp Cloud API adapter', () => {
  const adapter = (fetchImpl: FetchLike) =>
    new WhatsAppCloudAdapter(
      { phoneNumberId: '1234567890', accessToken: WA_TOKEN, apiVersion: 'v21.0' },
      fetchImpl,
    );
  const template = { name: 'linenflow_order_ready', language: 'sw', params: ['Safi', 'ORD-1'] };

  it('sends an approved template with body parameters', async () => {
    const stub = stubFetch(200, {
      messaging_product: 'whatsapp',
      contacts: [{ input: '255712345678', wa_id: '255712345678' }],
      messages: [{ id: 'wamid.HBgM' }],
    });
    const result = await adapter(stub.fn).send({ to: '+255712345678', body: 'preview', template });
    expect(result).toEqual({ providerMessageId: 'wamid.HBgM' });
    const { url, init } = stub.calls[0]!;
    expect(url).toBe('https://graph.facebook.com/v21.0/1234567890/messages');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({
      Authorization: `Bearer ${WA_TOKEN}`,
      'Content-Type': 'application/json',
    });
    expect(JSON.parse(String(init.body))).toEqual({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: '255712345678',
      type: 'template',
      template: {
        name: 'linenflow_order_ready',
        language: { code: 'sw' },
        components: [
          {
            type: 'body',
            parameters: [
              { type: 'text', text: 'Safi' },
              { type: 'text', text: 'ORD-1' },
            ],
          },
        ],
      },
    });
    expect(String(init.body)).not.toContain(WA_TOKEN);
  });

  it('refuses free text: business-initiated messages need a template', async () => {
    const stub = stubFetch(200, {});
    const err = await sendError(adapter(stub.fn).send({ to: '+255712345678', body: 'hi' }));
    expect(err.retryable).toBe(false);
    expect(stub.calls).toHaveLength(0);
  });

  it('classifies Graph API errors', async () => {
    const missing = stubFetch(404, {
      error: { message: 'Template name does not exist in the translation', code: 132001 },
    });
    const e1 = await sendError(
      adapter(missing.fn).send({ to: '+255712345678', body: 'x', template }),
    );
    expect(e1.retryable).toBe(false);
    expect(e1.providerCode).toBe('132001');

    const throttled = stubFetch(400, { error: { message: 'Rate limit hit', code: 130429 } });
    expect(
      (await sendError(adapter(throttled.fn).send({ to: '+255712345678', body: 'x', template })))
        .retryable,
    ).toBe(true);

    const expired = stubFetch(401, { error: { message: 'Session has expired', code: 190 } });
    const e3 = await sendError(
      adapter(expired.fn).send({ to: '+255712345678', body: 'x', template }),
    );
    expect(e3.retryable).toBe(false);
    expect(e3.message).not.toContain(WA_TOKEN);
  });
});

describe('registry and templates', () => {
  it('leaves channels without credentials unconfigured, and they refuse to send', async () => {
    // The test environment sets no provider credentials.
    for (const channel of ['SMS', 'WHATSAPP'] as const) {
      const a = channelAdapter(channel);
      expect(a.configured).toBe(false);
      expect(a).toBeInstanceOf(UnconfiguredAdapter);
      await expect(a.send({ to: '+255712345678', body: 'x' })).rejects.toBeInstanceOf(
        ChannelSendError,
      );
    }
  });

  it('writes every event in English and Kiswahili within one SMS for a normal name', () => {
    const values = {
      laundry: 'Zanzibar Linen Services Limited Company',
      order: 'ORD-2026-000123',
      invoice: 'INV-2026-000045',
      amount: 'TZS 1,250,000',
      date: '14/12/2026',
    };
    for (const event of CUSTOMER_MESSAGE_EVENTS) {
      for (const locale of ['en', 'sw'] as const) {
        const text = renderSms(event, locale, values);
        expect(text.length).toBeLessThanOrEqual(160);
        expect(text).toMatch(/^Zanzibar Linen Services Limit/);
        expect(text).not.toMatch(/https?:/);
        // GSM-7 safe: plain ASCII only.
        expect(text).toMatch(/^[\x20-\x7E]+$/);
      }
      const tpl = whatsappTemplate(event, 'sw', values);
      expect(tpl.name).toBe(defaultTemplateName(event));
      expect(tpl.language).toBe('sw');
      expect(tpl.params.every((p) => p.length > 0)).toBe(true);
    }
    expect(renderSms('order.ready', 'sw', values)).toContain('ORD-2026-000123');
  });

  it('masks phone numbers in free text', () => {
    expect(redactPhoneNumbers('to +255712345678 and 0712345678 failed')).toBe(
      'to +2557*****678 and 0712***678 failed',
    );
  });

  it('a stubbed global fetch is not called by unconfigured adapters', async () => {
    const spy = vi.fn();
    vi.stubGlobal('fetch', spy);
    await channelAdapter('SMS')
      .send({ to: '+255712345678', body: 'x' })
      .catch(() => undefined);
    expect(spy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
