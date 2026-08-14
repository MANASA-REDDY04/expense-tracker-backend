import { EventBridgeClient } from '@aws-sdk/client-eventbridge';
import { env } from '../config/env.js';

// Used to put custom events onto the default event bus.
// Credentials come from the SDK's default credential provider chain.
export const eventBridge = new EventBridgeClient({ region: env.AWS_REGION });
