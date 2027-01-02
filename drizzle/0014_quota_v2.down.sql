-- 0014 回滚：删临时额度表与三列，恢复 0013 的单列（数据不恢复，回滚前导出）
DROP TABLE IF EXISTS user_quota_grants;
--> statement-breakpoint
DROP INDEX IF EXISTS user_usage_events_user_cap_created_idx;
--> statement-breakpoint
ALTER TABLE users DROP COLUMN IF EXISTS "quota_asr_seconds";
--> statement-breakpoint
ALTER TABLE users DROP COLUMN IF EXISTS "quota_tts_chars";
--> statement-breakpoint
ALTER TABLE users DROP COLUMN IF EXISTS "quota_llm_tokens";
--> statement-breakpoint
ALTER TABLE users ADD COLUMN IF NOT EXISTS "monthly_quota" integer;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "users_monthly_quota_idx" ON users ("monthly_quota") WHERE monthly_quota IS NOT NULL;
