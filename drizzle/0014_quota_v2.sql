-- 0014: 三维月度额度（替换 0013 单列 monthly_quota）+ 临时额度发放表
-- 幂等，逐条执行（neon-http 无多语句 prepared statement）。
-- 评审修订（v2）：grants.created_by ON DELETE SET NULL；down 补回部分索引。

ALTER TABLE users DROP COLUMN IF EXISTS "monthly_quota";
--> statement-breakpoint
DROP INDEX IF EXISTS "users_monthly_quota_idx";
--> statement-breakpoint
ALTER TABLE users ADD COLUMN IF NOT EXISTS "quota_llm_tokens" integer;
--> statement-breakpoint
ALTER TABLE users ADD COLUMN IF NOT EXISTS "quota_tts_chars" integer;
--> statement-breakpoint
ALTER TABLE users ADD COLUMN IF NOT EXISTS "quota_asr_seconds" integer;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS user_quota_grants (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  capability text NOT NULL,
  amount integer NOT NULL,
  remaining integer NOT NULL,
  reason text,
  expires_at timestamptz,
  status text NOT NULL DEFAULT 'active',
  created_by text REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT user_quota_grants_amount_positive CHECK (amount > 0),
  CONSTRAINT user_quota_grants_remaining_nonnegative CHECK (remaining >= 0)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS user_quota_grants_user_cap_idx ON user_quota_grants (user_id, capability, status);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS user_usage_events_user_cap_created_idx ON user_usage_events (user_id, capability, created_at DESC);
