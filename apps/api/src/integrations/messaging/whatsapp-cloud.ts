/**
 * WhatsApp messages through the official WhatsApp Business Cloud API (Meta Graph API).
 *
 *   POST https://graph.facebook.com/{version}/{phone-number-id}/messages
 *   headers: Authorization: Bearer <access token>, Content-Type: application/json
 *   body:    { messaging_product: "whatsapp", to, type: "template",
 *              template: { name, language: { code }, components: [{ type: "body", parameters }] } }
 *
 * Messages a business starts must use a template that was created and approved in Meta Business
 * Manager; this adapter only sends templates. Built from Meta's public documentation; it has NOT
 * been exercised against the live service from this codebase's test environment (see
 * docs/MESSAGING.md).
 */
import {
  ChannelSendError,
  providerFetch,
  readJson,
  type ChannelAdapter,
  type ChannelMessage,
  type ChannelSendResult,
  type FetchLike,
} from './channel.js';

export interface WhatsAppCloudConfig {
  phoneNumberId: string;
  accessToken: string;
  apiVersion: string;
}

/**
 * Graph API error codes worth retrying: rate limits, throughput limits and temporary outages.
 * Everything else (expired token 190, template missing 132001, parameter mismatch 132000,
 * undeliverable 131026, invalid parameter 100 …) is permanent for this message.
 */
const RETRYABLE_CODES = new Set([1, 2, 4, 80007, 130429, 131000, 131016, 131048, 131056, 133004]);

interface GraphError {
  message?: string;
  code?: number;
  error_subcode?: number;
}

export class WhatsAppCloudAdapter implements ChannelAdapter {
  readonly channel = 'WHATSAPP' as const;
  readonly provider = 'whatsapp_cloud';
  readonly configured = true;

  constructor(
    private readonly config: WhatsAppCloudConfig,
    private readonly fetchImpl: FetchLike = (url, init) => fetch(url, init),
  ) {}

  get url(): string {
    return `https://graph.facebook.com/${this.config.apiVersion}/${encodeURIComponent(
      this.config.phoneNumberId,
    )}/messages`;
  }

  async send(message: ChannelMessage): Promise<ChannelSendResult> {
    const template = message.template;
    if (!template) {
      throw new ChannelSendError(
        'WhatsApp messages need an approved template',
        false,
        'NO_TEMPLATE',
      );
    }
    const payload = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      // The Cloud API takes the number in international form without the leading "+".
      to: message.to.replace(/^\+/, ''),
      type: 'template',
      template: {
        name: template.name,
        language: { code: template.language },
        components: template.params.length
          ? [
              {
                type: 'body',
                parameters: template.params.map((text) => ({ type: 'text', text })),
              },
            ]
          : [],
      },
    };
    const res = await providerFetch(this.fetchImpl, 'WhatsApp Cloud API', this.url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.config.accessToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
    });
    const body = await readJson(res);
    if (!res.ok) {
      const error = (body as { error?: GraphError } | null)?.error ?? {};
      const code = typeof error.code === 'number' ? error.code : null;
      const retryable =
        res.status === 429 || res.status >= 500 || (code !== null && RETRYABLE_CODES.has(code));
      throw new ChannelSendError(
        `WhatsApp Cloud API: ${error.message ?? `HTTP ${res.status}`}${code !== null ? ` (${code})` : ''}`,
        retryable,
        code !== null ? String(code) : `HTTP_${res.status}`,
      );
    }
    const id = (body as { messages?: { id?: string }[] } | null)?.messages?.[0]?.id;
    return { providerMessageId: id ?? null };
  }
}
