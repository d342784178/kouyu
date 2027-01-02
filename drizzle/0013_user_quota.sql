-- 0013: 每用户自然月付费调用额度（null = 不限额，0 = 完全禁止付费能力）
-- 幂等，逐条执行（neon-http 无多语句 prepared statement）。
ALTER TABLE users ADD COLUMN IF NOT EXISTS "monthly_quota" integer;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS users_monthly_quota_idx ON users (monthly_quota) WHERE monthly_quota IS NOT NULL;
