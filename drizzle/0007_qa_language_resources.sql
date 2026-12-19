-- 0007_qa_language_resources.sql
-- 语言资源主真源从 sub_scenes 迁到 qa_pairs：每条 qa 自带核心词汇与换一种说法。
-- 本迁移自包含：先 ADD COLUMN（默认值保证存量行得到 []），再用 SQL 从 sub_scenes 旧列回填；
-- 只有 0007 回填完成后，0008 才删除 sub_scenes.vocabulary / patterns。
-- 幂等：只回填 jsonb_array_length(...) = 0 的 qa，已有非空资源一律不覆盖。
-- 兼容旧列已被手工删除的环境：旧列统一用 to_jsonb(s) ->> 读取，列不存在时为空数组，本迁移为 no-op。
-- DEFAULT 刻意保留：后续插入未显式提供两列时仍是空数组而不是 NULL。

ALTER TABLE "qa_pairs" ADD COLUMN IF NOT EXISTS "vocabulary" jsonb NOT NULL DEFAULT '[]'::jsonb;
--> statement-breakpoint
ALTER TABLE "qa_pairs" ADD COLUMN IF NOT EXISTS "alternatives" jsonb NOT NULL DEFAULT '[]'::jsonb;
--> statement-breakpoint
-- 回填 vocabulary：取所属 sub_scene 旧词表中出现在本 qa 台词里的词；学习者台词命中优先于整段台词，
-- 按旧数组顺序去重取前 3 条（与 .temp/backfill-qa-resources.cjs 的 buildVocabulary 同口径）。
WITH fu_text AS (
  SELECT q.id,
         COALESCE((SELECT string_agg(f.v->>'text', ' ' ORDER BY f.o)
                   FROM jsonb_array_elements(q.follow_ups) WITH ORDINALITY AS f(v, o)
                   WHERE NULLIF(btrim(COALESCE(f.v->>'text','')), '') IS NOT NULL), '') AS follow_text
  FROM qa_pairs q
  WHERE jsonb_array_length(q.vocabulary) = 0
),
base AS (
  SELECT q.id,
         CASE WHEN q.dialogue_mode = 'user_asks' THEN COALESCE(q.trigger_text, '')
              ELSE fu.follow_text END AS learner_text,
         btrim(COALESCE(q.trigger_text, '') || ' ' || fu.follow_text) AS qa_text,
         COALESCE(to_jsonb(s) -> 'vocabulary', '[]'::jsonb) AS legacy_vocab
  FROM qa_pairs q
  JOIN fu_text fu ON fu.id = q.id
  JOIN sub_scenes s ON s.id = q.sub_scene_id
  WHERE jsonb_array_length(q.vocabulary) = 0
),
tokens AS (
  SELECT b.id,
         array_remove(regexp_split_to_array(lower(b.learner_text), '[^a-z0-9'']+'), '') AS lt,
         array_remove(regexp_split_to_array(lower(b.qa_text), '[^a-z0-9'']+'), '') AS qt,
         b.legacy_vocab
  FROM base b
),
cand AS (
  SELECT t.id, w.v AS item, w.o AS ord,
         lower(btrim(COALESCE(w.v->>'word', ''))) AS wkey,
         t.lt, t.qt,
         array_remove(regexp_split_to_array(lower(btrim(COALESCE(w.v->>'word', ''))), '\s+'), '') AS wt
  FROM tokens t
  CROSS JOIN LATERAL jsonb_array_elements(t.legacy_vocab) WITH ORDINALITY AS w(v, o)
  WHERE NULLIF(btrim(COALESCE(w.v->>'word', '')), '') IS NOT NULL
),
matched AS (
  SELECT c.id, c.item, c.wkey, c.ord,
         CASE
           WHEN EXISTS (SELECT 1 FROM generate_series(1, GREATEST(cardinality(c.lt) - cardinality(c.wt) + 1, 0)) AS i
                        WHERE c.lt[i:i + cardinality(c.wt) - 1] = c.wt) THEN 0
           WHEN EXISTS (SELECT 1 FROM generate_series(1, GREATEST(cardinality(c.qt) - cardinality(c.wt) + 1, 0)) AS i
                        WHERE c.qt[i:i + cardinality(c.wt) - 1] = c.wt) THEN 1
           ELSE NULL
         END AS grp
  FROM cand c
  WHERE cardinality(c.wt) > 0
),
dedup AS (
  SELECT id, item, grp, ord,
         row_number() OVER (PARTITION BY id, wkey ORDER BY grp, ord) AS rn_dedup
  FROM matched WHERE grp IS NOT NULL
),
picked AS (
  SELECT id, item, grp, ord,
         row_number() OVER (PARTITION BY id ORDER BY grp, ord) AS rn_pick
  FROM dedup WHERE rn_dedup = 1
)
UPDATE qa_pairs q
SET vocabulary = COALESCE((SELECT jsonb_agg(p.item ORDER BY p.grp, p.ord)
                           FROM picked p WHERE p.id = q.id AND p.rn_pick <= 3), '[]'::jsonb)
WHERE jsonb_array_length(q.vocabulary) = 0
  AND q.id IN (SELECT p.id FROM picked p WHERE p.rn_pick <= 3);
