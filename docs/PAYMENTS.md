# Mobile-money payment collection

LinenFlow can ask a laundry's customer to pay an issued invoice from a mobile-money wallet and,
when the provider confirms the payment, record it on the invoice automatically. This document
describes the provider adapter contract, the request, callback and reconciliation flow, the
security rules, and what has to happen before a real provider can be switched on.

> **Status: no live provider is integrated or verified.** LinenFlow ships the framework only.
> No M-Pesa, Airtel Money or Mixx by Yas adapter is included, none has been tested against a
> provider sandbox, and nothing in LinenFlow should be read as a claim of regulatory or
> contractual compliance with any provider, the Bank of Tanzania or the TCRA. Until an adapter
> is registered **and** reports itself configured, payment collection is unavailable: the API
> refuses new requests and the web app shows no mobile-money buttons, pages or menu entries.

Manual payments (cash, bank transfer, mobile money received outside LinenFlow) keep working as
before on the Payments page; they do not depend on any of this.

## 1. When collection is available

All three must hold for a workspace (`GET /api/v1/payment-collection/status`):

| Check               | Controlled by                                                                                 |
| ------------------- | --------------------------------------------------------------------------------------------- |
| Plan includes it    | Plan feature `mobileMoneyPayments` (or a per-workspace override set by a platform operator)   |
| Platform switch on  | Platform flag `paymentCollection` (platform console, default on)                              |
| A provider is ready | At least one adapter registered with `registerPaymentProvider` whose `configured()` is `true` |

The status endpoint never answers 402, so the web app can decide to hide the feature. The
other routes carry `feature: 'mobileMoneyPayments'` (402 `FEATURE_NOT_IN_PLAN` without it).
Creating a request additionally needs the platform switch (409 `PAYMENT_COLLECTION_DISABLED`)
and a configured provider (400). The Settings → Integrations list shows a `mobileMoney` entry
with the same three checks.

## 2. The adapter contract

`apps/api/src/integrations/payments/provider.ts` defines `PaymentProvider`:

| Member                                  | Purpose                                                                                                                                                                                                                                                   |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `key`                                   | Stable key used in URLs and stored on requests: lower-case letters, digits, `_` (e.g. `mpesa_tz`, `airtel_tz`, `mixx_yas`). Never rename a key once requests exist.                                                                                       |
| `displayName`                           | Name shown to staff.                                                                                                                                                                                                                                      |
| `wallets`                               | Wallet brands it collects from: `MPESA`, `AIRTEL_MONEY`, `MIXX`.                                                                                                                                                                                          |
| `currencies`                            | ISO 4217 codes it collects in (normally `TZS`). A request is refused when the invoice currency is not listed.                                                                                                                                             |
| `configured()`                          | `true` only when every credential and setting is present. No network calls.                                                                                                                                                                               |
| `initiate(input)`                       | Ask the provider to prompt the payer. Input: `externalId`, `msisdn` (E.164, `+255…`), `amount` (decimal string), `currency`, `description`, `wallet`. Returns `SUBMITTED` (with `providerReference`) or `FAILED` (with `failureCode`). Never “succeeded”. |
| `verifyWebhook(rawBody, headers)`       | Check the callback's authenticity over the exact raw bytes. Return `{ valid: false }` whenever in doubt.                                                                                                                                                  |
| `parseWebhook(rawBody)`                 | Turn a verified callback into events: `eventKey?`, `externalId` or `providerReference`, `outcome` (`SUCCEEDED`, `FAILED`, `PENDING`), `amount?`, `currency?`, `failureCode?`, `providerTransactionId?`.                                                   |
| `queryStatus(request)` _(optional)_     | Ask the provider for a request's outcome. Used by reconciliation.                                                                                                                                                                                         |
| `webhookAcknowledgement()` _(optional)_ | The HTTP response the provider expects after a callback (default 200 `{"received": true}`).                                                                                                                                                               |

The registry (`registerPaymentProvider`, `getPaymentProvider`, `listPaymentProviders`,
`configuredPaymentProviders`, `unregisterPaymentProvider`) is filled at start-up by whoever wires
in a verified adapter. **Product code registers none.** The automated tests register a test-only
adapter inside the test file.

Rules for every adapter:

- Read credentials from environment variables or a secret store at runtime; never commit or
  hard-code them; never log credentials, phone numbers or raw callback bodies.
- A success must carry the amount (from the callback or a status query); a success without an
  amount is not recorded.
- Echo LinenFlow's `externalId` to the provider (as the transaction or conversation reference
  the provider's API offers) so callbacks can be matched; it is `LF` plus 22 hex characters.
  Confirm the provider's length and character rules for that field.
- Keep provider-specific HTTP details inside the adapter. Nothing outside the adapter may depend
  on them.

## 3. Request, callback and reconciliation flow

