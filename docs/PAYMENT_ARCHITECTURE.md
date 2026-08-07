# Payment System Architecture

Audience: this doc assumes you're new to the codebase and maybe new to
payment integrations in general. It walks through *why* the code is shaped
the way it is, not just what it does.

## The problem this system solves

The Flutter app lets a user pay for something (say, a subscription) and
automatically logs it as an expense. Razorpay handles the actual money
movement — we never touch card numbers or bank details. Our job is just to:

1. Ask Razorpay to open a checkout for a given amount.
2. Find out, reliably, whether the user actually paid.
3. When they did, create the matching `Transaction` row so it shows up in
   the expense tracker.

Step 2 is the hard part, and it's the reason this system has **three**
endpoints instead of one.

## The three endpoints

All three live in [`payment.route.ts`](../src/routes/payment.route.ts) and
delegate to [`payment.service.ts`](../src/services/payment.service.ts).

| Endpoint | Caller | Purpose |
|---|---|---|
| `POST /api/payments/create-order` | Flutter app | Step 1 — always happens first |
| `POST /api/payments/verify` | Flutter app | Confirms payment, fast path |
| `POST /api/payments/webhook` | Razorpay's servers | Confirms payment, source of truth |

### 1. `create-order`

The user taps "Pay Now". We call Razorpay's API to create an *order*
(basically a payment intent) and save a `Payment` row in our DB with
`status: created`. We hand the `orderId` and our public `keyId` back to the
app, which uses them to open Razorpay's checkout UI. No money has moved yet.

### 2. `verify` — confirmation initiated by the app

When Razorpay's checkout UI finishes, it hands the Flutter app three
values: `razorpay_order_id`, `razorpay_payment_id`, and
`razorpay_signature`. The app immediately POSTs these to `/payments/verify`.

We recompute the signature ourselves and check it matches — this is what
stops someone from just POSTing made-up IDs to fake a payment. If it
checks out, we mark the `Payment` as `paid` and create the `Transaction`
in one DB transaction.

**This is a fast path, not a replacement for the webhook.** It exists so the
app doesn't have to sit on a spinner waiting for Razorpay's server to call
us back — the confirmation the app already has in hand is enough to unlock
the UI immediately.

### 3. `webhook` — confirmation initiated by Razorpay

Independently of the app, Razorpay's *own servers* send a POST to
`/payments/webhook` once the payment is captured. This is the **source of
truth** because it doesn't depend on the user's phone at all:

- Works if the user force-closes the app the instant they finish paying.
- Works if their phone loses signal right after payment.
- Razorpay retries automatically if our server is briefly down.

The webhook payload is signed with a *different* secret
(`RAZORPAY_WEBHOOK_SECRET`, not `RAZORPAY_KEY_SECRET`) over the *raw request
body*, not over an id pair. That's why the route has to disable Fastify's
JSON body parser for this one path — see the comment in
[`payment.route.ts`](../src/routes/payment.route.ts) for the mechanics.

## Why both `verify` and `webhook` exist — this is the part that's easy to miss

It looks like duplicated logic at first glance: both endpoints validate a
signature, look up the `Payment` by `razorpayOrderId`, and — if it's not
already `paid` — write `status: paid` plus a new `Transaction` inside a
`prisma.$transaction`. That duplication is intentional, not leftover code:

- **`webhook` is authoritative but can be slow or silent.** Razorpay may
  queue it, retry it, or (if the webhook URL is ever misconfigured) never
  deliver it at all.
- **`verify` is immediate but depends on the client.** If the app never
  gets to call it (crash, killed process, no network), it simply never
  runs — the webhook is what saves you in that case.

So neither one is safe to remove. If `verify` is missing (as it was before
this doc was written), payments still eventually get recorded once the
webhook arrives — but the user's screen has no way to know that quickly,
and if the webhook URL is ever broken, there's no fallback at all.

**Whichever one arrives first does the write; the other becomes a safe
no-op.** Both check `payment.status === 'paid'` before writing, and both
return early (`{ processed: false }` / `{ alreadyProcessed: true }`) if so.
That's the idempotency guard — without it, a fast `verify` immediately
followed by the `webhook` (or a retried webhook) would try to insert a
second `Transaction` for the same payment.

