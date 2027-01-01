-- 0010 (contract): canonical columns hold English only; legacy *_cn/jsonb translation
-- fields are removed after 0009 + verified backfill + published zh overlays.
-- Backup and verification report live in .temp/i18n-run/ (local migration only).
--
-- EXECUTION CONTRACT (read before running):
-- - Run this file ONLY through a runner that wraps the whole file (drizzle-kit wraps all
--   pending migrations) in ONE PostgreSQL transaction. In this repo `pnpm db:migrate`
--   (drizzle-kit migrate) uses @neondatabase/serverless Pool + drizzle-orm/neon-serverless,
--   whose session.transaction() issues BEGIN/COMMIT/ROLLBACK on a dedicated connection.
-- - Do NOT run this file through `scripts/apply-migration.mjs` / `pnpm db:migrate:file`:
--   that neon-http runner sends each statement-breakpoint chunk as its own request, has no
--   transaction, and does not write drizzle.__drizzle_migrations. A failure after the first
--   ALTER would leave a half-contracted schema that must be restored from backup.
-- - Do NOT add BEGIN/COMMIT to this file: under drizzle-kit it already runs inside the
--   runner transaction and an inner COMMIT would end it before the ledger row is written.
-- - The DO blocks below are read-only preflight guards. They all execute before the first
--   destructive DDL; any failed guard raises SQLSTATE P0001 and aborts the migration
--   transaction, leaving schema and data untouched. They are defense in depth, not a
--   substitute for the backup, the published-overlay/hash audit, or the transactional runner.
DO $guard_schema$
DECLARE
  v_missing text;
BEGIN
  IF to_regclass('content_localizations') IS NULL THEN
    RAISE EXCEPTION '0010 preflight failed [schema]: table content_localizations is missing; apply 0009 and finish backfill/publish before contract';
  END IF;

  SELECT string_agg(req.tbl || '.' || req.col, ', ' ORDER BY req.tbl, req.col)
  INTO v_missing
  FROM (VALUES
    ('content_localizations', 'entity_type'),
    ('content_localizations', 'entity_id'),
    ('content_localizations', 'locale'),
    ('content_localizations', 'payload'),
    ('content_localizations', 'status'),
    ('content_localizations', 'source_hash'),
    ('content_localizations', 'hash_version'),
    ('qa_pairs', 'learning_goal'),
    ('qa_pairs', 'trigger_text'),
    ('qa_pairs', 'trigger_text_cn'),
    ('qa_pairs', 'scenario_hint'),
    ('qa_pairs', 'scenario_hint_cn'),
    ('qa_pairs', 'usage_note'),
    ('qa_pairs', 'follow_ups'),
    ('qa_pairs', 'alternatives'),
    ('qa_pairs', 'vocabulary'),
    ('practice_questions', 'content'),
    ('phrases', 'chinese'),
    ('phrase_examples', 'chinese'),
    ('vocabulary', 'definition'),
    ('vocabulary', 'translation'),
    ('vocabulary', 'examples'),
    ('dictionaries', 'zh'),
    ('dictionaries', 'en')
  ) AS req(tbl, col)
  WHERE to_regclass(req.tbl) IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM pg_catalog.pg_attribute a
       WHERE a.attrelid = to_regclass(req.tbl)
         AND a.attname = req.col
         AND a.attnum > 0
         AND NOT a.attisdropped
     );
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION '0010 preflight failed [schema]: missing required pre-contract column(s): %; apply 0009 or verify the target database. Refusing to touch schema', v_missing;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_attribute a
    WHERE a.attrelid = to_regclass('dictionaries')
      AND a.attname = 'label'
      AND a.attnum > 0
      AND NOT a.attisdropped
  ) THEN
    RAISE EXCEPTION '0010 preflight failed [schema]: dictionaries.label already exists; target is already contracted or partially migrated. Do not rerun or repair by hand: verify drizzle.__drizzle_migrations and restore/reconcile from backup';
  END IF;
END
$guard_schema$;
--> statement-breakpoint
DO $guard_canonical$
DECLARE
  v_bad bigint;
