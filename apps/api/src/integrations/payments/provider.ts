import type { MobileWallet } from '@linenflow/shared';

/**
 * Mobile-money provider adapters (docs/PAYMENTS.md).
 *
 * An adapter connects LinenFlow to one collection API (for example Vodacom Tanzania M-Pesa,
 * Airtel Money or Mixx by Yas). The payment-collection module talks to providers only through
 * this contract, so an adapter can be added, replaced or removed without touching invoices,
 * payments or the webhook flow.
 *
 * **No adapter is registered by the product.** LinenFlow ships no live provider integration,
 * because none has been verified against a provider sandbox. Until an adapter is registered and
 * reports `configured() === true`, payment collection is unavailable and the UI stays hidden.
 *
 * Rules every adapter must follow:
 *  - Read credentials from the environment or a secret store at runtime; never hard-code them and
 *    never log them, the customer's phone number or the raw callback body.
 *  - `configured()` returns true only when every credential and setting the provider needs is
 *    present. It must not make network calls.
 *  - `initiate()` never reports success: a collection request is at best SUBMITTED (the provider
 *    accepted it and prompted the customer). Money is confirmed only by a verified callback or a
 *    status query.
 *  - `verifyWebhook()` checks the provider's signature (or other authenticity mechanism) over the
 *    exact raw bytes received. When the provider offers none, the adapter must not claim a valid
 *    signature: it should return `{ valid: false }` and rely on `queryStatus` instead.
 *  - Provider-specific API details (endpoints, field names, signature schemes, IP ranges) must be
 *    confirmed against the provider's own documentation and sandbox before an adapter is enabled.
 */

/** E.164 Tanzanian number, e.g. `+255712345678`. */
export type Msisdn = string;

export interface InitiateInput {
  /** Our unique reference for the request; send it to the provider so callbacks can echo it. */
  externalId: string;
  msisdn: Msisdn;
  /** Decimal string with up to 2 decimals, e.g. `"15000.00"`. */
  amount: string;
  /** ISO 4217 code, e.g. `TZS`. */
  currency: string;
  /** Short text shown to the payer where the provider supports it (invoice number, laundry). */
  description: string;
  wallet: MobileWallet;
}

export interface InitiateResult {
  /** SUBMITTED: the provider accepted the request. FAILED: it refused it. */
  status: 'SUBMITTED' | 'FAILED';
  /** The provider's id for the request (conversation id, transaction reference …). */
  providerReference?: string;
  /** Machine-readable reason when FAILED (the provider's code, at most 60 characters). */
  failureCode?: string;
  /** Short reason safe to show to staff (no personal data, at most 255 characters). */
  failureMessage?: string;
}

export type WebhookHeaders = Record<string, string | string[] | undefined>;

export type ProviderOutcome = 'SUCCEEDED' | 'FAILED' | 'PENDING';

/** One event parsed from a callback (a callback may carry several). */
export interface ProviderEvent {
  /**
   * The provider's unique id for this event, used to process each event once. When the provider
   * sends none, leave it out and LinenFlow uses a hash of the callback body.
   */
  eventKey?: string;
  /** Our `externalId`, when the provider echoes it. */
  externalId?: string;
  /** The provider's reference returned by `initiate`, when the callback carries it instead. */
  providerReference?: string;
  outcome: ProviderOutcome;
  /**
   * Amount the provider says was paid (decimal string). Required for SUCCEEDED: a success
   * without an amount is not recorded.
   */
  amount?: string;
  /** Currency of `amount`, when the provider states it. */
  currency?: string;
  failureCode?: string;
  /** The provider's transaction id (the payer's receipt), stored as the payment reference. */
  providerTransactionId?: string;
}

export interface StatusQueryInput {
  externalId: string;
  providerReference: string | null;
  amount: string;
  currency: string;
}

export type StatusQueryResult = Omit<
  ProviderEvent,
  'eventKey' | 'externalId' | 'providerReference'
>;

export interface PaymentProvider {
  /** Stable key used in URLs and stored on requests, e.g. `mpesa_tz`, `airtel_tz`, `mixx_yas`. */
  readonly key: string;
  /** Name shown to staff. */
  readonly displayName: string;
  readonly wallets: readonly MobileWallet[];
  /** ISO 4217 currencies the provider collects in. */
  readonly currencies: readonly string[];
  /** True only when all credentials and settings are present (no network calls). */
  configured(): boolean;
  /** Asks the provider to prompt the payer. Must not throw for a provider refusal: return FAILED. */
  initiate(input: InitiateInput): Promise<InitiateResult>;
  /** Checks that a callback really comes from the provider, over the exact raw body. */
  verifyWebhook(
    rawBody: Buffer,
    headers: WebhookHeaders,
  ): Promise<{ valid: boolean }> | { valid: boolean };
  /** Extracts the events of a verified callback. Throw on a body it cannot understand. */
  parseWebhook(rawBody: Buffer): ProviderEvent[];
  /** Optional: asks the provider for the current outcome (used by reconciliation). */
  queryStatus?(request: StatusQueryInput): Promise<StatusQueryResult>;
  /**
   * Optional: the HTTP response the provider expects after a callback was accepted. Defaults to
   * 200 `{ "received": true }`.
   */
  webhookAcknowledgement?(): { status: number; body: unknown };
}

const KEY_PATTERN = /^[a-z][a-z0-9_]{1,39}$/;
const providers = new Map<string, PaymentProvider>();

/**
 * Registers an adapter. Call once at start-up, from the code that wires a verified adapter in;
 * the product itself registers none.
 */
export function registerPaymentProvider(provider: PaymentProvider): void {
  if (!KEY_PATTERN.test(provider.key)) {
    throw new Error(`Invalid payment provider key "${provider.key}"`);
  }
  if (providers.has(provider.key)) {
    throw new Error(`Payment provider "${provider.key}" is already registered`);
  }
  if (!provider.wallets.length || !provider.currencies.length) {
    throw new Error(`Payment provider "${provider.key}" must list its wallets and currencies`);
  }
  providers.set(provider.key, provider);
}

/** Removes an adapter (tests, or to take a misbehaving provider out without a restart). */
export function unregisterPaymentProvider(key: string): void {
  providers.delete(key);
}

export function getPaymentProvider(key: string): PaymentProvider | undefined {
  return providers.get(key);
}

export function listPaymentProviders(): PaymentProvider[] {
  return [...providers.values()];
}

/** Registered adapters whose configuration is complete. */
export function configuredPaymentProviders(): PaymentProvider[] {
  return listPaymentProviders().filter((p) => {
    try {
      return p.configured();
    } catch {
      return false;
    }
  });
}
