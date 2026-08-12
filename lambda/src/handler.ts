import type { SQSHandler, SQSBatchResponse } from 'aws-lambda';
import { sendPaymentReceiptEmail } from './email.service.js';
import type { PaymentReceiptEmailJob } from './types.js';

/**
 * AWS Lambda handler triggered by SQS Event Source Mapping.
 *
 * AWS automatically:
 *   - Polls the SQS queue (long-poll, configurable batch size)
 *   - Invokes this function with up to `batchSize` records at once
 *   - Deletes messages from the queue after a successful invocation
 *   - Re-drives only the FAILED records (via batchItemFailures) to the DLQ
 *     — the rest of the batch is deleted normally
 *
 * This replaces the manual long-polling loop in worker.ts. Key advantages:
 *   - No always-on process needed (zero idle cost)
 *   - Partial-batch failure support: if 1 of 10 messages fails, only that 1
 *     is retried — not the whole batch (requires ReportBatchItemFailures on the ESM)
 *   - Auto-scaling: AWS spins up more Lambda instances as queue depth grows
 */
export const handler: SQSHandler = async (event): Promise<SQSBatchResponse> => {
  console.log(`Processing SQS batch of ${event.Records.length} record(s)`);

  const batchItemFailures: SQSBatchResponse['batchItemFailures'] = [];

  for (const record of event.Records) {
    try {
      const job = JSON.parse(record.body) as PaymentReceiptEmailJob;

      console.log({ paymentId: job.paymentId, email: job.email, messageId: record.messageId }, 'Sending payment receipt email');

      await sendPaymentReceiptEmail(job);

      console.log({ paymentId: job.paymentId }, 'Payment receipt email sent successfully');
    } catch (err) {
      // Log the failure but do NOT throw — throwing would fail the entire batch.
      // Instead, report this record's messageId as a failed item so AWS re-drives
      // only this message after its visibility timeout expires.
      console.error({
        err,
        messageId: record.messageId,
        body: record.body,
      }, 'Failed to process SQS record — will be retried or sent to DLQ');

      batchItemFailures.push({ itemIdentifier: record.messageId });
    }
  }

  // Returning batchItemFailures tells SQS which messages to re-enqueue.
  // An empty array (all succeeded) means all messages are deleted from the queue.
  return { batchItemFailures };
};
