-- 0011_auth: 接入登录（Better Auth：邮箱 OTP + Google OAuth）。
-- 手写而非 drizzle-kit generate：0004 起迁移均为手写 SQL，schema.ts 与历史快照存在漂移，
-- 生成器会夹带无关改动（见 docs/04-operations/ops-deployment-v1.0.md）。
--
-- 一期没有登录入口，users 只有一条 is_default = true 的 local-default。
-- 本迁移：
--   ① 给 users 补 Better Auth 需要的 email / email_verified / image 三列；
--   ② 新建 auth_sessions / auth_accounts / auth_verifications 三张表（显式前缀避免与业务表混淆）；
--   ③ 把 local-default 的 is_default 置 false：身份改为会话解析，不再按 is_default 兜底。
-- 全部语句幂等，可在生产库按「先库、再数据、后代码」顺序重复执行前核对。

ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "email" text;
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "email_verified" boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "image" text;
--> statement-breakpoint
-- 邮箱唯一：PostgreSQL 唯一索引允许多个 NULL（历史 local-default 行无邮箱），
-- Better Auth 登录用户均有邮箱；不用表级 UNIQUE 约束，便于用 IF NOT EXISTS 幂等创建。
CREATE UNIQUE INDEX IF NOT EXISTS "users_email_unique" ON "users" ("email") WHERE "email" IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "auth_sessions" (
  "id" text PRIMARY KEY,
  "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "token" text NOT NULL UNIQUE,
  "expires_at" timestamptz NOT NULL,
  "ip_address" text,
  "user_agent" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "auth_sessions_user_id_idx" ON "auth_sessions" ("user_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "auth_accounts" (
  "id" text PRIMARY KEY,
  "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "account_id" text NOT NULL,
  "provider_id" text NOT NULL,
  "access_token" text,
  "refresh_token" text,
  "id_token" text,
  "access_token_expires_at" timestamptz,
  "refresh_token_expires_at" timestamptz,
  "scope" text,
  "password" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "auth_accounts_provider_account_idx" ON "auth_accounts" ("provider_id", "account_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "auth_accounts_user_id_idx" ON "auth_accounts" ("user_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "auth_verifications" (
  "id" text PRIMARY KEY,
  "identifier" text NOT NULL,
  "value" text NOT NULL,
  "expires_at" timestamptz NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "auth_verifications_identifier_idx" ON "auth_verifications" ("identifier");
--> statement-breakpoint
-- 认证限流计数（Better Auth rateLimit.storage='database'）：Vercel 多实例下内存限流各算各的，
-- 落库后发码/登录限流跨实例共享。字段与 Better Auth 1.3.34 rateLimit 模型一致。
CREATE TABLE IF NOT EXISTS "auth_rate_limits" (
  "id" text PRIMARY KEY,
  "key" text NOT NULL UNIQUE,
  "count" integer NOT NULL,
  "last_request" bigint NOT NULL
);
--> statement-breakpoint
-- 身份解析改为会话，不再按 is_default 找当前用户。保留 local-default 行与一期历史数据，
-- 不做自动归属迁移（避免把测试/共享数据算到第一个真实用户头上）。
UPDATE "users" SET "is_default" = false WHERE "is_default" = true AND "id" = 'local-default';