```mermaid
sequenceDiagram
  participant Staff
  participant API as LinenFlow API
  participant DB as PostgreSQL
  participant P as Provider adapter
  participant Phone as Customer's phone
  Staff->>API: POST /payment-collection/requests (Idempotency-Key)
  API->>DB: lock invoice, check balance, insert PaymentRequest (PENDING), audit
  API->>P: initiate() — outside any transaction
  P->>Phone: payment prompt (provider)
  API->>DB: SUBMITTED / FAILED (only from PENDING)
  Phone-->>P: customer approves with PIN
  P->>API: POST /payment-collection/webhooks/:provider (raw body)
  API->>API: verify signature (401 if invalid)
  API->>DB: store PaymentProviderEvent once (provider + eventKey)
  API->>DB: tx: lock event + request + invoice, check amount/currency, record Payment via finance, link, audit (SYSTEM)
  API-->>Staff: in-app notification; invoice page updates (polling)
```

**Creating a request** (`POST /api/v1/payment-collection/requests`, permission
`payments.create`): the invoice must be `ISSUED` or `PARTIALLY_PAID` and visible to the user
(branch restrictions apply); the amount may not exceed the balance less the amounts of other
open requests on the invoice (the invoice row is locked while this is checked); the currency is
the invoice's; the phone number is normalised to E.164 and must be a Tanzanian mobile number
(`+2556…`/`+2557…`). The request expires after 10 minutes. The provider is called after the
transaction commits. If the provider does not answer (timeout, network error) the request stays
`PENDING` with `failureCode = INITIATE_NO_ANSWER` because the customer may still have been
prompted; a callback, a status query or expiry settles it. An `Idempotency-Key` header makes a
retried submission return the first response instead of prompting the customer twice.

**Statuses:** `PENDING` → `SUBMITTED` → `SUCCEEDED` | `FAILED` | `EXPIRED` | `CANCELLED`.

**Cancelling** (`POST …/requests/:id/cancel`) is local only: providers do not reliably let a
prompt be withdrawn. If the customer still approves it, the callback is stored with outcome
`LATE_SUCCESS`, nothing is recorded, and staff get a `payment_request.review` notification to
check the wallet statement and record the payment by hand if the money arrived.

**Callbacks** (`POST /api/v1/payment-collection/webhooks/:provider`, public):

1. Unknown or unconfigured provider → 404.
2. Signature checked over the raw body. Invalid → 401, and nothing is stored: anyone can send
   these requests, so a stored row per attempt would let them fill the table. A warning is logged
   with the body's hash and size (never the body). Because nothing is stored, a forged callback
   cannot “use up” a real event id.
3. The callback is parsed (400 when it cannot be read). Each event is stored once in
   `PaymentProviderEvent` (unique `provider + eventKey`; the key is the provider's event id, or
   the body hash and index when it sends none) with `payloadHash` (sha256 of the raw body) and a
   redacted copy of the body.
4. The event is matched to a request **of the same provider** by `externalId` or the provider's
   reference. The workspace comes from that stored request, never from the callback.
5. In one transaction: lock the event row and the request row (`SELECT … FOR UPDATE`).
   - Already processed → no-op (duplicates and replays answer 200 and change nothing).
   - `FAILED` → request `FAILED`, audit, the requester is notified.
   - `SUCCEEDED` on an open request → the amount must equal the request's and the currency (when
     given) must match; otherwise nothing is recorded, the event outcome is `AMOUNT_MISMATCH`, the
     request shows a warning and staff with `payments.approve` are alerted. When it matches, the
     invoice is locked and the payment is recorded through the finance service's `writePayment`
     (the same code as a manual payment: receipt number, allocation, invoice balance and status),
     method `MOBILE_MONEY`, reference = the provider's transaction id, idempotency key
     `mm-<externalId>`. The request becomes `SUCCEEDED` with `paymentId`, both are audited with a
     `SYSTEM` actor, and the requester is notified. If the invoice no longer owes the full amount
     (paid meanwhile by other means), only the balance is applied and the rest stays as customer
     credit; staff are alerted.
   - `SUCCEEDED` for a request that is no longer open → `LATE_SUCCESS` (see cancelling).
