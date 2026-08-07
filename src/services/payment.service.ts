import crypto from 'crypto';
import { prisma } from '../lib/prisma.js';
import { razorpay } from '../lib/razorpay.js';
import { env } from '../config/env.js';
import * as webhookService from './webhook.service.js';
import { enqueuePaymentReceiptEmail } from './email-queue.service.js';
import type { CreateOrderInput, VerifyPaymentInput } from '../schemas/payment.schema.js';
import type { Payment, User } from '@prisma/client';

// Prisma's transactional client — same as the full client but without
// lifecycle methods that cannot be called inside a transaction.
type TxClient = Omit<typeof prisma, '$connect' | '$disconnect' | '$on' | '$transaction' | '$use' | '$extends'>;

/** Looks up the category label and enqueues the receipt email for a just-paid payment. */
async function queueReceiptEmail(payment: Payment & { user: User }): Promise<void> {
  const category = await prisma.category.findUnique({ where: { id: payment.categoryId } });

  await enqueuePaymentReceiptEmail({
    paymentId: payment.id,
    email: payment.user.email,
    fullName: payment.user.fullName,
    amount: payment.amount.toString(),
    currency: payment.currency,
    categoryLabel: category?.label ?? payment.categoryId,
    note: payment.note,
    paidAt: new Date().toISOString(),
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// createOrder — called by the Flutter app when user taps "Pay Now"
//
// This is always STEP 1 regardless of how you process the payment.
// It creates a "payment intent" on Razorpay and saves a pending record in our DB.
// The Flutter app uses the returned orderId + keyId to open Razorpay's checkout UI.
// ─────────────────────────────────────────────────────────────────────────────
export async function createOrder(userId: string, input: CreateOrderInput) {
  // Razorpay requires amount in PAISE (smallest INR unit). ₹1 = 100 paise.
  const amountInPaise = Math.round(input.amount * 100);

  // Ask Razorpay to create an order. Razorpay returns a unique order_id.
  const razorpayOrder = await razorpay.orders.create({
    amount:   amountInPaise,
    currency: 'INR',
    receipt:  `exp_${Date.now()}`,  // short internal reference, max 40 chars
  });

  // Save the pending payment in our DB. Status starts as "created".
  // It will become "paid" later — when Razorpay fires the webhook.
  await prisma.payment.create({
    data: {
      razorpayOrderId: razorpayOrder.id,
      amount:          input.amount,     // store in rupees for readability
      currency:        'INR',
      status:          'created',
      categoryId:      input.categoryId,
      note:            input.note,
      userId,
    },
  });

  // Return these to the Flutter app so it can open Razorpay's checkout sheet
  return {
    orderId:  razorpayOrder.id,  // the Flutter SDK needs this
    keyId:    env.RAZORPAY_KEY_ID, // the Flutter SDK needs this
    amount:   amountInPaise,       // must be in paise for the SDK
    currency: 'INR',
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// verifyPayment — called by the FLUTTER APP right after Razorpay's checkout
// UI reports success on the user's device.
//
// This is a FALLBACK/FAST-PATH alongside handleWebhook below, not a replacement:
//   - handleWebhook is the source of truth and fires from Razorpay's servers,
//     so it works even if the user's app crashes or loses internet right after
//     paying. But it depends on Razorpay reaching OUR server, which can be
//     delayed (queued) or never arrive (misconfigured webhook URL, outage).
//   - verifyPayment lets the app confirm payment success itself, using the
//     order/payment/signature trio the Razorpay SDK hands back to it, so the
//     UI doesn't have to sit around waiting on a webhook that may be slow.
//   - Whichever of the two arrives first does the DB write; the payment.status
//     check below makes the second arrival a safe no-op either way.
// ─────────────────────────────────────────────────────────────────────────────
export async function verifyPayment(userId: string, input: VerifyPaymentInput) {
  const { razorpayOrderId, razorpayPaymentId, razorpaySignature } = input;

  // ── STEP 1: VERIFY THE SIGNATURE ─────────────────────────────────────────
  // Unlike the webhook (which signs the raw request body with the WEBHOOK
  // secret), Razorpay's checkout flow signs "orderId|paymentId" with your
  // KEY secret. Anyone could otherwise POST made-up ids to this endpoint and
  // get a free expense logged as "paid" — this check is what stops that.
  const expectedSignature = crypto
    .createHmac('sha256', env.RAZORPAY_KEY_SECRET)
    .update(`${razorpayOrderId}|${razorpayPaymentId}`)
    .digest('hex');

  const receivedBuf = Buffer.from(razorpaySignature, 'hex');
  const expectedBuf = Buffer.from(expectedSignature, 'hex');

  const isValid =
    receivedBuf.length === expectedBuf.length &&
    crypto.timingSafeEqual(receivedBuf, expectedBuf);

  if (!isValid) {
    throw Object.assign(new Error('Invalid payment signature'), { statusCode: 400 });
  }

  // ── STEP 2: FIND THE PENDING PAYMENT IN OUR DB ───────────────────────────
  const payment = await prisma.payment.findUnique({
    where: { razorpayOrderId },
    include: { user: true },
  });

  if (!payment || payment.userId !== userId) {
    throw Object.assign(new Error('Payment not found'), { statusCode: 404 });
  }

  if (payment.status === 'paid') {
    // The webhook (or an earlier call to this endpoint) already processed
    // this payment — nothing left to do.
    return { verified: true, alreadyProcessed: true };
  }

  // ── STEP 3: ATOMIC DB WRITE (same shape as handleWebhook) ────────────────
  await prisma.$transaction(async (tx: TxClient) => {
    await tx.payment.update({
      where: { id: payment.id },
      data: {
        status:            'paid',
        razorpayPaymentId,
        razorpaySignature,
      },
    });

    await tx.transaction.create({
      data: {
        amount:     payment.amount,
        type:       'expense',
        categoryId: payment.categoryId,
        note:       payment.note,
        date:       new Date(),
        paymentId:  payment.id,
        userId:     payment.userId,
      },
    });
  });

  await queueReceiptEmail(payment);

  return { verified: true, alreadyProcessed: false };
}

// ─────────────────────────────────────────────────────────────────────────────
// handleWebhook — called by RAZORPAY'S SERVERS, not by the Flutter app
//
// After a user pays, Razorpay sends a POST request to your webhook URL.
// This function does two things:
//   1. Verifies the request actually came from Razorpay (signature check)
//   2. Creates the expense transaction in our database
//
// This is the production-grade approach because:
//   - Works even if the user closes the app immediately after paying
//   - Works if the user's phone loses internet after payment
//   - Razorpay automatically retries if your server is temporarily down
// ─────────────────────────────────────────────────────────────────────────────
export async function handleWebhook(
  rawBody: string,          // the raw bytes of the HTTP request body (as a string)
  razorpaySignature: string // value of the X-Razorpay-Signature header
) {
  // ── STEP 1: VERIFY THE SIGNATURE ─────────────────────────────────────────
  // Razorpay signs every webhook request with your RAZORPAY_WEBHOOK_SECRET.
  // It computes: HMAC_SHA256(requestBody, webhookSecret) and puts it in the header.
  // We recompute the same hash and compare. If they match → request is genuine.
  // If they don't match → someone is faking a webhook → reject it.
  const expectedSignature = crypto
    .createHmac('sha256', env.RAZORPAY_WEBHOOK_SECRET)
    .update(rawBody)
    .digest('hex');

  // timingSafeEqual prevents "timing attacks" — always use this instead of ===
  // A timing attack exploits the fact that === stops comparing at the first
  // difference, leaking information about the secret. timingSafeEqual always
  // takes the same time regardless of where strings differ.
  const receivedBuf = Buffer.from(razorpaySignature, 'hex');
  const expectedBuf = Buffer.from(expectedSignature, 'hex');

  const isValid =
    receivedBuf.length === expectedBuf.length &&
    crypto.timingSafeEqual(receivedBuf, expectedBuf);

  if (!isValid) {
    throw Object.assign(new Error('Invalid webhook signature'), { statusCode: 400 });
  }

  // ── STEP 2: PARSE THE EVENT ───────────────────────────────────────────────
  // Razorpay sends many event types (payment.failed, order.paid, refund.created…)
  // We only care about payment.captured — that's a confirmed, successful payment.
  const body      = JSON.parse(rawBody);
  const eventType = body.event as string;
  // Razorpay includes `event_id` for de-duplication; fall back to a
  // synthetic id on the rare payload that omits it.
  const eventId   = (body.event_id as string) ?? `${eventType}_${Date.now()}`;

  // ── STEP 3: STORE THE RAW EVENT (dedupe retried deliveries) ──────────────
  const webhookId = await webhookService.storeWebhookEvent('razorpay', eventType, eventId, body);
  if (!webhookId) {
    // Same (provider, eventId) already stored — Razorpay retried delivery.
    return { received: true, processed: false };
  }

  try {
    const result = await processPaymentCapturedEvent(eventType, body);
    await webhookService.markWebhookProcessed(webhookId);
    return result;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await webhookService.markWebhookProcessed(webhookId, message);
    throw err;
  }
}

async function processPaymentCapturedEvent(eventType: string, body: any) {
  if (eventType !== 'payment.captured') {
    // Not our event — acknowledge it so Razorpay stops retrying, but do nothing
    return { received: true, processed: false };
  }

  const entity    = body.payload.payment.entity;
  const orderId   = entity.order_id; // the order_xxx we created in createOrder()
  const paymentId = entity.id;       // new pay_xxx assigned by Razorpay after payment

  // ── FIND THE PENDING PAYMENT IN OUR DB ───────────────────────────────────
  const payment = await prisma.payment.findUnique({
    where: { razorpayOrderId: orderId },
    include: { user: true },
  });

  if (!payment) {
    // The order_id doesn't exist in our DB — shouldn't happen, but acknowledge safely
    return { received: true, processed: false };
  }

  if (payment.status === 'paid') {
    // Already processed — Razorpay may send the same event twice (it retries).
    // Returning 200 tells Razorpay "got it, stop retrying".
    return { received: true, processed: false };
  }

  // ── ATOMIC DB WRITE ───────────────────────────────────────────────────────
  // prisma.$transaction runs BOTH operations together.
  // Either BOTH succeed or BOTH fail — never half-done.
  // This is critical for financial data: we never want a "paid" status
  // without a matching expense transaction, or vice versa.
  await prisma.$transaction(async (tx: TxClient) => {
    // Mark the payment record as paid
    await tx.payment.update({
      where: { id: payment.id },
      data: {
        status:            'paid',
        razorpayPaymentId: paymentId,
      },
    });

    // Auto-create the expense transaction in the tracker
    await tx.transaction.create({
      data: {
        amount:     payment.amount,
        type:       'expense',       // payments are always expenses
        categoryId: payment.categoryId,
        note:       payment.note,
        date:       new Date(),
        paymentId:  payment.id,      // link back to the payment record
        userId:     payment.userId,
      },
    });
  });

  await queueReceiptEmail(payment);

  // Always respond with 200 quickly — Razorpay retries if it doesn't get
  // a fast response. We fire-and-forget the DB write above, but since
  // $transaction is awaited, we're safe.
  return { received: true, processed: true };
}
