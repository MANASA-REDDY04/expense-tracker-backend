import type { ScheduledHandler } from 'aws-lambda';
import { SQSClient, SendMessageCommand } from '@aws-sdk/client-sqs';
import { PrismaClient, Prisma } from '@prisma/client';
import type { WeeklySummaryEmailJob } from './types.js';

/**
 * EventBridge Scheduled Lambda — Weekly Spending Summary
 *
 * Triggered every Monday at 9:00 AM IST by an EventBridge Scheduler rule.
 * (EventBridge schedules run in UTC; 9 AM IST = 3:30 AM UTC)
 *
 * What it does:
 *   1. Finds all users who had at least one transaction in the past 7 days
 *   2. Calculates each user's weekly totals (income, expenses, net)
 *   3. Finds their top 3 spending categories
 *   4. Enqueues a WeeklySummaryEmailJob into SQS
 *   5. The existing email Lambda (handler.ts) picks it up and sends the email
 *
 * This Lambda needs these environment variables:
 *   DATABASE_URL              — same Postgres connection string as the main app
 *   SQS_PAYMENT_EMAIL_QUEUE_URL — same queue the email Lambda reads from
 *   AWS_REGION                — e.g. ap-south-1
 */

const prisma = new PrismaClient();
const sqs    = new SQSClient({ region: process.env.AWS_REGION ?? 'ap-south-1' });

export const handler: ScheduledHandler = async (event) => {
  console.log('weekly-summary: EventBridge event received', { time: event.time });

  const sqsQueueUrl = process.env.SQS_PAYMENT_EMAIL_QUEUE_URL;
  if (!sqsQueueUrl) {
    console.error('weekly-summary: SQS_PAYMENT_EMAIL_QUEUE_URL is not set — aborting');
    return;
  }

  // ── Date range: last 7 days (Mon–Sun) ────────────────────────────────────
  const now       = new Date(event.time ?? new Date().toISOString());
  const weekEnd   = new Date(now);
  weekEnd.setDate(weekEnd.getDate() - 1); // yesterday (Sunday)
  weekEnd.setHours(23, 59, 59, 999);

  const weekStart = new Date(weekEnd);
  weekStart.setDate(weekStart.getDate() - 6); // 7 days back (Monday)
  weekStart.setHours(0, 0, 0, 0);

  console.log('weekly-summary: date range', {
    weekStart: weekStart.toISOString(),
    weekEnd:   weekEnd.toISOString(),
  });

  try {
    // ── 1. Find all users with transactions in the past week ──────────────
    const activeUserIds = await prisma.transaction.findMany({
      where:   { date: { gte: weekStart, lte: weekEnd } },
      select:  { userId: true },
      distinct: ['userId'],
    });

    console.log(`weekly-summary: ${activeUserIds.length} active user(s) found`);

    if (activeUserIds.length === 0) {
      console.log('weekly-summary: no active users this week — nothing to send');
      return;
    }

    // ── 2. Process each user ──────────────────────────────────────────────
    let successCount = 0;
    let failCount    = 0;

    for (const { userId } of activeUserIds) {
      try {
        // Fetch user details
        const user = await prisma.user.findUnique({ where: { id: userId } });
        if (!user) continue;

        // Fetch all transactions for this user in the week
        const transactions = await prisma.transaction.findMany({
          where:   { userId, date: { gte: weekStart, lte: weekEnd } },
          include: { category: true },
        });

        // Calculate totals
        let totalExpenses = new Prisma.Decimal(0);
        let totalIncome   = new Prisma.Decimal(0);

        for (const tx of transactions) {
          if (tx.type === 'expense') {
            totalExpenses = totalExpenses.add(tx.amount);
          } else {
            totalIncome = totalIncome.add(tx.amount);
          }
        }

        const netBalance = totalIncome.sub(totalExpenses);

        // ── Top 3 spending categories ─────────────────────────────────────
        const categoryTotals = new Map<string, { label: string; amount: Prisma.Decimal }>();

        for (const tx of transactions) {
          if (tx.type !== 'expense') continue;
          const existing = categoryTotals.get(tx.categoryId);
          if (existing) {
            existing.amount = existing.amount.add(tx.amount);
          } else {
            categoryTotals.set(tx.categoryId, {
              label:  tx.category.label,
              amount: new Prisma.Decimal(tx.amount),
            });
          }
        }

        const topCategories = [...categoryTotals.values()]
          .sort((a, b) => b.amount.comparedTo(a.amount))
          .slice(0, 3)
          .map((c) => ({ label: c.label, amount: c.amount.toFixed(2) }));

        // ── Build SQS job ─────────────────────────────────────────────────
        const job: WeeklySummaryEmailJob = {
          jobType:          'weekly_summary',
          email:            user.email,
          fullName:         user.fullName,
          weekStart:        weekStart.toISOString(),
          weekEnd:          weekEnd.toISOString(),
          totalExpenses:    totalExpenses.toFixed(2),
          totalIncome:      totalIncome.toFixed(2),
          netBalance:       netBalance.toFixed(2),
          transactionCount: transactions.length,
          topCategories,
        };

        // ── Enqueue into SQS ──────────────────────────────────────────────
        await sqs.send(
          new SendMessageCommand({
            QueueUrl:    sqsQueueUrl,
            MessageBody: JSON.stringify(job),
          }),
        );

        console.log({ userId, email: user.email }, 'weekly-summary: job enqueued');
        successCount++;
      } catch (userErr) {
        console.error({ userId, err: userErr }, 'weekly-summary: failed for user — skipping');
        failCount++;
      }
    }

    console.log(`weekly-summary: done. success=${successCount} failed=${failCount}`);
  } finally {
    await prisma.$disconnect();
  }
};