6. The provider gets 200 (or the adapter's acknowledgement) once the events are processed.

**Reconciliation and expiry** — job `payment-requests` (every minute, one instance at a time,
recorded in `JobRun`; core function `runPaymentRequestJob`):

- For providers with `queryStatus`, requests still `PENDING`/`SUBMITTED` 2 minutes after they
  were created are queried; a final answer is processed exactly like a callback (event key
  `query:<externalId>:<outcome>`).
- Requests past `expiresAt` become `EXPIRED` (audited, the requester is notified). A success
  that arrives after expiry is treated as `LATE_SUCCESS`.

## 4. Security and idempotency

- **Signature verification** over the exact raw bytes: `app.ts` mounts `express.raw` (64 kB) for
  `/api/v1/payment-collection/webhooks` before the JSON parser. Adapters must compare signatures
  in constant time.
- **Tenant derivation:** only from the stored request found by our own reference and the
  provider key in the URL. Tenant, invoice or customer ids in a callback are ignored.
- **Amount checks:** exact amount and currency match, or nothing is recorded.
- **Exactly once:** unique `provider + eventKey`, row locks on the event and request, and the
  payment's unique idempotency key. Tested with concurrent duplicate callbacks.
- **Redaction:** stored payloads have phone numbers masked (`+2557******78`), payer names and
  anything that looks like a credential removed, long strings cut. Logs contain the provider key
  and ids only.
- **Permissions:** `payments.view` to list and read, `payments.create` to request and cancel;
  the status endpoint needs one of `payments.view`, `payments.create`, `invoices.view`.
  Customer-portal accounts cannot reach these routes. Every state change is audited
  (`payment_request.created|cancelled|failed|succeeded|expired|review`, `payment.recorded`).
- **Disabled by default:** no adapter, no collection.

## 5. Operations

- **Callback URL** to register with a provider:
  `https://<api-host>/api/v1/payment-collection/webhooks/<provider-key>`.
- The reverse proxy must pass the request body through unchanged (no re-encoding, no JSON
  rewriting, no body size below 64 kB) and must forward it over HTTPS only. If the provider
  publishes the addresses it calls from, restrict the webhook path to them at the proxy.
- The global API rate limit applies to the webhook path; raise it for that path if a provider
  sends bursts.
- Watch `JobRun` rows of `payment-requests` and the `payment_request.review` notifications.
  `PaymentProviderEvent` rows with outcome `UNMATCHED`, `AMOUNT_MISMATCH` or `KEY_CONFLICT` (the
  provider confirmed a payment whose key another payment already holds; it was not recorded)
  deserve a look, as do "payment callback with an invalid signature" warnings in the API log.
- To take a misbehaving provider out, make `configured()` return false (remove its
  configuration) and restart, or switch off the `paymentCollection` platform flag for everyone.

## 6. Adding M-Pesa, Airtel Money or Mixx by Yas

None of the details below has been verified by the LinenFlow team. Each item marked
**confirm** must be checked against the provider's own documentation and sandbox before an
adapter is enabled.

**Before any code: onboarding.** Each provider requires a commercial agreement and merchant or
organisation onboarding (KYC, business registration, a collection account or short code/till).
The laundry operator, or LinenFlow as a platform if it collects on the laundries' behalf, has to
obtain this; who holds the merchant account, who receives the money and who carries the
regulatory obligations must be decided with legal advice before go-live. Sandbox credentials are
issued per account; LinenFlow does not have any.

**Common to all three — confirm with each provider:**

- Sandbox and production base URLs, and how sandbox credentials are requested.
- Authentication for outbound calls (API keys, OAuth client credentials, session tokens) and how
  long tokens live.
- Whether requests must be signed or encrypted, with which keys, and how keys are rotated.
- Whether the provider requires the calling server's IP addresses to be allow-listed, and which
  addresses it calls back from.
- How the callback URL is registered (per request or per account) and whether it must be HTTPS
  on port 443.
- How callbacks are authenticated (signature header, shared secret, mutual TLS, none). If there
  is no way to verify a callback, the adapter must treat callbacks as unverified and settle
  requests through `queryStatus` instead.
- Which field echoes our reference, its maximum length and allowed characters.
- Whether the callback carries a unique event or transaction id, the amount and the currency.
- The provider's timeout for the customer prompt (to align `PAYMENT_REQUEST_TTL_MS`).
- Failure codes worth showing to staff.
- The acknowledgement the provider expects from the callback endpoint.

**M-Pesa — Vodacom Tanzania OpenAPI.** Public material describes an OpenAPI portal with a
sandbox, customer-to-business (C2B) single-stage payments started from the merchant side, and
session keys derived from an API key encrypted with a provider public key. **Confirm** all of
these, plus the market and currency identifiers for Tanzania, the service provider code or
short code to use, the callback format and how its authenticity is proven, and whether
production access requires IP allow-listing and a separate go-live review.

**Airtel Money — Airtel Africa Open API.** Public material describes a developer portal with
OAuth 2.0 client-credential tokens, a collection (“USSD push”) API with a country and currency
header, a transaction enquiry API usable for `queryStatus`, and optional message signing and
callback authentication. **Confirm** the Tanzania country/currency values, whether callback
authentication (hash or signature) can be switched on for the account and how it is computed,
whether payloads must be encrypted, and the production go-live steps.

**Mixx by Yas (formerly Tigo Pesa).** We found no public API documentation. **Confirm**
everything with the provider during onboarding: whether merchant-initiated (push) payments are
offered to the laundry's account type, the API style, authentication, callback format and
verification, and status-query support.

**Checklist for a new adapter:**

1. Implement `PaymentProvider` in `apps/api/src/integrations/payments/<provider>.ts`, reading its
   configuration from environment variables (add them to `src/config/env.ts` and
   `.env.example` without values).
2. Unit-test `verifyWebhook` and `parseWebhook` with the provider's documented sample callbacks,
   and test `initiate` against the sandbox.
3. Register it at start-up (for example in `server.ts`) only when its configuration is complete.
4. Run the end-to-end flow in the sandbox: request, approve on a test phone, callback, recorded
   payment, duplicate callback, declined payment, timeout, forged callback.
5. Add the callback URL and IP restrictions at the reverse proxy; register the callback URL with
   the provider.
6. Update this document with what was verified, when and by whom.
