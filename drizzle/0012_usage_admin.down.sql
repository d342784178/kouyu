-- 0012 回滚：先删事件表，再撤掉 admin 插件列
DROP TABLE IF EXISTS user_usage_events;
--> statement-breakpoint
ALTER TABLE auth_sessions DROP COLUMN IF EXISTS "impersonated_by";
--> statement-breakpoint
ALTER TABLE users DROP COLUMN IF EXISTS "ban_expires";
--> statement-breakpoint
ALTER TABLE users DROP COLUMN IF EXISTS "ban_reason";
--> statement-breakpoint
ALTER TABLE users DROP COLUMN IF EXISTS "banned";
--> statement-breakpoint
ALTER TABLE users DROP COLUMN IF EXISTS "role";
