import { SQSClient } from '@aws-sdk/client-sqs';
import { env } from '../config/env.js';

// Credentials come from AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY in the
// environment via the SDK's default credential provider chain.
export const sqs = new SQSClient({ region: env.AWS_REGION });
