/**
 * @deprecated
 * This long-polling worker has been superseded by the AWS Lambda function in `lambda/`.
 *
 * The Lambda is triggered automatically by SQS Event Source Mapping — no always-on
 * process is needed. See `lambda/src/handler.ts` for the replacement implementation
 * and `lambda/build.mjs` for how to build and deploy it.
 *
 * This file is kept for local development fallback only. You can safely delete it
 * once the Lambda is confirmed working in production.
 */
import { ReceiveMessageCommand, DeleteMessageCommand } from '@aws-sdk/client-sqs';
import { sqs } from './lib/sqs.js';
import { env } from './config/env.js';
import { logger } from './lib/logger.js';
import { sendPaymentReceiptEmail } from './services/email.service.js';
import type { PaymentReceiptEmailJob } from './types/payment-email-job.js';

let stopping = false;

/**
 * Long-polls SQS_PAYMENT_EMAIL_QUEUE_URL and sends the payment receipt email
 * for each job. Messages are only deleted after a successful send — a failed
 * send leaves the message in the queue to be retried once its visibility
 * timeout expires. Configure a redrive policy (DLQ) on the queue in AWS so a
 * poison message doesn't retry forever.
 */
async function run(): Promise<void> {
  if (!env.SQS_PAYMENT_EMAIL_QUEUE_URL) {
    logger.fatal('worker: SQS_PAYMENT_EMAIL_QUEUE_URL is not set — see README → "Payment receipt emails"');
    process.exit(1);
  }

  logger.info('worker: started, polling for payment receipt email jobs');

  while (!stopping) {
    const { Messages } = await sqs.send(
      new ReceiveMessageCommand({
        QueueUrl: env.SQS_PAYMENT_EMAIL_QUEUE_URL,
        MaxNumberOfMessages: 10,
        WaitTimeSeconds: 20, // long poll — avoids hammering SQS when idle
        VisibilityTimeout: 30,
      }),
    );

    for (const message of Messages ?? []) {
      try {
        const job: PaymentReceiptEmailJob = JSON.parse(message.Body ?? '{}');
        await sendPaymentReceiptEmail(job);

        await sqs.send(
          new DeleteMessageCommand({
            QueueUrl: env.SQS_PAYMENT_EMAIL_QUEUE_URL,
            ReceiptHandle: message.ReceiptHandle,
          }),
        );
        logger.info({ paymentId: job.paymentId, email: job.email }, 'worker: receipt email sent');
      } catch (err) {
        logger.error({ err, messageId: message.MessageId }, 'worker: failed to process message — will retry after visibility timeout');
      }
    }
  }

  logger.info('worker: stopped');
}

function shutdown(signal: string) {
  logger.info({ signal }, 'worker: shutting down after current poll');
  stopping = true;
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('unhandledRejection', (reason) => {
  logger.error({ err: reason }, 'worker: unhandled rejection');
});

run();
