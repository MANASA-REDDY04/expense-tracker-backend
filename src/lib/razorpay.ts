import Razorpay from 'razorpay';
import { env } from '../config/env.js';

/**
 * A single shared Razorpay SDK instance for the whole app.
 * This pattern is identical to how prisma.ts works — one client, reused everywhere.
 *
 * key_id   → public, identifies your Razorpay account
 * key_secret → PRIVATE, used to sign/verify payments on the server only
 */
export const razorpay = new Razorpay({
  key_id: env.RAZORPAY_KEY_ID,
  key_secret: env.RAZORPAY_KEY_SECRET,
});