--> statement-breakpoint
-- 回填 alternatives：user_responds 用旧 follow_ups 文本（对方反应语义由 alternatives 接管后，旧值才是学习者应答）；
-- user_asks 把 sub_scenes 旧 patterns 的 template 用每个槽位首个 candidate 填成完整句。
-- 两种模式都排除与 trigger_text 相同的句子，按文本去重取前 2 条（与 .temp 脚本 buildAlternatives 同口径）。
WITH base AS (
  SELECT q.id, q.dialogue_mode, q.follow_ups,
         COALESCE(to_jsonb(s) -> 'patterns', '[]'::jsonb) AS legacy_patterns,
         btrim(regexp_replace(regexp_replace(regexp_replace(lower(COALESCE(q.trigger_text, '')), '[‘’`]', '''', 'g'), '[^a-z0-9'' ]+', ' ', 'g'), '\s+', ' ', 'g')) AS trigger_norm
  FROM qa_pairs q
  JOIN sub_scenes s ON s.id = q.sub_scene_id
  WHERE jsonb_array_length(q.alternatives) = 0
),
fu AS (
  SELECT b.id, b.trigger_norm, f.o AS ord,
         btrim(COALESCE(f.v->>'text', '')) AS text,
         COALESCE(btrim(COALESCE(f.v->>'text_cn', '')), '') AS text_cn,
         btrim(regexp_replace(regexp_replace(regexp_replace(lower(COALESCE(f.v->>'text', '')), '[‘’`]', '''', 'g'), '[^a-z0-9'' ]+', ' ', 'g'), '\s+', ' ', 'g')) AS txt_norm
  FROM base b
  CROSS JOIN LATERAL jsonb_array_elements(b.follow_ups) WITH ORDINALITY AS f(v, o)
  WHERE b.dialogue_mode = 'user_responds'
    AND NULLIF(btrim(COALESCE(f.v->>'text', '')), '') IS NOT NULL
),
pat AS (
  SELECT b.id, b.trigger_norm, p.v AS pattern, p.o AS ord,
         CASE WHEN COALESCE(p.v->>'level', '') IN ('basic', 'natural', 'polite')
              THEN p.v->>'level' ELSE 'natural' END AS level
  FROM base b
  CROSS JOIN LATERAL jsonb_array_elements(b.legacy_patterns) WITH ORDINALITY AS p(v, o)
  WHERE b.dialogue_mode = 'user_asks'
    AND NULLIF(btrim(COALESCE(p.v->>'template', '')), '') IS NOT NULL
),
filled AS (
  SELECT p.id, p.trigger_norm, p.ord, p.level,
         btrim(regexp_replace(COALESCE(r.txt, ''), '\s+', ' ', 'g')) AS text
  FROM pat p
  CROSS JOIN LATERAL (
    WITH RECURSIVE rep(n, txt) AS (
      SELECT 0, COALESCE(p.pattern->>'template', '')
      UNION ALL
      SELECT rep.n + 1,
             CASE WHEN p.pattern->'slots'->rep.n->'candidates'->>0 IS NULL THEN rep.txt
                  ELSE replace(rep.txt, '{' || COALESCE(p.pattern->'slots'->rep.n->>'name', '') || '}',
                               p.pattern->'slots'->rep.n->'candidates'->>0)
             END
      FROM rep WHERE rep.n < jsonb_array_length(COALESCE(p.pattern->'slots', '[]'::jsonb))
    )
    SELECT txt FROM rep ORDER BY n DESC LIMIT 1
  ) AS r(txt)
),
cand AS (
  SELECT f.id, f.trigger_norm, f.ord, f.text, ''::text AS text_cn, f.level,
         btrim(regexp_replace(regexp_replace(regexp_replace(lower(f.text), '[‘’`]', '''', 'g'), '[^a-z0-9'' ]+', ' ', 'g'), '\s+', ' ', 'g')) AS txt_norm
  FROM filled f
  UNION ALL
  SELECT u.id, u.trigger_norm, u.ord, u.text, u.text_cn, 'natural'::text AS level, u.txt_norm
  FROM fu u
),
valid AS (
  SELECT * FROM cand WHERE NULLIF(txt_norm, '') IS NOT NULL AND txt_norm <> trigger_norm
),
dedup AS (
  SELECT id, ord, text, text_cn, level, txt_norm,
         row_number() OVER (PARTITION BY id, txt_norm ORDER BY ord) AS rn_dedup
  FROM valid
),
picked AS (
  SELECT id, ord, text, text_cn, level,
         row_number() OVER (PARTITION BY id ORDER BY ord) AS rn_pick
  FROM dedup WHERE rn_dedup = 1
)
UPDATE qa_pairs q
SET alternatives = COALESCE((SELECT jsonb_agg(jsonb_build_object('text', p.text, 'text_cn', p.text_cn, 'level', p.level) ORDER BY p.ord)
                             FROM picked p WHERE p.id = q.id AND p.rn_pick <= 2), '[]'::jsonb)
WHERE jsonb_array_length(q.alternatives) = 0
  AND q.id IN (SELECT p.id FROM picked p WHERE p.rn_pick <= 2);
