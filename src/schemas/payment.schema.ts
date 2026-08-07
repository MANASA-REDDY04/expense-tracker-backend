import { z } from 'zod';

// ─────────────────────────────────────────────
//  POST /api/payments/create-order
// ─────────────────────────────────────────────
// The Flutter app sends this when user taps "Pay Now"
export const createOrderSchema = z.object({
  amount:     z.number().positive({ message: 'Amount must be greater than 0' }),
  categoryId: z.string().min(1, { message: 'categoryId is required' }),
  note:       z.string().max(500).default(''),
});

export type CreateOrderInput = z.infer<typeof createOrderSchema>;

// ─────────────────────────────────────────────
//  POST /api/payments/verify
// ─────────────────────────────────────────────
// The Flutter app sends this right after Razorpay's checkout UI reports
// success on the user's device — the three fields it gets back from the SDK.
export const verifyPaymentSchema = z.object({
  razorpayOrderId:   z.string().min(1, { message: 'razorpayOrderId is required' }),
  razorpayPaymentId: z.string().min(1, { message: 'razorpayPaymentId is required' }),
  razorpaySignature: z.string().min(1, { message: 'razorpaySignature is required' }),
});

export type VerifyPaymentInput = z.infer<typeof verifyPaymentSchema>;
