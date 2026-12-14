# Customer messaging (SMS and WhatsApp)

A laundry can send its customers' contacts short service messages about their orders and
invoices by SMS and by WhatsApp. Messages go through replaceable provider adapters, are written to
a durable outbound log (`OutboundMessage`) and are sent by a background job with retries.

> **Not verified against the live services.** The Africa's Talking and WhatsApp Cloud API
> adapters were written from the providers' public documentation and SDKs, and their requests are
> checked in automated tests against a stubbed `fetch`. They have **not** been run against the real
> provider APIs from this codebase's development or test environment (no credentials and no
> outbound access there). Before relying on them, send test messages with sandbox or test
> credentials (see "Going live" below).

## Architecture

```
business action (order status, invoice issued, overdue reminder)
  └─ commits its transaction
  └─ enqueueCustomerMessage()  ──►  OutboundMessage rows (status QUEUED)
                                         │
outbound-messages job (every minute) ────┘
  claim (QUEUED → SENDING) → re-check conditions → adapter.send() → SENT | FAILED | SKIPPED
```

| Part                                 | Where                                                   |
| ------------------------------------ | ------------------------------------------------------- |
| Channel contract, errors, masking    | `apps/api/src/integrations/messaging/channel.ts`        |
| Africa's Talking SMS adapter         | `apps/api/src/integrations/messaging/africastalking.ts` |
| WhatsApp Cloud API adapter           | `apps/api/src/integrations/messaging/whatsapp-cloud.ts` |
| E-mail through the same contract     | `apps/api/src/integrations/messaging/email-channel.ts`  |
| Adapter registry (from env)          | `apps/api/src/integrations/messaging/registry.ts`       |
| Integrations status registry         | `apps/api/src/integrations/status.ts`                   |
| Queueing, settings, message log      | `apps/api/src/modules/messaging/messaging.service.ts`   |
| Message texts and WhatsApp templates | `apps/api/src/modules/messaging/templates.ts`           |
| Sender job                           | `apps/api/src/modules/messaging/outbound.job.ts`        |
| Routes                               | `apps/api/src/modules/messaging/messaging.routes.ts`    |
| Shared schemas and DTOs              | `packages/shared/src/messaging.ts`                      |

### Channel adapter contract

```ts
interface ChannelAdapter {
  channel: 'EMAIL' | 'SMS' | 'WHATSAPP';
  provider: string; // stored on each message, e.g. "africastalking"
  configured: boolean; // the server has the credentials it needs
  disabledReason?: string;
  send(message: { to; body; subject?; template? }): Promise<{ providerMessageId: string | null }>;
}
```

`send` throws `ChannelSendError(message, retryable, providerCode)`. `retryable` says whether the
same message can succeed later (network trouble, rate limits, provider outages, an empty SMS
balance) or not (invalid number, rejected template, bad credentials). Error messages have phone
numbers masked and never contain credentials.

A channel without credentials gets an `UnconfiguredAdapter`: it reports `configured: false`,
nothing is queued for it, it cannot be switched on by a workspace and it refuses to send.

### Events

| Event                    | Fired when                                                                             | Who receives it                                                 |
| ------------------------ | -------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `collection.scheduled`   | an order is created as a scheduled collection (incl. a portal request being scheduled) | all opted-in contacts                                           |
| `order.received`         | an order reaches `RECEIVED` (or is created as a counter drop-off)                      | all opted-in contacts                                           |
| `order.ready`            | `READY_FOR_DELIVERY`                                                                   | all opted-in contacts                                           |
| `order.out_for_delivery` | `OUT_FOR_DELIVERY`                                                                     | all opted-in contacts                                           |
| `order.delivered`        | `DELIVERED`                                                                            | all opted-in contacts                                           |
| `invoice.issued`         | an invoice is issued                                                                   | opted-in contacts that receive invoices, or the primary contact |
| `invoice.overdue`        | the reminders job finds it overdue; again every 7 days while it stays overdue          | same as above                                                   |

Hooks: `publishOrderEffects` (orders service; every status change goes through it),
`issueInvoice` (finance service) and `overdueInvoices` (`src/jobs/reminders.ts`).

### Conditions (all must hold)

1. The workspace switched the channel on (`TenantSettings.smsEnabled` / `whatsappEnabled`) and the
   event is selected (`customerMessageEvents`; null means every event).
