-- 0006_dictionaries.down.sql
-- 回滚 0006：先按字典把 key 翻回中文，再删字典与备份表。
-- 注意：三列是用 dictionaries 的 key→zh 还原的，_bak_0006_* 备份表不参与还原；
-- 如果迁移之后新增了字典里没有的 key，这里的 UPDATE 会跳过它们。
-- 需要核对迁移前原值，请在执行本脚本前自行导出 _bak_0006_scene_category / _bak_0006_topic_category；
-- 脚本结束时会把备份表与 dictionaries 一并删除（不保留）。

UPDATE scenes s SET category = d.zh
FROM dictionaries d
WHERE d.type = 'scene-category' AND s.category = d."key";
--> statement-breakpoint

UPDATE topics t SET category = d.zh
FROM dictionaries d
WHERE d.type = 'scene-category' AND t.category = d."key";
--> statement-breakpoint

UPDATE scenes s SET difficulty = d.zh
FROM dictionaries d
WHERE d.type = 'scene-difficulty' AND s.difficulty = d."key";
--> statement-breakpoint

DROP TABLE IF EXISTS "dictionaries";
--> statement-breakpoint

DROP TABLE IF EXISTS "_bak_0006_scene_category";
--> statement-breakpoint

DROP TABLE IF EXISTS "_bak_0006_topic_category";
