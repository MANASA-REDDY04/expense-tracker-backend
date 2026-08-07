import nodemailer from 'nodemailer';
import { env } from '../config/env.js';
import type { PaymentReceiptEmailJob } from '../types/payment-email-job.js';

let _transporter: nodemailer.Transporter | null = null;

function getTransporter(): nodemailer.Transporter {
  if (!_transporter) {
    _transporter = nodemailer.createTransport({
      host: env.SMTP_SERVER,
      port: env.SMTP_PORT,
      secure: env.SMTP_PORT === 465,
      auth: { user: env.SMTP_USERNAME, pass: env.SMTP_PASSWORD },
    });
  }
  return _transporter;
}

export async function sendPaymentReceiptEmail(job: PaymentReceiptEmailJob): Promise<void> {
  const paidAt = new Date(job.paidAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });

  const html = `
    <div style="font-family: sans-serif; max-width: 480px; margin: 0 auto;">
      <h2>Payment received</h2>
      <p>Hi ${job.fullName ?? 'there'},</p>
      <p>We've logged a new expense from your payment:</p>
      <table style="width: 100%; border-collapse: collapse;">
        <tr><td style="padding: 4px 0; color: #666;">Amount</td><td style="padding: 4px 0; text-align: right;"><strong>${job.currency} ${job.amount}</strong></td></tr>
        <tr><td style="padding: 4px 0; color: #666;">Category</td><td style="padding: 4px 0; text-align: right;">${job.categoryLabel}</td></tr>
        ${job.note ? `<tr><td style="padding: 4px 0; color: #666;">Note</td><td style="padding: 4px 0; text-align: right;">${job.note}</td></tr>` : ''}
        <tr><td style="padding: 4px 0; color: #666;">Date</td><td style="padding: 4px 0; text-align: right;">${paidAt}</td></tr>
        <tr><td style="padding: 4px 0; color: #666;">Payment ID</td><td style="padding: 4px 0; text-align: right; font-family: monospace;">${job.paymentId}</td></tr>
      </table>
    </div>
  `;

  await getTransporter().sendMail({
    from: env.FROM_EMAIL,
    to: job.email,
    subject: `Payment received — ${job.currency} ${job.amount}`,
    html,
  });
}
