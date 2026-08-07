import { prisma } from '../lib/prisma.js';
import type {
  CreateTransactionInput,
  ListTransactionsQuery,
  UpdateTransactionInput,
} from '../schemas/transaction.schema.js';

function notFound(id: string) {
  return Object.assign(new Error(`Transaction ${id} not found`), { statusCode: 404 });
}

export function listTransactions(userId: string, query: ListTransactionsQuery) {
  return prisma.transaction.findMany({
    where: {
      userId,
      type: query.type,
      categoryId: query.categoryId,
      date: {
        gte: query.from,
        lte: query.to,
      },
    },
    orderBy: { date: 'desc' },
    include: { category: true },
  });
}

export function getTransaction(userId: string, id: string) {
  return prisma.transaction.findFirst({
    where: { id, userId },
    include: { category: true },
  });
}

export function createTransaction(userId: string, input: CreateTransactionInput) {
  return prisma.transaction.create({
    data: { ...input, userId },
    include: { category: true },
  });
}

export async function updateTransaction(userId: string, id: string, input: UpdateTransactionInput) {
  const existing = await prisma.transaction.findFirst({ where: { id, userId } });
  if (!existing) throw notFound(id);

  return prisma.transaction.update({
    where: { id },
    data: input,
    include: { category: true },
  });
}

export async function deleteTransaction(userId: string, id: string) {
  const existing = await prisma.transaction.findFirst({ where: { id, userId } });
  if (!existing) throw notFound(id);

  return prisma.transaction.delete({ where: { id } });
}