BEGIN
  SELECT count(*) INTO v_bad
  FROM qa_pairs
  WHERE learning_goal IS NULL OR btrim(learning_goal) = '';
  IF v_bad > 0 THEN
    RAISE EXCEPTION '0010 preflight failed [canonical]: qa_pairs.learning_goal has % NULL/blank row(s); fill canonical English learning_goal before SET NOT NULL', v_bad;
  END IF;

  SELECT count(*) INTO v_bad
  FROM vocabulary
  WHERE definition IS NULL OR btrim(definition) = '';
  IF v_bad > 0 THEN
    RAISE EXCEPTION '0010 preflight failed [canonical]: vocabulary.definition has % NULL/blank row(s); fill English canonical definitions before SET NOT NULL', v_bad;
  END IF;

  SELECT count(*) INTO v_bad
  FROM dictionaries
  WHERE en IS NULL OR btrim(en) = '';
  IF v_bad > 0 THEN
    RAISE EXCEPTION '0010 preflight failed [canonical]: dictionaries.en has % NULL/blank row(s); fill English labels before RENAME en TO label (NOT NULL)', v_bad;
  END IF;

  SELECT count(*) INTO v_bad
  FROM qa_pairs
  WHERE trigger_text IS NULL OR btrim(trigger_text) = ''
     OR scenario_hint IS NULL OR btrim(scenario_hint) = ''
     OR usage_note IS NULL OR btrim(usage_note) = '';
  IF v_bad > 0 THEN
    RAISE EXCEPTION '0010 preflight failed [canonical]: qa_pairs has % row(s) with NULL/blank trigger_text, scenario_hint or usage_note; finish canonical English backfill before dropping legacy *_cn columns', v_bad;
  END IF;
END
$guard_canonical$;
--> statement-breakpoint
DO $guard_overlays$
DECLARE
  v_total bigint;
  v_detail text;
  v_bad bigint;
BEGIN
  WITH expected(entity_type, entity_id) AS (
    SELECT 'topic'::text, id FROM topics
    UNION ALL SELECT 'scene'::text, id FROM scenes
    UNION ALL SELECT 'sub_scene'::text, id FROM sub_scenes
    UNION ALL SELECT 'qa_pair'::text, id FROM qa_pairs
    UNION ALL SELECT 'practice_question'::text, id FROM practice_questions
    UNION ALL SELECT 'phrase'::text, id FROM phrases
    UNION ALL SELECT 'phrase_example'::text, id::text FROM phrase_examples
    UNION ALL SELECT 'vocabulary'::text, id FROM vocabulary
    UNION ALL SELECT 'dictionary'::text, (type || ':' || key) FROM dictionaries
  ),
  missing AS (
    SELECT e.entity_type
    FROM expected e
    LEFT JOIN content_localizations cl
      ON cl.entity_type = e.entity_type
     AND cl.entity_id = e.entity_id
     AND cl.locale = 'zh'
     AND cl.status = 'published'
     AND cl.hash_version = 'v1'
     AND cl.source_hash IS NOT NULL
     AND btrim(cl.source_hash) <> ''
    WHERE cl.entity_id IS NULL
  )
  SELECT count(*), string_agg(entity_type || '=' || n, ', ' ORDER BY entity_type)
  INTO v_total, v_detail
  FROM (SELECT entity_type, count(*) AS n FROM missing GROUP BY entity_type) s;
  IF v_total > 0 THEN
    RAISE EXCEPTION '0010 preflight failed [overlays]: % canonical row(s) have no usable published zh overlay (locale=zh, status=published, hash_version=v1, non-empty source_hash): %; backfill/publish/validate zh overlays before dropping legacy Chinese columns or keys', v_total, v_detail;
  END IF;

  SELECT count(*) INTO v_bad
  FROM content_localizations
  WHERE locale = 'zh' AND status = 'published'
    AND jsonb_typeof(payload) IS DISTINCT FROM 'object';
  IF v_bad > 0 THEN
    RAISE EXCEPTION '0010 preflight failed [overlays]: % published zh overlay row(s) have a non-object jsonb payload', v_bad;
  END IF;
END
$guard_overlays$;
--> statement-breakpoint
DO $guard_jsonb$
DECLARE
  v_bad bigint;
