import type { FastifyInstance } from 'fastify';
import { loginSchema, registerSchema } from '../schemas/auth.schema.js';
import * as authService from '../services/auth.service.js';
import { authenticate } from '../hooks/authenticate.js';
import { prisma } from '../lib/prisma.js';

export async function authRoutes(app: FastifyInstance) {
  app.post('/auth/register', async (request, reply) => {
    const body = registerSchema.parse(request.body);
    const user = await authService.register(body);
    const token = app.jwt.sign({ sub: user.id });
    return reply.code(201).send({ token, user });
  });

  app.post('/auth/login', async (request, reply) => {
    const body = loginSchema.parse(request.body);
    const user = await authService.login(body);
    const token = app.jwt.sign({ sub: user.id });
    return reply.code(200).send({ token, user });
  });

  app.get('/auth/me', { preHandler: authenticate }, async (request, reply) => {
    const user = await prisma.user.findUnique({ where: { id: request.user.sub } });
    if (!user) return reply.notFound('User not found');
    return { id: user.id, email: user.email, fullName: user.fullName };
  });
}
