-- 0012: Better Auth admin 插件字段 + 用户付费用量事件表
-- 手写幂等迁移，按 ops-deployment 口径逐条执行（neon-http 无多语句 prepared statement）。
-- 列名说明：Better Auth drizzleAdapter 的 checkMissingFields 按 TS 属性名校验，
-- 因此 schema.ts 必须声明 camelCase 属性（role/banned/banReason/banExpires/impersonatedBy），
-- SQL 列沿用本项目 snake_case（ban_reason/ban_expires/impersonated_by），由 Drizzle 列映射承载，
-- 不需要额外给 admin() 配 schema.fieldName 映射。

ALTER TABLE users ADD COLUMN IF NOT EXISTS "role" text NOT NULL DEFAULT 'user';
--> statement-breakpoint
ALTER TABLE users ADD COLUMN IF NOT EXISTS "banned" boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE users ADD COLUMN IF NOT EXISTS "ban_reason" text;
--> statement-breakpoint
ALTER TABLE users ADD COLUMN IF NOT EXISTS "ban_expires" timestamptz;
--> statement-breakpoint
ALTER TABLE auth_sessions ADD COLUMN IF NOT EXISTS "impersonated_by" text;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS user_usage_events (
  id bigserial PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  capability text NOT NULL,
  provider text,
  model text,
  route text NOT NULL,
  quantity double precision NOT NULL DEFAULT 1,
  unit text NOT NULL,
  status text NOT NULL DEFAULT 'success',
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS user_usage_events_user_created_idx ON user_usage_events (user_id, created_at DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS user_usage_events_created_idx ON user_usage_events (created_at DESC);
