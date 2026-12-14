/**
 * Contract of an outbound message channel (SMS, WhatsApp, e-mail …). Each provider is an adapter
 * behind this interface, so a provider can be replaced without touching the outbound pipeline
 * (src/modules/messaging). An adapter that lacks credentials reports `configured: false` and must
 * never be asked to send.
 */
import type { MessageChannel } from '@prisma/client';
import { maskPhone } from '@linenflow/shared';

export interface ChannelTemplate {
  /** Template name approved with the provider (WhatsApp). */
  name: string;
  /** Provider language code, e.g. `en`, `sw`. */
  language: string;
  /** Positional body parameters ({{1}}, {{2}} …). */
  params: string[];
}

export interface ChannelMessage {
  /** Recipient: E.164 phone number (`+255712345678`) for SMS / WhatsApp, an address for e-mail. */
  to: string;
  /** Plain text. SMS sends it as is; WhatsApp sends `template` instead. */
  body: string;
  /** Subject line for channels that have one (e-mail). */
  subject?: string;
  /** Pre-approved template for channels that require one for business-initiated messages. */
  template?: ChannelTemplate | null;
}

export interface ChannelSendResult {
  /** The provider's id for the message, when it returns one. */
  providerMessageId: string | null;
}

export interface ChannelAdapter {
  readonly channel: MessageChannel;
  /** Short provider name stored on each message, e.g. `africastalking`. */
  readonly provider: string;
  /** True only when the server has the credentials and configuration the provider needs. */
  readonly configured: boolean;
  /** Why it is not configured (for operators; no secret values). */
  readonly disabledReason?: string;
  /** Sends one message, or throws a ChannelSendError. */
  send(message: ChannelMessage): Promise<ChannelSendResult>;
}

/**
 * A message the provider did not accept. `retryable` says whether sending the same message again
 * later can succeed (network trouble, rate limits, provider outages) or not (invalid number,
 * rejected template, bad credentials).
 */
export class ChannelSendError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
    /** Provider status or error code, when there is one. */
    readonly providerCode?: string,
  ) {
    super(redactPhoneNumbers(message).slice(0, 400));
    this.name = 'ChannelSendError';
  }
}

/** Used for channels without a configured provider: refuses to send, never pretends to. */
export class UnconfiguredAdapter implements ChannelAdapter {
  readonly configured = false;
  constructor(
    readonly channel: MessageChannel,
    readonly provider: string,
    readonly disabledReason: string,
  ) {}
  async send(): Promise<ChannelSendResult> {
    throw new ChannelSendError(`${this.provider} is not configured`, false, 'NOT_CONFIGURED');
  }
}

/** Replaces anything that looks like a phone number (7+ digits) with its masked form. */
export function redactPhoneNumbers(text: string): string {
  return text.replace(/\+?\d[\d ]{6,}\d/g, (m) => maskPhone(m.replace(/ /g, '')));
}

export { maskPhone };

/** Default network timeout for provider calls. */
export const PROVIDER_TIMEOUT_MS = 15_000;

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

/** Calls the provider; network errors and timeouts become retryable send errors. */
export async function providerFetch(
  fetchImpl: FetchLike,
  provider: string,
  url: string,
  init: RequestInit,
): Promise<Response> {
  try {
    return await fetchImpl(url, { ...init, signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS) });
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    throw new ChannelSendError(
      name === 'TimeoutError' ? `${provider} did not answer in time` : `${provider} is unreachable`,
      true,
      name === 'TimeoutError' ? 'TIMEOUT' : 'NETWORK',
    );
  }
}

/** Reads a JSON body without failing on an empty or non-JSON answer. */
export async function readJson(res: Response): Promise<unknown> {
  const text = await res.text().catch(() => '');
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}
