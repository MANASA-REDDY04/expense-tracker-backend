import { SNSClient } from '@aws-sdk/client-sns';
import { env } from '../config/env.js';

// Credentials come from AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY in the
// environment via the SDK's default credential provider chain — same pattern
// as sqs.ts. No extra config needed.
export const sns = new SNSClient({ region: env.AWS_REGION });
