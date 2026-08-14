import type { FastifyInstance } from 'fastify';
import { PrismaClientKnownRequestError } from '@prisma/client/runtime/library.js';
import {
  createTransactionSchema,
  listTransactionsQuerySchema,
  transactionIdParamsSchema,
  updateTransactionSchema,
} from '../schemas/transaction.schema.js';
import * as transactionService from '../services/transaction.service.js';
import { checkAndAlertBudget } from '../services/budget-alert.service.js';
import { authenticate } from '../hooks/authenticate.js';

export async function transactionRoutes(app: FastifyInstance) {
  app.addHook('preHandler', authenticate);

  app.get('/transactions', async (request, reply) => {
    const query = listTransactionsQuerySchema.parse(request.query);
    return transactionService.listTransactions(request.user.sub, query);
  });

  app.get('/transactions/:id', async (request, reply) => {
    const { id } = transactionIdParamsSchema.parse(request.params);
    const transaction = await transactionService.getTransaction(request.user.sub, id);
    if (!transaction) return reply.notFound(`Transaction ${id} not found`);
    return transaction;
  });

  app.post('/transactions', async (request, reply) => {
    const body = createTransactionSchema.parse(request.body);
    try {
      const transaction = await transactionService.createTransaction(request.user.sub, body);

      // Fire-and-forget budget alert check (only for expenses).
      // We do NOT await so that a slow/failed SNS publish never delays the
      // API response or rolls back the just-created transaction.
      if (body.type === 'expense') {
        checkAndAlertBudget(request.user.sub)
          .catch(() => { /* already logged inside the service */ });
      }

      return reply.code(201).send(transaction);
    } catch (err) {
      if (err instanceof PrismaClientKnownRequestError && err.code === 'P2003') {
        return reply.badRequest(`Unknown categoryId "${body.categoryId}"`);
      }
      throw err;
    }
  });

  app.put('/transactions/:id', async (request, reply) => {
    const { id } = transactionIdParamsSchema.parse(request.params);
    const body = updateTransactionSchema.parse(request.body);
    try {
      return await transactionService.updateTransaction(request.user.sub, id, body);
    } catch (err) {
      if (err instanceof PrismaClientKnownRequestError && err.code === 'P2025') {
        return reply.notFound(`Transaction ${id} not found`);
      }
      if (err instanceof PrismaClientKnownRequestError && err.code === 'P2003') {
        return reply.badRequest(`Unknown categoryId "${body.categoryId}"`);
      }
      throw err;
    }
  });

  app.delete('/transactions/:id', async (request, reply) => {
    const { id } = transactionIdParamsSchema.parse(request.params);
    try {
      await transactionService.deleteTransaction(request.user.sub, id);
      return reply.code(204).send();
    } catch (err) {
      if (err instanceof PrismaClientKnownRequestError && err.code === 'P2025') {
        return reply.notFound(`Transaction ${id} not found`);
      }
      throw err;
    }
  });
}
