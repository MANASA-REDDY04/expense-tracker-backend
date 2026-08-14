import 'dotenv/config';
import { cleanEnv, str, port } from 'envalid';

export const env = cleanEnv(process.env, {
  NODE_ENV: str({ choices: ['development', 'production', 'test'], default: 'development' }),
  PORT: port({ default: 4000 }),
  DATABASE_URL: str(),
  DIRECT_URL: str(),
  CORS_ORIGIN: str({ default: '*' }),
  LOG_LEVEL: str({
    choices: ['fatal', 'error', 'warn', 'info', 'debug', 'trace'],
    default: 'info',
  }),
  // Razorpay credentials — get these from Razorpay Dashboard → Settings → API Keys
  // Key ID starts with: rzp_test_ (test) or rzp_live_ (production)
  RAZORPAY_KEY_ID: str(),
  // Key Secret is PRIVATE — never expose it to the frontend or commit to git!
  RAZORPAY_KEY_SECRET: str(),
  // Webhook Secret — the password you set in Razorpay Dashboard → Settings → Webhooks
  // DIFFERENT from RAZORPAY_KEY_SECRET: this one verifies server-to-server webhook calls
  RAZORPAY_WEBHOOK_SECRET: str(),
  // Signs/verifies user auth JWTs — keep this private and out of git
  JWT_SECRET: str(),

  // ── AWS SQS (payment receipt email queue) ────────────────────────────────
  // Credentials come from AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY, which the
  // AWS SDK reads directly from the environment — no need to route them
  // through envalid. AWS_REGION and the queue URL are consumed by our own
  // code, so they're validated here.
  //
  // Left optional (default '') on purpose: the AWS queue doesn't exist until
  // someone provisions it (see README → "Payment receipt emails"). Until then
  // email-queue.service.ts skips enqueueing instead of crashing the API, and
  // the worker refuses to start rather than polling an empty queue URL.
  AWS_REGION: str({ default: 'ap-south-1' }),
  SQS_PAYMENT_EMAIL_QUEUE_URL: str({ default: '' }),

  // ── AWS SNS (budget alert notifications) ─────────────────────────────────
  // Publish to this topic when a user's monthly expenses cross the alert
  // threshold. Left optional so the app runs without SNS during local dev.
  // Create with: aws sns create-topic --name expense-budget-alerts
  SNS_BUDGET_ALERT_TOPIC_ARN: str({ default: '' }),

  // Monthly budget cap in rupees (whole number). When total monthly expenses
  // reach BUDGET_ALERT_THRESHOLD_PERCENT % of this value, an SNS alert fires.
  MONTHLY_BUDGET_LIMIT: str({ default: '10000' }),

  // Percentage of the budget at which the alert triggers (0-100).
  BUDGET_ALERT_THRESHOLD_PERCENT: str({ default: '80' }),

  // ── SMTP (used by the worker to actually send the queued emails) ─────────
  // Same var names as flair-backend, so credentials/setup carry over.
  SMTP_SERVER: str({ default: '' }),
  SMTP_PORT: port({ default: 587 }),
  SMTP_USERNAME: str({ default: '' }),
  SMTP_PASSWORD: str({ default: '' }),
  FROM_EMAIL: str({ default: '' }),
});
