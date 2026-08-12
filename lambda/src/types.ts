/**
 * Shape of the SQS message body enqueued by email-queue.service.ts.
 * Must stay in sync with expense-tracker-backend/src/types/payment-email-job.ts.
 */
export interface PaymentReceiptEmailJob {
  paymentId: string;
  email: string;
  fullName: string | null;
  amount: string;
  currency: string;
  categoryLabel: string;
  note: string;
  paidAt: string;
}
