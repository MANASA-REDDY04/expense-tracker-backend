import type { FastifyRequest, FastifyReply } from 'fastify';

/**
 * preHandler that verifies the Bearer JWT and attaches its payload to
 * `request.user`. Routes read the authenticated user id via `request.user.sub`.
 */
export async function authenticate(request: FastifyRequest, _reply: FastifyReply): Promise<void> {
  try {
    await request.jwtVerify();
  } catch {
    throw Object.assign(new Error('Unauthorized – missing or invalid token'), { statusCode: 401 });
  }
}
