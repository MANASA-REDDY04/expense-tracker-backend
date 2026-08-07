# Expense Tracker Backend

Fastify + Prisma + PostgreSQL API for the [expense-tracker](../expense-tracker) Flutter app. Replaces the app's local Hive storage with a real database, keeping the same data shape (`Transaction`, fixed `Category` list) so the Flutter client can swap its local repository for an HTTP one with minimal changes.

## Stack

- **Fastify** — HTTP server
- **Prisma** — ORM + SQL migrations
- **PostgreSQL** — database
- **Zod** — request validation
- **TypeScript**

## Folder structure

```
prisma/
  schema.prisma          # data model
  migrations/             # versioned SQL migrations (source of truth for the schema)
  seed.ts                  # seeds the 9 fixed categories + sample transactions
src/
  config/env.ts            # env var validation (envalid)
  lib/logger.ts             # shared pino logger (used by Fastify + Prisma)
  lib/prisma.ts             # PrismaClient singleton, wired to log queries/warnings/errors
  schemas/                  # zod request schemas
  services/                 # DB access (Prisma queries), one file per resource
  routes/                   # Fastify route handlers, one file per resource
  app.ts                    # builds & configures the Fastify instance
  index.ts                  # process entrypoint (listen, graceful shutdown)
```

## Data model

- `User` — an account (`email` + `passwordHash`). Owns `Transaction`s and `Payment`s.
- `Category` — the 9 fixed categories from `AppCategories` in the Flutter app (food, transport, shopping, bills, entertainment, health, salary, freelance, other). Shared across all users, not user-editable, seeded once.
- `Transaction` — `amount`, `type` (`income` | `expense`), `date`, `note`, `categoryId` (FK to `Category`), `userId` (FK to `User`).
- `Payment` — a Razorpay order, `userId` (FK to `User`).
- `WebhookEvent` — raw log of every inbound payment-provider webhook (`provider`, `eventType`, `providerEventId`, `payload`), deduplicated on `(provider, providerEventId)` before we act on it.

## Payment receipt emails (AWS SQS + worker)

Sending the "payment received" email is decoupled from the request that confirms the payment, via an SQS queue:

```
payment.service.ts (API process)          worker.ts (separate process)
  payment confirmed                          long-polls SQS_PAYMENT_EMAIL_QUEUE_URL
  → enqueuePaymentReceiptEmail()   →  SQS →  → sendPaymentReceiptEmail() via SMTP
    (email-queue.service.ts)                   (email.service.ts)
                                              → deletes message on success
```

Both `verifyPayment` and the `payment.captured` webhook handler enqueue after their DB transaction commits — a queueing failure is logged but never fails the payment response (the payment already succeeded by that point). A failed *send* leaves the message in the queue; it becomes visible again after `VisibilityTimeout` and is retried by the worker's next poll.

**One-time AWS setup** (not something this repo can do for you):
1. Create the queue: `aws sqs create-queue --queue-name payment-receipt-emails`. Standard queue is fine (no ordering/exactly-once requirement — the email itself is idempotent enough that a rare duplicate send is harmless).
2. Recommended: attach a redrive policy pointing at a dead-letter queue, so a message that fails repeatedly (bad email address, broken template) doesn't retry forever:
   ```
   aws sqs create-queue --queue-name payment-receipt-emails-dlq
   aws sqs set-queue-attributes --queue-url <main-queue-url> \
     --attributes '{"RedrivePolicy":"{\"deadLetterTargetArn\":\"<dlq-arn>\",\"maxReceiveCount\":\"5\"}"}'
   ```
3. Create an IAM user/role with `sqs:SendMessage` (for the API process) and `sqs:ReceiveMessage` + `sqs:DeleteMessage` (for the worker) on that queue's ARN, and put its access key in `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY`.
4. Set `SQS_PAYMENT_EMAIL_QUEUE_URL` and `AWS_REGION` in `.env`.
5. Provide SMTP credentials (`SMTP_SERVER`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `FROM_EMAIL`) — same variable names as flair-backend, so an existing mail setup carries over directly.

**Running the worker**: it's a separate long-running process from the API server — `npm run worker:dev` locally, `npm run start:worker` (after `npm run build`) in production. Deploy it alongside the API (e.g. a second container/process), not as part of it.

See [prisma/schema.prisma](prisma/schema.prisma) for the full model and [prisma/migrations](prisma/migrations) for the generated SQL.

## Setup

1. **Install dependencies**
   ```
   npm install
   ```

