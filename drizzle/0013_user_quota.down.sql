-- 0013 回滚：移除用户月度额度列
ALTER TABLE users DROP COLUMN IF EXISTS "monthly_quota";
