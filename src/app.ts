import Fastify from 'fastify';
import cors from '@fastify/cors';
import jwt from '@fastify/jwt';
import sensible from '@fastify/sensible';
import { ZodError } from 'zod';
import { logger } from './lib/logger.js';
import { env } from './config/env.js';
import { authRoutes } from './routes/auth.route.js';
import { categoryRoutes } from './routes/categories.route.js';
import { transactionRoutes } from './routes/transactions.route.js';
import { paymentRoutes } from './routes/payment.route.js';

export function buildApp() {
  const app = Fastify({
    logger,
    disableRequestLogging: false,
    genReqId: () => crypto.randomUUID(),
  });

  app.register(cors, { origin: env.CORS_ORIGIN });
  app.register(sensible);
  app.register(jwt, { secret: env.JWT_SECRET });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ZodError) {
      request.log.warn({ issues: error.issues }, 'request failed validation');
      return reply.status(400).send({
        error: 'ValidationError',
        message: 'Invalid request payload',
        issues: error.issues,
      });
    }

    const statusCode = error.statusCode ?? 500;
    if (statusCode >= 500) {
      request.log.error({ err: error }, 'unhandled error');
    } else {
      request.log.warn({ err: error }, 'request error');
    }

    return reply.status(statusCode).send({
      error: error.name ?? 'InternalServerError',
      message: error.message ?? 'Something went wrong',
    });
  });

  app.get('/health', async () => ({ status: 'ok' }));

  app.register(authRoutes, { prefix: '/api' });
  app.register(categoryRoutes, { prefix: '/api' });
  app.register(transactionRoutes, { prefix: '/api' });
  app.register(paymentRoutes, { prefix: '/api' });

  return app;
}
