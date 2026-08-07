/** Shape of the message body sent to SQS_PAYMENT_EMAIL_QUEUE_URL and read back by the worker. */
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
