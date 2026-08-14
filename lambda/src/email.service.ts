import nodemailer from 'nodemailer';
import type { PaymentReceiptEmailJob, WeeklySummaryEmailJob } from './types.js';

/**
 * Self-contained email sender for the Lambda environment.
 * Reads SMTP credentials directly from process.env (set in Lambda → Configuration → Environment variables).
 *
 * Intentionally does NOT depend on envalid or the main app's config/env.ts
 * so this package stays lightweight and truly standalone.
 */

let _transporter: nodemailer.Transporter | null = null;

function getTransporter(): nodemailer.Transporter {
  if (!_transporter) {
    const port = parseInt(process.env.SMTP_PORT ?? '587', 10);
    _transporter = nodemailer.createTransport({
      host: process.env.SMTP_SERVER,
      port,
      secure: port === 465,
      auth: {
        user: process.env.SMTP_USERNAME,
        pass: process.env.SMTP_PASSWORD,
      },
    });
  }
  return _transporter;
}

export async function sendPaymentReceiptEmail(job: PaymentReceiptEmailJob): Promise<void> {
  const paidAt = new Date(job.paidAt).toLocaleString('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });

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
    from: process.env.FROM_EMAIL,
    to: job.email,
    subject: `Payment received — ${job.currency} ${job.amount}`,
    html,
  });
}

export async function sendWeeklySummaryEmail(job: WeeklySummaryEmailJob): Promise<void> {
  const fmt = (iso: string) =>
    new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

  const weekRange  = `${fmt(job.weekStart)} – ${fmt(job.weekEnd)}`;
  const netNum     = parseFloat(job.netBalance);
  const netColor   = netNum >= 0 ? '#16a34a' : '#dc2626';
  const netPrefix  = netNum >= 0 ? '+' : '';

  const topCategoryRows = job.topCategories
    .map(
      (c) =>
        `<tr>
          <td style="padding:6px 0;color:#374151;">${c.label}</td>
          <td style="padding:6px 0;text-align:right;font-weight:600;">₹${c.amount}</td>
        </tr>`,
    )
    .join('');

  const html = `
    <div style="font-family:sans-serif;max-width:520px;margin:0 auto;color:#111827;">
      <div style="background:#4f46e5;padding:24px 32px;border-radius:12px 12px 0 0;">
        <h1 style="margin:0;color:#fff;font-size:22px;">📊 Weekly Spending Summary</h1>
        <p style="margin:6px 0 0;color:#c7d2fe;font-size:14px;">${weekRange}</p>
      </div>

      <div style="background:#f9fafb;padding:24px 32px;">
        <p style="margin:0 0 16px;">Hi ${job.fullName ?? 'there'},</p>
        <p style="margin:0 0 24px;color:#6b7280;">Here's your spending recap for last week:</p>

        <!-- Summary Cards -->
        <table style="width:100%;border-collapse:collapse;margin-bottom:24px;">
          <tr>
            <td style="width:33%;padding:12px;background:#fff;border:1px solid #e5e7eb;border-radius:8px;text-align:center;">
              <div style="font-size:12px;color:#6b7280;margin-bottom:4px;">EXPENSES</div>
              <div style="font-size:20px;font-weight:700;color:#dc2626;">₹${job.totalExpenses}</div>
            </td>
            <td style="width:4%;"></td>
            <td style="width:33%;padding:12px;background:#fff;border:1px solid #e5e7eb;border-radius:8px;text-align:center;">
              <div style="font-size:12px;color:#6b7280;margin-bottom:4px;">INCOME</div>
              <div style="font-size:20px;font-weight:700;color:#16a34a;">₹${job.totalIncome}</div>
            </td>
            <td style="width:4%;"></td>
            <td style="width:33%;padding:12px;background:#fff;border:1px solid #e5e7eb;border-radius:8px;text-align:center;">
              <div style="font-size:12px;color:#6b7280;margin-bottom:4px;">NET</div>
              <div style="font-size:20px;font-weight:700;color:${netColor};">${netPrefix}₹${Math.abs(netNum).toFixed(2)}</div>
            </td>
          </tr>
        </table>

        <!-- Top Categories -->
        ${topCategoryRows ? `
        <h3 style="margin:0 0 12px;font-size:14px;color:#374151;text-transform:uppercase;letter-spacing:.05em;">Top Spending Categories</h3>
        <table style="width:100%;border-collapse:collapse;background:#fff;border:1px solid #e5e7eb;border-radius:8px;overflow:hidden;margin-bottom:24px;">
          ${topCategoryRows}
        </table>` : ''}

        <p style="margin:0;font-size:13px;color:#9ca3af;">
          ${job.transactionCount} transaction${job.transactionCount !== 1 ? 's' : ''} recorded this week.
        </p>
      </div>

      <div style="background:#e0e7ff;padding:16px 32px;border-radius:0 0 12px 12px;text-align:center;">
        <p style="margin:0;font-size:12px;color:#4338ca;">Expense Tracker · Weekly Digest</p>
      </div>
    </div>
  `;

  await getTransporter().sendMail({
    from: process.env.FROM_EMAIL,
    to: job.email,
    subject: `📊 Your Weekly Spending Summary — ${weekRange}`,
    html,
  });
}