BEGIN
  -- Containers first: every later jsonb_array_elements() below relies on these checks.
  SELECT count(*) INTO v_bad
  FROM qa_pairs
  WHERE jsonb_typeof(follow_ups) IS DISTINCT FROM 'array'
     OR jsonb_typeof(alternatives) IS DISTINCT FROM 'array'
     OR jsonb_typeof(vocabulary) IS DISTINCT FROM 'array';
  IF v_bad > 0 THEN
    RAISE EXCEPTION '0010 preflight failed [jsonb]: qa_pairs.follow_ups, alternatives and vocabulary must all be JSON arrays; % row(s) violate this', v_bad;
  END IF;

  -- follow_ups: canonical text + pre-existing stable unique id (0010 strips text_cn).
  SELECT count(*) INTO v_bad
  FROM qa_pairs q
  WHERE EXISTS (
    SELECT 1
    FROM jsonb_array_elements(q.follow_ups) AS t(elem)
    WHERE jsonb_typeof(t.elem) IS DISTINCT FROM 'object'
       OR jsonb_typeof(t.elem -> 'text') IS DISTINCT FROM 'string'
       OR btrim(t.elem ->> 'text') = ''
       OR jsonb_typeof(t.elem -> 'id') IS DISTINCT FROM 'string'
       OR btrim(t.elem ->> 'id') = ''
  );
  IF v_bad > 0 THEN
    RAISE EXCEPTION '0010 preflight failed [jsonb]: qa_pairs.follow_ups has % row(s) with a non-object element, empty canonical text, or missing/non-string id; stable ids and canonical text must exist before 0010 strips text_cn', v_bad;
  END IF;

  SELECT count(*) INTO v_bad
  FROM qa_pairs q
  WHERE (SELECT count(*) FROM jsonb_array_elements(q.follow_ups))
        <> (SELECT count(DISTINCT (t.elem ->> 'id')) FROM jsonb_array_elements(q.follow_ups) AS t(elem));
  IF v_bad > 0 THEN
    RAISE EXCEPTION '0010 preflight failed [jsonb]: qa_pairs.follow_ups has % row(s) with duplicate element ids; overlay alignment by id would be ambiguous', v_bad;
  END IF;

  -- alternatives: canonical text/level + stable unique id (0010 strips text_cn, keeps level).
  SELECT count(*) INTO v_bad
  FROM qa_pairs q
  WHERE EXISTS (
    SELECT 1
    FROM jsonb_array_elements(q.alternatives) AS t(elem)
    WHERE jsonb_typeof(t.elem) IS DISTINCT FROM 'object'
       OR jsonb_typeof(t.elem -> 'text') IS DISTINCT FROM 'string'
       OR btrim(t.elem ->> 'text') = ''
       OR jsonb_typeof(t.elem -> 'id') IS DISTINCT FROM 'string'
       OR btrim(t.elem ->> 'id') = ''
       OR (t.elem ->> 'level') IS NULL
       OR (t.elem ->> 'level') NOT IN ('basic', 'natural', 'polite')
  );
  IF v_bad > 0 THEN
    RAISE EXCEPTION '0010 preflight failed [jsonb]: qa_pairs.alternatives has % row(s) with a non-object element, empty canonical text, missing/non-string id, or level outside (basic, natural, polite)', v_bad;
  END IF;

  SELECT count(*) INTO v_bad
  FROM qa_pairs q
  WHERE (SELECT count(*) FROM jsonb_array_elements(q.alternatives))
        <> (SELECT count(DISTINCT (t.elem ->> 'id')) FROM jsonb_array_elements(q.alternatives) AS t(elem));
  IF v_bad > 0 THEN
    RAISE EXCEPTION '0010 preflight failed [jsonb]: qa_pairs.alternatives has % row(s) with duplicate element ids; overlay alignment by id would be ambiguous', v_bad;
  END IF;

  -- qa_pairs.vocabulary is canonical English with stable ids (overlay aligns by id).
  SELECT count(*) INTO v_bad
  FROM qa_pairs q
  WHERE EXISTS (
    SELECT 1
    FROM jsonb_array_elements(q.vocabulary) AS t(elem)
    WHERE jsonb_typeof(t.elem) IS DISTINCT FROM 'object'
       OR jsonb_typeof(t.elem -> 'id') IS DISTINCT FROM 'string'
       OR btrim(t.elem ->> 'id') = ''
       OR jsonb_typeof(t.elem -> 'word') IS DISTINCT FROM 'string'
       OR btrim(t.elem ->> 'word') = ''
       OR jsonb_typeof(t.elem -> 'meaning') IS DISTINCT FROM 'string'
       OR btrim(t.elem ->> 'meaning') = ''
       OR (t.elem ->> 'level') IS NULL
       OR (t.elem ->> 'level') NOT IN ('basic', 'natural', 'polite')
  );
  IF v_bad > 0 THEN
    RAISE EXCEPTION '0010 preflight failed [jsonb]: qa_pairs.vocabulary has % row(s) with a non-object element or missing/invalid id, word, meaning, level', v_bad;
  END IF;

  SELECT count(*) INTO v_bad
  FROM qa_pairs q
  WHERE (SELECT count(*) FROM jsonb_array_elements(q.vocabulary))
        <> (SELECT count(DISTINCT (t.elem ->> 'id')) FROM jsonb_array_elements(q.vocabulary) AS t(elem));
  IF v_bad > 0 THEN
    RAISE EXCEPTION '0010 preflight failed [jsonb]: qa_pairs.vocabulary has % row(s) with duplicate element ids; overlay alignment by id would be ambiguous', v_bad;
  END IF;

  -- practice_questions.content: object; canonical intentOptions[].text/id/isCorrect must
  -- already exist before 0010 strips intentCn/textCn and the legacy top-level keys.
  SELECT count(*) INTO v_bad
  FROM practice_questions
  WHERE jsonb_typeof(content) IS DISTINCT FROM 'object';
  IF v_bad > 0 THEN
    RAISE EXCEPTION '0010 preflight failed [jsonb]: practice_questions.content must be a JSON object; % row(s) violate this', v_bad;
  END IF;

  SELECT count(*) INTO v_bad
  FROM practice_questions p
  WHERE p.content ? 'intentOptions'
    AND jsonb_typeof(p.content -> 'intentOptions') IS DISTINCT FROM 'array';
  IF v_bad > 0 THEN
    RAISE EXCEPTION '0010 preflight failed [jsonb]: practice_questions.content.intentOptions must be a JSON array when present; % row(s) violate this', v_bad;
  END IF;

  SELECT count(*) INTO v_bad
  FROM practice_questions p
  WHERE p.content ? 'intentOptions'
    AND EXISTS (
      SELECT 1
      FROM jsonb_array_elements(p.content -> 'intentOptions') AS t(elem)
      WHERE jsonb_typeof(t.elem) IS DISTINCT FROM 'object'
         OR jsonb_typeof(t.elem -> 'id') IS DISTINCT FROM 'string'
         OR btrim(t.elem ->> 'id') = ''
         OR jsonb_typeof(t.elem -> 'text') IS DISTINCT FROM 'string'
         OR btrim(t.elem ->> 'text') = ''
         OR jsonb_typeof(t.elem -> 'isCorrect') IS DISTINCT FROM 'boolean'
    );
  IF v_bad > 0 THEN
    RAISE EXCEPTION '0010 preflight failed [jsonb]: practice_questions.content.intentOptions has % row(s) with a non-object element or missing/invalid id, canonical text, or boolean isCorrect', v_bad;
  END IF;

  SELECT count(*) INTO v_bad
  FROM practice_questions p
  WHERE p.content ? 'intentOptions'
    AND (SELECT count(*) FROM jsonb_array_elements(p.content -> 'intentOptions'))
        <> (SELECT count(DISTINCT (t.elem ->> 'id')) FROM jsonb_array_elements(p.content -> 'intentOptions') AS t(elem));
  IF v_bad > 0 THEN
    RAISE EXCEPTION '0010 preflight failed [jsonb]: practice_questions.content.intentOptions has % row(s) with duplicate option ids; overlay alignment by id would be ambiguous', v_bad;
  END IF;

  SELECT count(*) INTO v_bad
  FROM practice_questions p
  WHERE (p.content ? 'situationCn' AND COALESCE(btrim(p.content ->> 'situation'), '') = '')
     OR (p.content ? 'intentCn' AND COALESCE(btrim(p.content ->> 'intent'), '') = '')
     OR (p.content ? 'hintCn' AND COALESCE(btrim(p.content ->> 'hint'), '') = '')
     OR (p.content ? 'explanationCn' AND COALESCE(btrim(p.content ->> 'explanation'), '') = '')
     OR (p.content ? 'speakerTextCn' AND COALESCE(btrim(p.content ->> 'speakerText'), '') = '');
  IF v_bad > 0 THEN
    RAISE EXCEPTION '0010 preflight failed [jsonb]: practice_questions.content has % row(s) where a legacy *Cn key is present but its canonical English counterpart is missing/blank; refusing to strip the only text', v_bad;
  END IF;

  -- vocabulary.examples: NULL or array; each element needs non-empty canonical en and a
  -- pre-existing stable unique id before 0010 strips zh/cn.
  SELECT count(*) INTO v_bad
  FROM vocabulary
  WHERE examples IS NOT NULL
    AND jsonb_typeof(examples) IS DISTINCT FROM 'array';
  IF v_bad > 0 THEN
    RAISE EXCEPTION '0010 preflight failed [jsonb]: vocabulary.examples is non-NULL and not a JSON array in % row(s); 0010 would silently skip malformed examples and might leave legacy keys behind', v_bad;
  END IF;

  SELECT count(*) INTO v_bad
  FROM vocabulary v
  WHERE v.examples IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM jsonb_array_elements(v.examples) AS t(elem)
      WHERE jsonb_typeof(t.elem) IS DISTINCT FROM 'object'
         OR jsonb_typeof(t.elem -> 'en') IS DISTINCT FROM 'string'
         OR btrim(t.elem ->> 'en') = ''
         OR jsonb_typeof(t.elem -> 'id') IS DISTINCT FROM 'string'
         OR btrim(t.elem ->> 'id') = ''
    );
  IF v_bad > 0 THEN
    RAISE EXCEPTION '0010 preflight failed [jsonb]: vocabulary.examples has % row(s) with a non-object element or missing/invalid canonical en or stable id', v_bad;
  END IF;

  SELECT count(*) INTO v_bad
  FROM vocabulary v
  WHERE v.examples IS NOT NULL
    AND (SELECT count(*) FROM jsonb_array_elements(v.examples))
        <> (SELECT count(DISTINCT (t.elem ->> 'id')) FROM jsonb_array_elements(v.examples) AS t(elem));
  IF v_bad > 0 THEN
    RAISE EXCEPTION '0010 preflight failed [jsonb]: vocabulary.examples has % row(s) with duplicate element ids; overlay alignment by id would be ambiguous', v_bad;
  END IF;
