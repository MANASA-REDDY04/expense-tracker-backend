-- Migration: add_users_and_webhooks
-- Adds:
--   1. `users` table + `user_id` FK on transactions/payments (multi-user support)
--   2. PaymentProvider enum + `webhook_events` table (raw inbound webhook log)

-- Step 1: Create the users table
CREATE TABLE "users" (
    "id"            TEXT NOT NULL,
    "email"         TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "full_name"     TEXT,
    "created_at"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at"    TIMESTAMP(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- Step 2: Backfill a placeholder account so pre-existing rows (seeded before
-- multi-user support existed) have someone to belong to.
INSERT INTO "users" ("id", "email", "password_hash", "full_name", "updated_at")
VALUES ('legacy-user', 'legacy@expense-tracker.local', 'unusable-hash', 'Legacy Data', CURRENT_TIMESTAMP);

-- Step 3: Add user_id to transactions/payments, backfill, then enforce NOT NULL
ALTER TABLE "transactions" ADD COLUMN "user_id" TEXT;
UPDATE "transactions" SET "user_id" = 'legacy-user' WHERE "user_id" IS NULL;
ALTER TABLE "transactions" ALTER COLUMN "user_id" SET NOT NULL;

ALTER TABLE "payments" ADD COLUMN "user_id" TEXT;
UPDATE "payments" SET "user_id" = 'legacy-user' WHERE "user_id" IS NULL;
ALTER TABLE "payments" ALTER COLUMN "user_id" SET NOT NULL;

CREATE INDEX "transactions_user_id_idx" ON "transactions"("user_id");
CREATE INDEX "payments_user_id_idx" ON "payments"("user_id");

ALTER TABLE "transactions" ADD CONSTRAINT "transactions_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "payments" ADD CONSTRAINT "payments_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

-- Step 4: Create the PaymentProvider enum
CREATE TYPE "PaymentProvider" AS ENUM ('razorpay', 'apple_iap', 'google_play');

-- Step 5: Create the webhook_events table — raw log of every inbound
-- payment-provider webhook, stored before we act on it. Deduplicated on
-- (provider, provider_event_id) so retried deliveries are safe to re-process.
CREATE TABLE "webhook_events" (
    "id"                TEXT NOT NULL,
    "provider"          "PaymentProvider" NOT NULL,
    "event_type"        TEXT NOT NULL,
    "provider_event_id" TEXT,
    "payload"           JSONB NOT NULL,
    "processed"         BOOLEAN NOT NULL DEFAULT false,
    "processed_at"      TIMESTAMP(3),
    "error_message"     TEXT,
    "created_at"        TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "webhook_events_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "uq_webhook_event" ON "webhook_events"("provider", "provider_event_id");

CREATE INDEX "idx_webhook_events_unprocessed" ON "webhook_events"("processed")
    WHERE ("processed" = false);
