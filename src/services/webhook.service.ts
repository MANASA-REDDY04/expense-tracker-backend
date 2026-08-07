import { Prisma, type PaymentProvider } from '@prisma/client';
import { PrismaClientKnownRequestError } from '@prisma/client/runtime/library.js';
import { prisma } from '../lib/prisma.js';

/**
 * Stores the raw webhook payload. Returns null if this (provider, eventId)
 * pair was already stored — dedupes retried deliveries via the unique
 * constraint on webhook_events(provider, provider_event_id).
 */
export async function storeWebhookEvent(
  provider: PaymentProvider,
  eventType: string,
  eventId: string,
  payload: Prisma.InputJsonValue,
): Promise<string | null> {
  try {
    const event = await prisma.webhookEvent.create({
      data: { provider, eventType, providerEventId: eventId, payload },
    });
    return event.id;
  } catch (err) {
    if (err instanceof PrismaClientKnownRequestError && err.code === 'P2002') {
      return null;
    }
    throw err;
  }
}

export async function markWebhookProcessed(id: string, error?: string): Promise<void> {
  await prisma.webhookEvent.update({
    where: { id },
    data: { processed: true, processedAt: new Date(), errorMessage: error ?? null },
  });
}
