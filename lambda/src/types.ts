/**
 * Shape of the SQS message body enqueued by email-queue.service.ts for payment receipts.
 * Must stay in sync with expense-tracker-backend/src/types/payment-email-job.ts.
 */
export interface PaymentReceiptEmailJob {
  jobType?: 'payment_receipt'; // optional for backward-compat with existing messages
  paymentId: string;
  email: string;
  fullName: string | null;
  amount: string;
  currency: string;
  categoryLabel: string;
  note: string;
  paidAt: string;
}

/**
 * Shape of the SQS message body enqueued by the weekly-summary EventBridge Lambda.
 * The main SQS handler (handler.ts) dispatches to sendWeeklySummaryEmail when
 * it sees jobType === 'weekly_summary'.
 */
export interface WeeklySummaryEmailJob {
  jobType: 'weekly_summary';
  email: string;
  fullName: string | null;
  weekStart: string;   // ISO date string — Monday of the summarised week
  weekEnd: string;     // ISO date string — Sunday of the summarised week
  totalExpenses: string;   // decimal string in INR
  totalIncome: string;     // decimal string in INR
  netBalance: string;      // totalIncome - totalExpenses
  transactionCount: number;
  topCategories: Array<{ label: string; amount: string }>;
}

/** Union of all job types the SQS email Lambda understands. */
export type EmailJob = PaymentReceiptEmailJob | WeeklySummaryEmailJob;
