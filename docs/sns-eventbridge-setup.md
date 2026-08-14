# SNS + EventBridge Setup Guide

Complete step-by-step guide to provision all AWS resources for the two integrations added to the expense tracker backend.

---

## What You're Setting Up

| Integration | AWS Service | What It Does |
|---|---|---|
| Budget Alert | **SNS** | Emails user when monthly spend > 80% of budget |
| Weekly Summary | **EventBridge** | Every Monday 9 AM IST → fires Lambda → emails weekly digest |

---

## Prerequisites

- AWS CLI installed and configured (`aws configure`)
- Your **AWS Account ID** (12-digit number, visible in the top-right of AWS Console)
- The existing SQS queue and email Lambda already working
- Your EC2 instance's IAM Role name (or IAM user key pair)

---

## Part 1 — SNS: Budget Alert

### Step 1.1 — Create the SNS Topic

**AWS Console:**
1. Go to **SNS** → **Topics** → **Create topic**
2. Type: **Standard**
3. Name: `expense-budget-alerts`
4. Click **Create topic**
5. Copy the **Topic ARN** — looks like: `arn:aws:sns:ap-south-1:123456789012:expense-budget-alerts`

**Or AWS CLI:**
```bash
aws sns create-topic --name expense-budget-alerts --region ap-south-1
```
Copy the `TopicArn` from the output.

---

### Step 1.2 — Subscribe Your Email Address

**AWS Console:**
1. Click your new topic → **Create subscription**
2. Protocol: **Email**
3. Endpoint: your email address (e.g. `you@gmail.com`)
4. Click **Create subscription**
5. **Check your inbox** — AWS sends a confirmation email. Click **Confirm subscription**.

**Or AWS CLI:**
```bash
aws sns subscribe \
  --topic-arn arn:aws:sns:ap-south-1:123456789012:expense-budget-alerts \
  --protocol email \
  --notification-endpoint you@gmail.com \
  --region ap-south-1
```

> **Important**: The subscription is PENDING until you confirm the email. No alerts will arrive until confirmed.

---

### Step 1.3 — Give EC2/Lambda Permission to Publish to SNS

Your EC2 instance needs the `sns:Publish` permission on this topic.

**Option A — EC2 Instance Role (Recommended):**
1. Go to **IAM** → **Roles** → find your EC2 instance role
2. Click **Add permissions** → **Create inline policy**
3. Paste this JSON:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": "sns:Publish",
      "Resource": "arn:aws:sns:ap-south-1:YOUR_ACCOUNT_ID:expense-budget-alerts"
    }
  ]
}
```
4. Name it `expense-tracker-sns-publish` → click **Create policy**

**Option B — IAM User (if you're using access keys):**
Attach the same inline policy to your IAM user.

---

### Step 1.4 — Add Env Vars to Your EC2 App

SSH into your EC2 instance and add to your `.env` file:

```bash
# SNS Budget Alert
SNS_BUDGET_ALERT_TOPIC_ARN=arn:aws:sns:ap-south-1:YOUR_ACCOUNT_ID:expense-budget-alerts
MONTHLY_BUDGET_LIMIT=10000
BUDGET_ALERT_THRESHOLD_PERCENT=80
```

Then restart your app:
```bash
pm2 restart expense-tracker   # if using PM2
# or
systemctl restart expense-tracker
```

---

### Step 1.5 — Test It

Create a transaction via the API that pushes monthly expenses past 80% of your limit:

```bash
curl -X POST http://your-ec2-ip:4000/transactions \
  -H "Authorization: Bearer YOUR_JWT" \
  -H "Content-Type: application/json" \
  -d '{"amount": 8500, "type": "expense", "categoryId": "food", "date": "2026-08-14", "note": "Test"}'
```

You should receive a budget alert email within ~30 seconds.

**Check CloudWatch logs** (on EC2) for the log line:
```
budget-alert: SNS alert published successfully
```

---

## Part 2 — EventBridge: Weekly Spending Summary

### Step 2.1 — Build the Weekly Summary Lambda

On your **local machine** (Windows):
```powershell
cd c:\flair\expense-tracker-backend\lambda
npm run build
# This produces:
#   dist/weekly-summary.js
#   dist/weekly-summary.zip
```

---

### Step 2.2 — Create the Lambda Function

**AWS Console:**
1. Go to **Lambda** → **Create function**
2. Author from scratch
3. **Function name**: `expense-tracker-weekly-summary`
4. **Runtime**: Node.js 20.x
5. **Architecture**: x86_64
6. Click **Create function**

---

### Step 2.3 — Upload the Code

1. On the function page → **Code** tab
2. Click **Upload from** → **.zip file**
3. Upload `lambda/dist/weekly-summary.zip`
4. **Runtime settings** → **Edit**
5. **Handler**: `weekly-summary.handler`
6. Click **Save**

**Or AWS CLI:**
```bash
aws lambda update-function-code \
  --function-name expense-tracker-weekly-summary \
  --zip-file fileb://lambda/dist/weekly-summary.zip \
  --region ap-south-1

