import type { SQSHandler, SQSBatchResponse } from 'aws-lambda';
import { sendPaymentReceiptEmail, sendWeeklySummaryEmail } from './email.service.js';
import type { EmailJob } from './types.js';

/**
 * AWS Lambda handler triggered by SQS Event Source Mapping.
 *
 * Handles two job types dispatched into the same queue:
 *   - payment_receipt  → sent by email-queue.service.ts after a payment succeeds
 *   - weekly_summary   → sent by the weekly-summary Lambda triggered by EventBridge
 *
 * AWS automatically:
 *   - Polls the SQS queue (long-poll, configurable batch size)
 *   - Invokes this function with up to `batchSize` records at once
 *   - Deletes messages from the queue after a successful invocation
 *   - Re-drives only the FAILED records (via batchItemFailures) to the DLQ
 *     — the rest of the batch is deleted normally
 */
export const handler: SQSHandler = async (event): Promise<SQSBatchResponse> => {
  console.log(`Processing SQS batch of ${event.Records.length} record(s)`);

  const batchItemFailures: SQSBatchResponse['batchItemFailures'] = [];

  for (const record of event.Records) {
    try {
      const job = JSON.parse(record.body) as EmailJob;

      // Dispatch to the correct sender based on jobType.
      // Messages without a jobType are treated as payment_receipt for
      // backward compatibility with any messages already in the queue.
      const jobType = job.jobType ?? 'payment_receipt';

      if (jobType === 'weekly_summary') {
        console.log({ email: job.email, messageId: record.messageId }, 'Sending weekly summary email');
        await sendWeeklySummaryEmail(job as import('./types.js').WeeklySummaryEmailJob);
        console.log({ email: job.email }, 'Weekly summary email sent successfully');
      } else {
        const receiptJob = job as import('./types.js').PaymentReceiptEmailJob;
        console.log({ paymentId: receiptJob.paymentId, email: receiptJob.email, messageId: record.messageId }, 'Sending payment receipt email');
        await sendPaymentReceiptEmail(receiptJob);
        console.log({ paymentId: receiptJob.paymentId }, 'Payment receipt email sent successfully');
      }
    } catch (err) {
      // Log the failure but do NOT throw — throwing would fail the entire batch.
      // Instead, report this record's messageId as a failed item so AWS re-drives
      // only this message after its visibility timeout expires.
      console.error(
        { err, messageId: record.messageId, body: record.body },
        'Failed to process SQS record — will be retried or sent to DLQ',
      );

      batchItemFailures.push({ itemIdentifier: record.messageId });
    }
  }

  // Returning batchItemFailures tells SQS which messages to re-enqueue.
  // An empty array (all succeeded) means all messages are deleted from the queue.
  return { batchItemFailures };
};