2. The plan includes the feature `smsMessages` / `whatsappMessages`, and the subscription is not
   inactive; the workspace is in TRIAL or ACTIVE status.
3. The platform flag `outboundSms` / `outboundWhatsapp` is on.
4. The contact has a phone number and opted in (`smsOptIn` / `whatsappOptIn`).
5. The server has the provider configured.

The conditions are checked when the message is queued and again just before it is sent; a message
whose conditions no longer hold is marked `SKIPPED` with the reason (`CHANNEL_OFF`, `EVENT_OFF`,
`NOT_IN_PLAN`, `PLATFORM_OFF`, `NOT_CONFIGURED`, `NO_CONSENT`, `RECIPIENT_CHANGED`,
`WORKSPACE_INACTIVE`, `EXPIRED`).

Queueing never fails or slows the business action noticeably: it runs after the transaction has
committed, returns at once when the workspace has no channel on, and catches and logs any error.

### Deduplication

Each row has `dedupeKey = event:entityId:occurrence:contactId:channel`, unique per tenant, and rows
are inserted with "skip duplicates". The same event on the same order or invoice therefore never
messages the same contact twice on the same channel (an order put on hold and resumed, a count
correction, a second delivery attempt). `invoice.overdue` uses the reminder period as
`occurrence`, so it repeats once per 7 days. Two contacts that share a number get one message.

## Sender job, retries and retention

`outbound-messages` runs every minute through `scheduleJob` (one instance at a time, each run in
`JobRun`):

- Due messages are claimed one at a time with a conditional update (`QUEUED → SENDING`); two
  overlapping runs (or instances) can never send the same message.
- Success: `SENT`, `sentAt`, `providerMessageId`.
- Retryable failure: `FAILED` with `nextAttemptAt` after 2, 8, 32 and 128 minutes; at most 5
  attempts. Permanent failure: `FAILED` with no next attempt. A settings editor can send a failed
  message again from the message log (`POST /messaging/messages/:id/retry`, audited).
- A message left in `SENDING` for 10 minutes (a crashed run) is queued again.
- A message still not sent 24 hours after it was queued is `SKIPPED` as `EXPIRED`.
- **Retention:** once a day, messages older than **90 days** have their text and template
  parameters erased and the recipient number masked (`+2557*****678`). Event, channel, status,
  dates, attempts, error and provider id stay for the log.

Logs never contain API keys, access tokens, message texts or full phone numbers (numbers are
masked).

## Configuration

All optional. Nothing is sent until the credentials are set.

| Variable                   | Meaning                                                            |
| -------------------------- | ------------------------------------------------------------------ |
| `AT_USERNAME`              | Africa's Talking username (`sandbox` in the sandbox).              |
| `AT_API_KEY`               | Africa's Talking API key.                                          |
| `AT_SENDER_ID`             | Registered alphanumeric sender ID or short code (optional).        |
| `AT_ENVIRONMENT`           | `sandbox` (default) or `production`.                               |
| `WHATSAPP_PHONE_NUMBER_ID` | Phone number ID of the WhatsApp Business account.                  |
| `WHATSAPP_ACCESS_TOKEN`    | System-user access token with `whatsapp_business_messaging`.       |
| `WHATSAPP_API_VERSION`     | Graph API version, default `v21.0`.                                |
| `WHATSAPP_TEMPLATES`       | JSON map event → template name, for names other than the defaults. |

SMS: `POST https://api.sandbox.africastalking.com/version1/messaging` (sandbox) or
`https://api.africastalking.com/version1/messaging` (production), form-encoded `username`, `to`,
`message`, `from`, header `apiKey`, `Accept: application/json`. Recipient statuses 100/101/102 are
accepted; 405 (insufficient balance), 500 and 501 are retried; others are permanent.

WhatsApp: `POST https://graph.facebook.com/{version}/{phone-number-id}/messages`, bearer token,
`type: "template"`. Graph error codes for rate limits and temporary outages (4, 80007, 130429,
131000, 131016, 131048, 131056, 133004, and HTTP 429/5xx) are retried; others are permanent.

## WhatsApp templates

Messages a business starts must use a template approved by Meta. The operator must create one
template per event in **Meta Business Manager → WhatsApp Manager → Message templates**, category
"Utility", in English (`en`) and Kiswahili (`sw`), with these names (or map other names with
`WHATSAPP_TEMPLATES`) and body variables in this order:

| Template                           | Body variables                                                                |
| ---------------------------------- | ----------------------------------------------------------------------------- |
| `linenflow_collection_scheduled`   | {{1}} laundry, {{2}} order number, {{3}} collection date                      |
| `linenflow_order_received`         | {{1}} laundry, {{2}} order number                                             |
| `linenflow_order_ready`            | {{1}} laundry, {{2}} order number                                             |
| `linenflow_order_out_for_delivery` | {{1}} laundry, {{2}} order number                                             |
| `linenflow_order_delivered`        | {{1}} laundry, {{2}} order number                                             |
| `linenflow_invoice_issued`         | {{1}} laundry, {{2}} invoice number, {{3}} amount, {{4}} due date             |
| `linenflow_invoice_overdue`        | {{1}} laundry, {{2}} invoice number, {{3}} amount outstanding, {{4}} due date |

Suggested English text matches the SMS texts in `templates.ts`. The text the customer sees is the
approved template's; the message log shows the SMS wording as a preview, plus the template name
and parameters. Until a template is approved, sends fail permanently with Graph error 132001.

## Consent

Staff record consent on the customer contact (Customers → contact → "SMS updates" /
"WhatsApp updates"), only after the contact agreed to receive service messages. Each change sets
`consentRecordedAt` and writes an audit entry (`customer.contact_consent_changed`). Withdrawing
consent stops queued messages too (they are skipped as `NO_CONSENT`). Messages are service
updates only: no marketing, and no links carrying tokens. The contact's preferred language
(`locale`: `en` or `sw`, else the workspace language) chooses the text.

This is the product's own consent record; whether it satisfies a particular regulation (for
example Tanzania's Personal Data Protection Act or TCRA rules for sender IDs) has not been
assessed.

## API

| Method and path                             | Permission      | Notes                                                                                                                                           |
| ------------------------------------------- | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/messaging/settings`            | `settings.view` | channels with `configured`, `includedInPlan`, `platformFlagOn`, `unavailableReason`, plans that include them; selected events                   |
| `PATCH /api/v1/messaging/settings`          | `settings.edit` | `{ smsEnabled?, whatsappEnabled?, events? }`; switching on: 402 `FEATURE_NOT_IN_PLAN`, 409 `CHANNEL_SWITCHED_OFF`, 409 `CHANNEL_NOT_CONFIGURED` |
| `GET /api/v1/messaging/messages`            | `settings.view` | filters `status`, `channel`, `event`, `from`, `to`, `recipient` (last digits); numbers masked                                                   |
| `GET /api/v1/messaging/messages/:id`        | `settings.view` |                                                                                                                                                 |
| `POST /api/v1/messaging/messages/:id/retry` | `settings.edit` | failed messages only (409 otherwise); 402 if the plan lacks the channel                                                                         |
| `GET /api/v1/tenant/integrations`           | `settings.view` | every integration: `configured`, `enabledForWorkspace`, `includedInPlan`, `platformFlagOn`, `active`                                            |

Portal (customer) accounts cannot call any of these.

## Adding a provider

1. Implement `ChannelAdapter` in `apps/api/src/integrations/messaging/<provider>.ts`; throw
   `ChannelSendError` with an honest `retryable`; never log credentials or full numbers.
2. Add its environment variables to `src/config/env.ts`, `apps/api/.env.example`,
   `.env.production.example` and `docker-compose.prod.yml`.
3. Choose it in `registry.ts` (`fromEnv`) when its credentials are present.
4. Test the request shape with a stubbed `fetch` (see `apps/api/test/messaging-adapters.test.ts`).

To add a whole new channel for customer messages (for example e-mail to contacts), add it to
`CUSTOMER_MESSAGE_CHANNELS` and `CHANNEL_CONFIG` with its setting, opt-in field, plan feature and
platform flag; that needs schema fields for the switch and the consent. To list a new external
integration on the Integrations tab, append one entry to `INTEGRATIONS` in
`src/integrations/status.ts`.

## Going live (checklist, not done here)

- Africa's Talking: test with the sandbox app and simulator; register the sender ID; top up the
  account; switch `AT_ENVIRONMENT=production`.
- WhatsApp: verify the business, add the phone number, create and get the templates approved,
  create a system-user token, send to a test number.
- Watch the message log and the `outbound-messages` job on the platform's system-health page.