2. **Provide a PostgreSQL database.** Copy `.env.example` to `.env` and set `DATABASE_URL` / `DIRECT_URL`:
   ```
   cp .env.example .env
   ```
   Any Postgres works (local install, Docker, Supabase, Neon, RDS, etc). Example for a local Docker instance (no pooler, so `DIRECT_URL` can equal `DATABASE_URL`):
   ```
   docker run -d --name expense-tracker-db -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=expense_tracker -p 5432:5432 postgres:16
   ```
   If you're behind a connection pooler (e.g. Supabase's pgbouncer), `DATABASE_URL` is the pooled connection the app uses at runtime and `DIRECT_URL` is the direct connection `prisma migrate` needs (pgbouncer's transaction mode doesn't support the DDL/advisory locks migrations require).

3. **Run migrations.** The initial migration SQL is already committed under `prisma/migrations/`, so this only needs a reachable database:
   ```
   npm run prisma:deploy
   ```
   (Use `npm run prisma:migrate` instead only when you need to author a *new* migration during development.) If the target database already has matching tables but no migration history (e.g. they were created by hand or by a previous `db push`), baseline it instead of deploying:
   ```
   npx prisma migrate resolve --applied 20260731062206_init
   ```

4. **Seed fixed categories + sample data** (mirrors the Flutter app's `sample_data.dart`, useful for local dev/demo):
   ```
   npm run seed
   ```

5. **Run the server**
   ```
   npm run dev       # watch mode
   npm run build && npm start   # production
   ```

   Server listens on `PORT` (default `4000`).

## API

All routes are prefixed with `/api`.

| Method | Path                 | Description                                    |
|--------|----------------------|-------------------------------------------------|
| GET    | `/health`            | Liveness check (no `/api` prefix)               |
| POST   | `/api/auth/register` | Create an account. Body: `{ email, password, fullName? }` → `{ token, user }` |
| POST   | `/api/auth/login`    | Log in. Body: `{ email, password }` → `{ token, user }` |
| GET    | `/api/auth/me`       | Get the authenticated user                     |
| GET    | `/api/categories`    | List the 9 fixed categories (shared across all users) |
| GET    | `/api/transactions`  | List the caller's transactions, newest first. Query params: `type`, `categoryId`, `from`, `to` |
| GET    | `/api/transactions/:id` | Get one of the caller's transactions          |
| POST   | `/api/transactions`  | Create a transaction. Body: `{ amount, categoryId, type, date, note? }` |
| PUT    | `/api/transactions/:id` | Update a transaction (partial body allowed)   |
| DELETE | `/api/transactions/:id` | Delete a transaction                          |
| POST   | `/api/payments/create-order` | Create a Razorpay order for the caller   |
| POST   | `/api/payments/verify`       | Verify a completed payment (fallback path) |
| POST   | `/api/payments/webhook`      | Razorpay server-to-server webhook (unauthenticated, HMAC-verified) |

All routes except `/health`, `/api/auth/*`, and the webhook require `Authorization: Bearer <token>`. Transactions and payments are scoped to the authenticated user — you only ever see your own.

Validation errors return `400` with a Zod `issues` array; unknown/other users' IDs return `404`; an unknown `categoryId` on create/update returns `400`; a missing/invalid token returns `401`.

## Logging

A single `pino` logger ([src/lib/logger.ts](src/lib/logger.ts)) is shared by Fastify and Prisma:

- Every request/response is logged with a `reqId` (method, url, status, response time) via Fastify's built-in request logging.
- Zod validation failures are logged as `warn` (with the full `issues` array) and returned as `400`.
- Unexpected errors are logged as `error` (5xx) or `warn` (4xx) with the original error object, then mapped to a JSON response.
- Prisma is configured to emit `query` (debug), `warn`, and `error` events into the same logger — so a slow query or a DB-level error shows up in the same stream as the request that triggered it.
- Startup logs the DB connection result explicitly (`database connection established` / `failed to connect to database`) before the server starts listening, so a bad `DATABASE_URL` fails fast and loud instead of surfacing on the first request.
- `LOG_LEVEL` (default `info`) controls verbosity; set it to `debug` locally to see Prisma's raw SQL. In development, logs are pretty-printed via `pino-pretty`; in production they're structured JSON.

## Notes

- Auth is a `userId` column + JWT (`@fastify/jwt`, `bcryptjs` for password hashing) — see the API table above. The Flutter client needs to add a login/register screen and send the returned `token` as `Authorization: Bearer <token>` on every request.
- All aggregation (monthly totals, category breakdowns for charts) still happens client-side in the Flutter app, same as today — the API only serves raw transactions, so no behavior change is needed there beyond swapping the data source.
