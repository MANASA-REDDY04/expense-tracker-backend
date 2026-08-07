import type { FastifyInstance } from 'fastify';
import { createOrderSchema, verifyPaymentSchema } from '../schemas/payment.schema.js';
import * as paymentService from '../services/payment.service.js';
import { authenticate } from '../hooks/authenticate.js';

export async function paymentRoutes(app: FastifyInstance) {

  // ── POST /api/payments/create-order ────────────────────────────────────────
  // The Flutter app calls this first when the user taps "Pay Now".
  // We call Razorpay's API to create an order, save it in our DB,
  // then return the orderId + keyId that the Flutter SDK needs to open checkout.
  app.post('/payments/create-order', { preHandler: authenticate }, async (request, reply) => {
    const body   = createOrderSchema.parse(request.body);
    const result = await paymentService.createOrder(request.user.sub, body);
    return reply.code(201).send(result);
  });

  // ── POST /api/payments/verify ────────────────────────────────────────────
  // The Flutter app calls this right after Razorpay's checkout UI reports
  // success, passing back the order/payment/signature trio the SDK gave it.
  // This is a fallback alongside the webhook below — see the comment on
  // paymentService.verifyPayment() for why both exist.
  app.post('/payments/verify', { preHandler: authenticate }, async (request, reply) => {
    const body   = verifyPaymentSchema.parse(request.body);
    const result = await paymentService.verifyPayment(request.user.sub, body);
    return reply.code(200).send(result);
  });

  // ── POST /api/payments/webhook ──────────────────────────────────────────────
  // RAZORPAY calls this — not the Flutter app.
  // After a user pays, Razorpay's servers send a POST here automatically.
  //
  // IMPORTANT — why this route uses a nested app.register():
  //   Razorpay signs the raw bytes of the request body with your webhook secret.
  //   Fastify normally parses JSON before our handler runs — so by the time we
  //   see request.body, the original bytes are gone. We can't verify the signature.
  //
  //   The fix: inside a nested scope, we replace Fastify's JSON parser with one
  //   that returns the body as a raw Buffer instead. This only affects THIS route —
  //   the create-order route above still gets normal JSON parsing.
  app.register(async (webhookScope) => {
    webhookScope.addContentTypeParser(
      'application/json',
      { parseAs: 'buffer' },                            // keep raw bytes
      (_req, body, done) => done(null, body),
    );

    webhookScope.post('/payments/webhook', async (request, reply) => {
      // Razorpay puts its HMAC signature in this header on every call
      const signature = request.headers['x-razorpay-signature'] as string;

      if (!signature) {
        return reply.code(400).send({ error: 'Missing X-Razorpay-Signature header' });
      }

      // Convert the raw Buffer to a UTF-8 string for signature verification
      const rawBody = (request.body as Buffer).toString('utf-8');

      const result = await paymentService.handleWebhook(rawBody, signature);

      // Always return 200 immediately — if we're slow, Razorpay retries and
      // we'd process the same payment twice. The heavy work (DB write) is
      // awaited inside handleWebhook before we reach this line.
      return reply.code(200).send(result);
    });
  });
}