END
$guard_jsonb$;
--> statement-breakpoint
ALTER TABLE qa_pairs ALTER COLUMN learning_goal SET NOT NULL;
--> statement-breakpoint
ALTER TABLE vocabulary ALTER COLUMN definition SET NOT NULL;
--> statement-breakpoint
ALTER TABLE dictionaries RENAME COLUMN en TO label;
--> statement-breakpoint
ALTER TABLE dictionaries DROP COLUMN zh;
--> statement-breakpoint
ALTER TABLE qa_pairs DROP COLUMN trigger_text_cn, DROP COLUMN scenario_hint_cn;
--> statement-breakpoint
ALTER TABLE phrases DROP COLUMN chinese;
--> statement-breakpoint
ALTER TABLE phrase_examples DROP COLUMN chinese;
--> statement-breakpoint
ALTER TABLE vocabulary DROP COLUMN translation;
--> statement-breakpoint
UPDATE qa_pairs
SET follow_ups = COALESCE((
  SELECT jsonb_agg(
    (elem - 'text_cn')
    || jsonb_build_object('id', COALESCE(elem->>'id', 'fu_' || ordinality::text))
  )
  FROM jsonb_array_elements(follow_ups) WITH ORDINALITY AS t(elem, ordinality)
), '[]'::jsonb);
--> statement-breakpoint
UPDATE qa_pairs
SET alternatives = COALESCE((
  SELECT jsonb_agg(
    (elem - 'text_cn')
    || jsonb_build_object('id', COALESCE(elem->>'id', 'alt_' || ordinality::text))
  )
  FROM jsonb_array_elements(alternatives) WITH ORDINALITY AS t(elem, ordinality)
), '[]'::jsonb);
--> statement-breakpoint
UPDATE practice_questions
SET content = content - 'speakerTextCn' - 'speakerTextTranslation'
  - 'situationCn' - 'intentCn' - 'hintCn' - 'explanationCn' - 'analysisCn'
  - 'intentTranslation' - 'explanationTranslation';
--> statement-breakpoint
UPDATE practice_questions
SET content = jsonb_set(
  content,
  '{intentOptions}',
  COALESCE((
    SELECT jsonb_agg(elem - 'intentCn' - 'textCn')
    FROM jsonb_array_elements(content->'intentOptions') AS elem
  ), '[]'::jsonb)
)
WHERE content ? 'intentOptions';
--> statement-breakpoint
UPDATE vocabulary
SET examples = COALESCE((
  SELECT jsonb_agg(elem - 'zh' - 'cn')
  FROM jsonb_array_elements(examples) AS elem
), '[]'::jsonb)
WHERE jsonb_typeof(examples) = 'array';
