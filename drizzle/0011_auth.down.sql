-- 0011_auth down: 撤销登录相关表与列。
-- 注意：执行前必须确认已无活跃真实用户会话；删除 auth 表会清空所有登录会话、OAuth 绑定与限流计数，
-- 账号本身（users 行）保留。仅用于回滚到「无登录」代码版本。
DROP TABLE IF EXISTS "auth_rate_limits";
--> statement-breakpoint
DROP TABLE IF EXISTS "auth_verifications";
--> statement-breakpoint
DROP TABLE IF EXISTS "auth_accounts";
--> statement-breakpoint
DROP TABLE IF EXISTS "auth_sessions";
--> statement-breakpoint
DROP INDEX IF EXISTS "users_email_unique";
--> statement-breakpoint
ALTER TABLE "users" DROP COLUMN IF EXISTS "image";
--> statement-breakpoint
ALTER TABLE "users" DROP COLUMN IF EXISTS "email_verified";
--> statement-breakpoint
ALTER TABLE "users" DROP COLUMN IF EXISTS "email";
--> statement-breakpoint
UPDATE "users" SET "is_default" = true WHERE "id" = 'local-default';
