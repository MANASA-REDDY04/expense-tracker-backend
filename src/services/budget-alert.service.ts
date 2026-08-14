import { PublishCommand } from '@aws-sdk/client-sns';
import { Decimal } from '@prisma/client/runtime/library';
import { sns } from '../lib/sns.js';
import { prisma } from '../lib/prisma.js';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';

/**
 * After every new EXPENSE transaction is created, call this function.
 *
 * It fetches the user's profile, sums their current-month expenses, and
 * publishes an alert to the SNS budget-alert topic when they cross
 * BUDGET_ALERT_THRESHOLD_PERCENT of MONTHLY_BUDGET_LIMIT.
 *
 * SNS fans the message out to all subscribers on the topic automatically:
 *   - Email subscribers receive it directly (no Lambda needed)
 *   - SMS, Lambda, SQS, or HTTP subscribers can be added at any time
 *
 * This function NEVER throws — a failed alert must not affect the calling
 * transaction route.
 */
export async function checkAndAlertBudget(userId: string): Promise<void> {
  // Skip if SNS is not configured (local dev / CI)
  if (!env.SNS_BUDGET_ALERT_TOPIC_ARN) {
    logger.debug({ userId }, 'budget-alert: SNS_BUDGET_ALERT_TOPIC_ARN not set — skipping');
    return;
  }

  const budgetLimit  = parseFloat(env.MONTHLY_BUDGET_LIMIT);
  const thresholdPct = parseFloat(env.BUDGET_ALERT_THRESHOLD_PERCENT);
  const alertAt      = (budgetLimit * thresholdPct) / 100;

  try {
    // Fetch user (we need email + name for the alert message)
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      logger.warn({ userId }, 'budget-alert: user not found — skipping');
      return;
    }

    // Sum all EXPENSE transactions for the current calendar month
    const now        = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const monthEnd   = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);

    const aggregate = await prisma.transaction.aggregate({
      where: {
        userId,
        type: 'expense',
        date: { gte: monthStart, lte: monthEnd },
      },
      _sum: { amount: true },
    });

    const totalSpent = (aggregate._sum.amount as Decimal | null)?.toNumber() ?? 0;
    const percentage = Math.round((totalSpent / budgetLimit) * 100);

    logger.debug(
      { userId, totalSpent, budgetLimit, percentage, thresholdPct },
      'budget-alert: monthly spend check',
    );

    // Only fire the alert when the threshold has been crossed
    if (totalSpent < alertAt) return;

    // ── Publish to SNS ────────────────────────────────────────────────────────
    // Subject is shown as the email subject line for email subscribers.
    // Message body is JSON so any Lambda/SQS consumer can parse it easily.
    // MessageAttributes allow filter policies on SNS subscriptions.
    const displayName = user.fullName ?? user.email;
    const subject     = `⚠️ Budget Alert — You've used ${percentage}% of your monthly budget`;

    const message = JSON.stringify({
      alertType:    'budget_threshold_crossed',
      userId,
      userEmail:    user.email,
      userName:     displayName,
      totalSpent:   totalSpent.toFixed(2),
      budgetLimit:  budgetLimit.toFixed(2),
      percentage,
      threshold:    thresholdPct,
      currency:     'INR',
      month:        `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`,
      alertedAt:    now.toISOString(),
      humanMessage: [
        `Hi ${displayName},`,
        `You've spent ₹${totalSpent.toFixed(2)} this month,`,
        `which is ${percentage}% of your ₹${budgetLimit.toFixed(2)} budget.`,
        percentage >= 100
          ? 'You have exceeded your budget!'
          : `You have ₹${(budgetLimit - totalSpent).toFixed(2)} remaining.`,
      ].join(' '),
    });

    await sns.send(
      new PublishCommand({
        TopicArn:          env.SNS_BUDGET_ALERT_TOPIC_ARN,
        Subject:           subject,
        Message:           message,
        MessageAttributes: {
          alertType: { DataType: 'String', StringValue: 'budget_threshold_crossed' },
          userId:    { DataType: 'String', StringValue: userId },
        },
      }),
    );

    logger.info(
      { userId, totalSpent, percentage, topicArn: env.SNS_BUDGET_ALERT_TOPIC_ARN },
      'budget-alert: SNS alert published successfully',
    );
  } catch (err) {
    // Log but never throw — a broken SNS call must not affect the expense API
    logger.error({ err, userId }, 'budget-alert: failed to publish SNS alert');
  }
}
