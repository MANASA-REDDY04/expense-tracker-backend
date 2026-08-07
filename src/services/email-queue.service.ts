import { SendMessageCommand } from '@aws-sdk/client-sqs';
import { sqs } from '../lib/sqs.js';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';
import type { PaymentReceiptEmailJob } from '../types/payment-email-job.js';

/**
 * Enqueues a "payment succeeded" email job. Never throws — a payment has
 * already been confirmed by this point, so a queueing hiccup should be
 * logged, not turned into a failed payment response.
 */
export async function enqueuePaymentReceiptEmail(job: PaymentReceiptEmailJob): Promise<void> {
  if (!env.SQS_PAYMENT_EMAIL_QUEUE_URL) {
    logger.warn({ paymentId: job.paymentId }, 'email-queue.enqueuePaymentReceiptEmail: SQS_PAYMENT_EMAIL_QUEUE_URL not set — skipping');
    return;
  }

  try {
    await sqs.send(
      new SendMessageCommand({
        QueueUrl: env.SQS_PAYMENT_EMAIL_QUEUE_URL,
        MessageBody: JSON.stringify(job),
      }),
    );
  } catch (err) {
    logger.error({ err, paymentId: job.paymentId }, 'email-queue.enqueuePaymentReceiptEmail: failed to enqueue');
  }
}
