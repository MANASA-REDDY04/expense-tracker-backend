import { PrismaClient } from '@prisma/client';
import { logger } from './logger.js';

export const prisma = new PrismaClient({
  log: [
    { emit: 'event', level: 'query' },
    { emit: 'event', level: 'warn' },
    { emit: 'event', level: 'error' },
  ],
});

prisma.$on('query' as never, (e: { query: string; params: string; duration: number }) => {
  logger.debug({ query: e.query, params: e.params, durationMs: e.duration }, 'prisma query');
});

prisma.$on('warn' as never, (e: { message: string }) => {
  logger.warn({ message: e.message }, 'prisma warning');
});

prisma.$on('error' as never, (e: { message: string }) => {
  logger.error({ message: e.message }, 'prisma error');
});