aws lambda update-function-configuration \
  --function-name expense-tracker-weekly-summary \
  --handler weekly-summary.handler \
  --region ap-south-1
```

---

### Step 2.4 — Configure Lambda Environment Variables

1. **Configuration** tab → **Environment variables** → **Edit**
2. Add these key-value pairs:

| Key | Value |
|---|---|
| `DATABASE_URL` | Your Postgres connection string |
| `SQS_PAYMENT_EMAIL_QUEUE_URL` | Your existing SQS queue URL |
| `AWS_REGION` | `ap-south-1` |

> **Note**: Do NOT set `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` here — Lambda automatically gets credentials from its execution role.

---

### Step 2.5 — Give the Lambda an IAM Execution Role

The Lambda needs permissions to read from RDS/Postgres (network access) and write to SQS.

1. Go to **Configuration** → **Permissions** → click the **Role name** link
2. This opens IAM. Click **Add permissions** → **Create inline policy**

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": [
        "sqs:SendMessage"
      ],
      "Resource": "arn:aws:sqs:ap-south-1:YOUR_ACCOUNT_ID:payment-receipt-emails"
    },
    {
      "Effect": "Allow",
      "Action": [
        "logs:CreateLogGroup",
        "logs:CreateLogStream",
        "logs:PutLogEvents"
      ],
      "Resource": "*"
    }
  ]
}
```

Name it `expense-tracker-weekly-summary-policy` → **Create policy**.

> **Database access**: If your Postgres is inside a VPC, configure the Lambda's VPC settings (Configuration → VPC) to use the same VPC, subnets, and security group as your EC2 instance.

---

### Step 2.6 — Create the EventBridge Schedule

**AWS Console:**
1. Go to **Amazon EventBridge** → **Scheduler** → **Create schedule**
2. **Schedule name**: `expense-tracker-weekly-summary`
3. **Schedule pattern**: Recurring schedule → **Cron-based**
4. **Cron expression**: `30 3 ? * MON *`
   - This means: 3:30 AM UTC = **9:00 AM IST** every Monday
5. **Flexible time window**: Off
6. **Target**: AWS Lambda
7. **Lambda function**: `expense-tracker-weekly-summary`
8. **Payload** (optional, leave blank — EventBridge adds `time` automatically)
9. Click **Create schedule**

> **Cron explained**: `30 3 ? * MON *`
> - `30` = minute 30
> - `3` = hour 3 (UTC)
> - `?` = any day of month
> - `*` = every month
> - `MON` = Monday
> - `*` = every year

---

### Step 2.7 — Test the Lambda Manually

Before waiting for Monday, test it right now:

**AWS Console:**
1. Go to your Lambda function → **Test** tab
2. Create a test event with this JSON:

```json
{
  "version": "0",
  "id": "test-event-001",
  "source": "aws.scheduler",
  "time": "2026-08-14T03:30:00Z",
  "region": "ap-south-1",
  "detail": {}
}
```

3. Click **Test** → check the output logs
4. If successful, check your email inbox for the weekly summary

**Or AWS CLI:**
```bash
aws lambda invoke \
  --function-name expense-tracker-weekly-summary \
  --payload '{"time":"2026-08-14T03:30:00Z"}' \
  --cli-binary-format raw-in-base64-out \
  response.json \
  --region ap-south-1

cat response.json
```

---

## Part 3 — Verify Everything End-to-End

### Check CloudWatch Logs

Both Lambdas log to CloudWatch automatically.

1. Go to **CloudWatch** → **Log groups**
2. Find `/aws/lambda/expense-tracker-weekly-summary`
3. Click the latest log stream → look for:
   ```
   weekly-summary: EventBridge event received
   weekly-summary: X active user(s) found
   weekly-summary: job enqueued
   weekly-summary: done. success=X failed=0
   ```

### Budget Alert Flow

```
POST /transactions (expense)
        ↓
  checkAndAlertBudget() [fire-and-forget]
        ↓
  Query: sum this month's expenses
        ↓ (if > 80% of limit)
  SNS.publish()
        ↓
  SNS fans out to all subscribers
        ↓
  📧 Email arrives in ~10-30 seconds
```

### Weekly Summary Flow

```
EventBridge Scheduler (Every Monday 3:30 AM UTC)
        ↓
  weekly-summary Lambda invoked
        ↓
  Query: all users with transactions in past 7 days
        ↓ (for each user)
  SQS.sendMessage({ jobType: 'weekly_summary', ... })
        ↓
  Existing email Lambda picks up from SQS
        ↓
  📧 Weekly digest email arrives
```

---

## Troubleshooting

| Problem | Fix |
|---|---|
| No budget alert email | Check SNS subscription is **Confirmed** (not Pending) |
| `AccessDenied` on SNS publish | Add `sns:Publish` to EC2 role or IAM user |
| Lambda DB connection timeout | Add Lambda to same VPC as your DB; check security group inbound rules |
| Weekly summary not firing | Check EventBridge schedule timezone — cron is always UTC |
| `weekly-summary: no active users` | No transactions in the past 7 days for any user — create some test data |
| Email not arriving from Lambda | Check SMTP env vars in Lambda → Configuration → Environment variables |
