/**
 * SMS through Africa's Talking (https://africastalking.com), widely used in Tanzania.
 *
 *   POST {base}/version1/messaging   (form-encoded)
 *   headers: apiKey: <key>, Accept: application/json
 *   fields:  username, to (E.164), message, from (sender ID, optional)
 *
 * Base URL: https://api.sandbox.africastalking.com (sandbox, username `sandbox`) or
 * https://api.africastalking.com (production). Built from the provider's public documentation and
 * SDK; it has NOT been exercised against the live service from this codebase's test environment
 * (see docs/MESSAGING.md).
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

export interface AfricasTalkingConfig {
  username: string;
  apiKey: string;
  senderId?: string;
  environment: 'sandbox' | 'production';
}

export const AFRICASTALKING_URLS = {
  sandbox: 'https://api.sandbox.africastalking.com/version1/messaging',
  production: 'https://api.africastalking.com/version1/messaging',
} as const;

/**
 * Per-recipient status codes. 100 Processed, 101 Sent, 102 Queued are accepted. Of the others, only
 * provider-side trouble and an empty balance are worth retrying.
 */
const ACCEPTED = new Set([100, 101, 102]);
const RETRYABLE = new Set([
  405, // InsufficientBalance: succeeds once the account is topped up
  500, // InternalServerError
  501, // GatewayError
]);

interface AtRecipient {
  statusCode?: number;
  status?: string;
  messageId?: string;
}

function recipientOf(body: unknown): AtRecipient | null {
  const data = (body as { SMSMessageData?: { Recipients?: AtRecipient[] } } | null)?.SMSMessageData;
  return data?.Recipients?.[0] ?? null;
}

function summaryOf(body: unknown): string {
  const msg = (body as { SMSMessageData?: { Message?: unknown } } | null)?.SMSMessageData?.Message;
  return typeof msg === 'string' ? msg : '';
}

export class AfricasTalkingSmsAdapter implements ChannelAdapter {
  readonly channel = 'SMS' as const;
  readonly provider = 'africastalking';
  readonly configured = true;

  constructor(
    private readonly config: AfricasTalkingConfig,
    private readonly fetchImpl: FetchLike = (url, init) => fetch(url, init),
  ) {}

  get url(): string {
    return AFRICASTALKING_URLS[this.config.environment];
  }

  async send(message: ChannelMessage): Promise<ChannelSendResult> {
    const form = new URLSearchParams({
      username: this.config.username,
      to: message.to,
      message: message.body,
    });
    if (this.config.senderId) form.set('from', this.config.senderId);

    const res = await providerFetch(this.fetchImpl, "Africa's Talking", this.url, {
      method: 'POST',
      headers: {
        apiKey: this.config.apiKey,
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form.toString(),
    });
    const body = await readJson(res);

    if (res.status === 401 || res.status === 403) {
      throw new ChannelSendError(
        "Africa's Talking rejected the credentials",
        false,
        `HTTP_${res.status}`,
      );
    }
    if (res.status === 429 || res.status >= 500) {
      throw new ChannelSendError(
        `Africa's Talking is unavailable (HTTP ${res.status})`,
        true,
        `HTTP_${res.status}`,
      );
    }
    if (!res.ok) {
      throw new ChannelSendError(
        `Africa's Talking refused the request (HTTP ${res.status})`,
        false,
        `HTTP_${res.status}`,
      );
    }
    const recipient = recipientOf(body);
    if (!recipient || typeof recipient.statusCode !== 'number') {
      // The request was accepted but no recipient came back (e.g. "InvalidPhoneNumber" summary).
      throw new ChannelSendError(
        `Africa's Talking did not accept the recipient${summaryOf(body) ? `: ${summaryOf(body)}` : ''}`,
        false,
        'NO_RECIPIENT',
      );
    }
    if (!ACCEPTED.has(recipient.statusCode)) {
      throw new ChannelSendError(
        `Africa's Talking: ${recipient.status ?? 'rejected'} (${recipient.statusCode})`,
        RETRYABLE.has(recipient.statusCode),
        String(recipient.statusCode),
      );
    }
    return { providerMessageId: recipient.messageId ?? null };
  }
}
