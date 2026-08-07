-- Migration: add_payment_model
-- Adds:
--   1. PaymentStatus enum
--   2. payments table (tracks Razorpay order lifecycle)
--   3. payment_id FK column on transactions (links expense back to payment)

-- Step 1: Create the PaymentStatus enum
CREATE TYPE "PaymentStatus" AS ENUM ('created', 'paid', 'failed');

-- Step 2: Create the payments table
-- This stores every Razorpay order we create.
-- status starts as 'created', becomes 'paid' after signature verification.
CREATE TABLE "payments" (
    "id"                   TEXT NOT NULL,
    "razorpay_order_id"    TEXT NOT NULL,
    "amount"               DECIMAL(12,2) NOT NULL,
    "currency"             TEXT NOT NULL DEFAULT 'INR',
    "status"               "PaymentStatus" NOT NULL DEFAULT 'created',
    "category_id"          TEXT NOT NULL,
    "note"                 TEXT NOT NULL DEFAULT '',
    "razorpay_payment_id"  TEXT,
    "razorpay_signature"   TEXT,
    "created_at"           TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at"           TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- Step 3: Add indexes on payments for fast lookups
CREATE UNIQUE INDEX "payments_razorpay_order_id_key" ON "payments"("razorpay_order_id");
CREATE INDEX "payments_razorpay_order_id_idx"        ON "payments"("razorpay_order_id");
CREATE INDEX "payments_status_idx"                   ON "payments"("status");

-- Step 4: Add the payment_id foreign key column to the transactions table
-- It is nullable (TEXT) because most transactions are added manually, not via Razorpay.
ALTER TABLE "transactions" ADD COLUMN "payment_id" TEXT;

-- Step 5: Unique constraint — one payment creates exactly one transaction
CREATE UNIQUE INDEX "transactions_payment_id_key" ON "transactions"("payment_id");

-- Step 6: Foreign key constraint — payment_id references payments.id
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_payment_id_fkey"
    FOREIGN KEY ("payment_id") REFERENCES "payments"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