```mermaid
sequenceDiagram
    participant App as Flutter App
    participant API as Our Backend
    participant RZP as Razorpay

    App->>API: POST /payments/create-order
    API->>RZP: orders.create()
    RZP-->>API: order_id
    API->>API: save Payment(status=created)
    API-->>App: orderId, keyId

    App->>RZP: open checkout UI (user pays)
    RZP-->>App: order_id, payment_id, signature

    par Fast path (app-driven)
        App->>API: POST /payments/verify
        API->>API: check signature (key_secret)
        API->>API: if not already paid: mark paid + create Transaction
        API-->>App: { verified: true }
    and Source of truth (Razorpay-driven)
        RZP->>API: POST /payments/webhook
        API->>API: check signature (webhook_secret)
        API->>API: if not already paid: mark paid + create Transaction
        API-->>RZP: { received: true }
    end
```

## Signature verification: two different secrets, two different messages

It's easy to mix these up, so here's the side-by-side:

| | `verify` | `webhook` |
|---|---|---|
| Secret used | `RAZORPAY_KEY_SECRET` | `RAZORPAY_WEBHOOK_SECRET` |
| What's signed | `"{orderId}|{paymentId}"` | the raw JSON request body |
| Set where | Razorpay Dashboard → API Keys | Razorpay Dashboard → Webhooks |
| Who computes it | Razorpay's checkout SDK, client-side | Razorpay's servers |

Both use `crypto.timingSafeEqual` instead of `===` to compare the
signatures. A plain `===` on strings stops comparing at the first
mismatched character, which means the time it takes to fail leaks
information about how much of the secret you guessed correctly — a
"timing attack." `timingSafeEqual` always takes the same amount of time
regardless of where the difference is, so there's nothing to leak.

## Data model

```
Payment                          Transaction
─────────────────────            ─────────────────────
id                    (PK)  ┌──▶  id                (PK)
razorpayOrderId (unique)    │     amount
amount                      │     type = 'expense'
status: created|paid|failed│     categoryId
categoryId                  │     note
note                        │     date
razorpayPaymentId  (nullable)     paymentId (unique, FK) ──┘
razorpaySignature  (nullable)
```

- `Payment.status` only ever moves `created → paid` (or, in principle,
  `→ failed`, though nothing currently sets that — see "Gaps" below).
- `Transaction.paymentId` is `@unique`, so a given `Payment` can have at
  most one `Transaction`. That uniqueness constraint is a second line of
  defense against the race condition described above: if the `status`
  check somehow lost a race and both `verify` and `webhook` tried to
  create a `Transaction` for the same payment, the second insert would
  fail on the unique constraint rather than silently double-logging the
  expense.

## Where to look for what

- [`src/routes/payment.route.ts`](../src/routes/payment.route.ts) — HTTP
  layer: request parsing, the raw-body trick for the webhook, calling the
  service.
- [`src/services/payment.service.ts`](../src/services/payment.service.ts) —
  all the actual logic: talking to Razorpay, verifying signatures, writing
  to the DB.
- [`src/schemas/payment.schema.ts`](../src/schemas/payment.schema.ts) — Zod
  schemas for request bodies (`createOrderSchema`, `verifyPaymentSchema`).
- [`src/lib/razorpay.ts`](../src/lib/razorpay.ts) — the shared Razorpay SDK
  client instance.
- [`prisma/schema.prisma`](../prisma/schema.prisma) — `Payment` and
  `Transaction` models.

## Gaps / things worth knowing if you extend this

- Nothing currently sets `Payment.status` to `failed`. A `payment.failed`
  webhook event just falls through the `if (body.event !== 'payment.captured')`
  check and is acknowledged without updating the row — it stays `created`
  forever. Not wrong, just incomplete if you ever need to show users their
  failed payments.
- There's no endpoint for the Flutter app to check payment status later
  (e.g. "did the webhook catch up yet?"). If you add one, keep the same
  idempotent read pattern the two existing paths use.
