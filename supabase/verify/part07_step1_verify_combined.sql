-- Part 07 Step 1 verification, single result — READ-ONLY. Run in csl-test after applying
-- 20261219100000 … 20261219100800. One SELECT returning one table:
--   check_name | expected | actual | passed
-- Every row should show passed = true. Same coverage as part07_step1_verify.sql.
-- Not a migration: lives outside supabase/migrations on purpose.

WITH new_tables (ord, t) AS (
  VALUES
    (1, 'knowledge_domains'),
    (2, 'hos_dimensions'),
    (3, 'learning_media'),
    (4, 'learning_item_dimensions'),
    (5, 'learning_item_practices'),
    (6, 'learning_item_related'),
    (7, 'learning_pathways'),
    (8, 'learning_pathway_items'),
    (9, 'knowledge_revisions'),
    (10, 'ip_assets'),
    (11, 'ip_asset_links'),
    (12, 'learning_items')
),
tbl AS (
  SELECT nt.ord, nt.t, c.oid AS rel, c.relrowsecurity, c.relforcerowsecurity
  FROM new_tables nt
  LEFT JOIN pg_class c ON c.oid = to_regclass('public.' || nt.t)
),
grant_checks (ord, check_name, role_name, table_name, privilege, expect) AS (
  VALUES
    (1, 'anon cannot SELECT learning_items', 'anon', 'learning_items', 'SELECT', false),
    (2, 'anon can SELECT knowledge_domains', 'anon', 'knowledge_domains', 'SELECT', true),
    (3, 'anon can SELECT hos_dimensions', 'anon', 'hos_dimensions', 'SELECT', true),
    (4, 'authenticated cannot SELECT learning_media', 'authenticated', 'learning_media', 'SELECT', false),
    (5, 'authenticated cannot SELECT ip_assets', 'authenticated', 'ip_assets', 'SELECT', false),
    (6, 'authenticated cannot SELECT knowledge_revisions', 'authenticated', 'knowledge_revisions', 'SELECT', false),
    (7, 'service_role cannot UPDATE knowledge_revisions', 'service_role', 'knowledge_revisions', 'UPDATE', false),
    (8, 'service_role cannot DELETE knowledge_revisions', 'service_role', 'knowledge_revisions', 'DELETE', false),
    (9, 'service_role cannot TRUNCATE knowledge_revisions', 'service_role', 'knowledge_revisions', 'TRUNCATE', false),
    (10, 'service_role can INSERT knowledge_revisions', 'service_role', 'knowledge_revisions', 'INSERT', true)
),
new_columns (col) AS (
  VALUES
    ('module_code'), ('sequence_number'), ('language'), ('knowledge_domain_id'),
    ('publication_status'), ('access_level'), ('estimated_minutes'), ('main_media_kind'),
    ('youtube_video_id'), ('media_id'), ('written_content'), ('key_insights'),
    ('reflection_questions'), ('daily_action'), ('references_list'), ('knowledge_types'),
    ('author_name'), ('reviewer_name'), ('expert_review_required'), ('expert_type'),
    ('expert_reviewer_name'), ('last_reviewed_at'), ('rights_confirmed'), ('approved_by'),
    ('approved_at'), ('content_version'), ('published_at'), ('translation_group_id')
),
expected_constraints (name) AS (
  VALUES
    ('learning_items_module_code_format'),
    ('learning_items_sequence_number_check'),
    ('learning_items_language_check'),
    ('learning_items_publication_status_check'),
    ('learning_items_access_level_check'),
    ('learning_items_estimated_minutes_check'),
    ('learning_items_main_media_kind_check'),
    ('learning_items_youtube_video_id_format'),
    ('learning_items_key_insights_array'),
    ('learning_items_reflection_questions_array'),
    ('learning_items_references_list_array'),
    ('learning_items_knowledge_types_check'),
    ('learning_items_content_version_check')
),
expected_indexes (name) AS (
  VALUES
    ('learning_items_module_code_uidx'),
    ('learning_items_sequence_number_uidx')
),
expected_triggers (ord, table_name, tgname) AS (
  VALUES
    (1, 'learning_items', 'learning_items_a_sync_publication_trg'),
    (2, 'learning_items', 'learning_items_b_lock_module_identity_trg'),
    (3, 'learning_items', 'learning_items_c_module_publish_gate_trg'),
    (4, 'knowledge_revisions', 'knowledge_revisions_no_truncate_trg'),
    (5, 'knowledge_revisions', 'knowledge_revisions_no_update_delete_trg')
),
expected_functions (ord, proname) AS (
  VALUES
    (1, 'learning_items_sync_publication'),
    (2, 'learning_items_lock_module_identity'),
    (3, 'learning_items_module_publish_gate'),
    (4, 'knowledge_revisions_append_only')
),
bucket AS (
  SELECT public, file_size_limit, allowed_mime_types
  FROM storage.buckets
  WHERE id = 'learning-module-media'
),
checks (section, ord, check_name, expected, actual, passed) AS (
  -- 1. Tables exist.
  SELECT 1, ord, ('table exists: ' || t)::text, 'true'::text,
         (rel IS NOT NULL)::text, rel IS NOT NULL
  FROM tbl

  -- 2. Row security enabled.
  UNION ALL
  SELECT 2, ord, 'RLS enabled: ' || t, 'true',
         COALESCE(relrowsecurity::text, 'table missing'), COALESCE(relrowsecurity, false)
  FROM tbl

  -- 3. Row security forced.
  UNION ALL
  SELECT 3, ord, 'RLS forced: ' || t, 'true',
         COALESCE(relforcerowsecurity::text, 'table missing'), COALESCE(relforcerowsecurity, false)
  FROM tbl

  -- 4. Key grants.
  UNION ALL
  SELECT 4, g.ord, 'grant: ' || g.check_name, g.expect::text,
         COALESCE(
           has_table_privilege(g.role_name::name, to_regclass('public.' || g.table_name), g.privilege)::text,
           'table missing'
         ),
         COALESCE(
           has_table_privilege(g.role_name::name, to_regclass('public.' || g.table_name), g.privilege) = g.expect,
           false
         )
  FROM grant_checks g

  -- 5. Seed rows.
  UNION ALL
  SELECT 5, 1, 'seed: the 5 Knowledge Domains', '5', count(*)::text, count(*) = 5
  FROM public.knowledge_domains
  WHERE slug IN (
    'understanding-the-human-being',
    'living-well',
    'meaning-and-inner-development',
    'relationships-and-society',
    'future-and-contribution'
  )
  UNION ALL
  SELECT 5, 2, 'seed: the 9 HOS dimensions', '9', count(*)::text, count(*) = 9
  FROM public.hos_dimensions
  WHERE key IN (
    'body', 'mind', 'emotion', 'energy', 'relationships',
    'purpose', 'work', 'consciousness', 'legacy'
  )

  -- 6. New columns.
  UNION ALL
  SELECT 6, 1, 'learning_items: 28 new columns, all nullable',
         '28 found, 28 nullable, missing: none',
         format(
           '%s found, %s nullable, missing: %s',
           count(c.column_name),
           count(*) FILTER (WHERE c.is_nullable = 'YES'),
           COALESCE(string_agg(nc.col, ', ') FILTER (WHERE c.column_name IS NULL), 'none')
         ),
         count(c.column_name) = 28 AND count(*) FILTER (WHERE c.is_nullable = 'YES') = 28
  FROM new_columns nc
  LEFT JOIN information_schema.columns c
    ON c.table_schema = 'public'
   AND c.table_name = 'learning_items'
   AND c.column_name = nc.col
  UNION ALL
  SELECT 6, 2, 'content_progress.declared_completed_at (timestamptz, nullable)',
         'timestamp with time zone, YES',
         COALESCE(
           (SELECT c.data_type::text || ', ' || c.is_nullable::text
            FROM information_schema.columns c
            WHERE c.table_schema = 'public'
              AND c.table_name = 'content_progress'
              AND c.column_name = 'declared_completed_at'),
           'missing'
         ),
         COALESCE(
           (SELECT c.data_type::text = 'timestamp with time zone' AND c.is_nullable::text = 'YES'
            FROM information_schema.columns c
            WHERE c.table_schema = 'public'
              AND c.table_name = 'content_progress'
              AND c.column_name = 'declared_completed_at'),
           false
         )

  -- 7. Backfill and sync.
  UNION ALL
  SELECT 7, 1, 'learning_items rows without publication_status', '0',
         count(*) FILTER (WHERE publication_status IS NULL)::text,
         count(*) FILTER (WHERE publication_status IS NULL) = 0
  FROM public.learning_items
  UNION ALL
  SELECT 7, 2, 'learning_items rows where is_published and publication_status disagree', '0',
         count(*) FILTER (WHERE is_published IS DISTINCT FROM (publication_status = 'published'))::text,
         count(*) FILTER (WHERE is_published IS DISTINCT FROM (publication_status = 'published')) = 0
  FROM public.learning_items

  -- 8. Constraints and unique indexes.
  UNION ALL
  SELECT 8, 1, 'learning_items: 13 Part 07 check constraints',
         '13 found, missing: none',
         format(
           '%s found, missing: %s',
           count(pc.oid),
           COALESCE(string_agg(ec.name, ', ') FILTER (WHERE pc.oid IS NULL), 'none')
         ),
         count(pc.oid) = 13
  FROM expected_constraints ec
  LEFT JOIN pg_constraint pc
    ON pc.conrelid = to_regclass('public.learning_items')
   AND pc.conname = ec.name
  UNION ALL
  SELECT 8, 2, 'learning_items: unique indexes on module_code and sequence_number',
         '2 unique, missing: none',
         format(
           '%s unique, missing: %s',
           count(ix.indexrelid) FILTER (WHERE ix.indisunique),
           COALESCE(string_agg(ei.name, ', ') FILTER (WHERE ix.indexrelid IS NULL OR NOT ix.indisunique), 'none')
         ),
         count(ix.indexrelid) FILTER (WHERE ix.indisunique) = 2
  FROM expected_indexes ei
  LEFT JOIN pg_index ix
    ON ix.indexrelid = to_regclass('public.' || ei.name)
   AND ix.indrelid = to_regclass('public.learning_items')

  -- 9. Triggers.
  UNION ALL
  SELECT 9, et.ord, 'trigger: ' || et.table_name || '.' || et.tgname,
         'present, enabled',
         CASE
           WHEN tr.oid IS NULL THEN 'missing'
           WHEN tr.tgenabled IN ('O', 'A') THEN 'present, enabled'
           ELSE 'present, tgenabled=' || tr.tgenabled::text
         END,
         COALESCE(tr.tgenabled IN ('O', 'A'), false)
  FROM expected_triggers et
  LEFT JOIN pg_trigger tr
    ON tr.tgrelid = to_regclass('public.' || et.table_name)
   AND tr.tgname = et.tgname
   AND NOT tr.tgisinternal

  -- 10. Functions not executable by anon or authenticated.
  UNION ALL
  SELECT 10, ef.ord, 'function not executable by anon/authenticated: ' || ef.proname,
         'anon=false, authenticated=false',
         CASE
           WHEN p.oid IS NULL THEN 'missing'
           ELSE format(
             'anon=%s, authenticated=%s',
             has_function_privilege('anon', p.oid, 'EXECUTE')::text,
             has_function_privilege('authenticated', p.oid, 'EXECUTE')::text
           )
         END,
         COALESCE(
           NOT has_function_privilege('anon', p.oid, 'EXECUTE')
           AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE'),
           false
         )
  FROM expected_functions ef
  LEFT JOIN pg_proc p
    ON p.proname = ef.proname
   AND p.pronamespace = 'public'::regnamespace

  -- 11. learning_items read policies.
  UNION ALL
  SELECT 11, 1, 'policy learning_items_select_published_authenticated: SELECT, authenticated, USING (is_published = true)',
         'SELECT | {authenticated} | (is_published = true)',
         COALESCE(
           (SELECT format('%s | %s | %s', pp.cmd, pp.roles::text, pp.qual)
            FROM pg_policies pp
            WHERE pp.schemaname = 'public'
              AND pp.tablename = 'learning_items'
              AND pp.policyname = 'learning_items_select_published_authenticated'),
           'missing'
         ),
         COALESCE(
           (SELECT pp.cmd = 'SELECT'
                   AND pp.roles = ARRAY['authenticated']::name[]
                   AND pp.qual = '(is_published = true)'
            FROM pg_policies pp
            WHERE pp.schemaname = 'public'
              AND pp.tablename = 'learning_items'
              AND pp.policyname = 'learning_items_select_published_authenticated'),
           false
         )
  UNION ALL
  SELECT 11, 2, 'no other learning_items SELECT/ALL policy for authenticated with USING (true)',
         'none',
         COALESCE(string_agg(pp.policyname::text, ', '), 'none'),
         count(*) = 0
  FROM pg_policies pp
  WHERE pp.schemaname = 'public'
    AND pp.tablename = 'learning_items'
    AND pp.policyname <> 'learning_items_select_published_authenticated'
    AND pp.cmd IN ('SELECT', 'ALL')
    AND pp.roles && ARRAY['authenticated', 'public']::name[]
    AND btrim(pp.qual) IN ('true', '(true)')
  UNION ALL
  SELECT 11, 3, 'old policy learning_items_select_authenticated is gone', '0',
         count(*)::text, count(*) = 0
  FROM pg_policies pp
  WHERE pp.schemaname = 'public'
    AND pp.tablename = 'learning_items'
    AND pp.policyname = 'learning_items_select_authenticated'

  -- 12. Module media bucket.
  UNION ALL
  SELECT 12, 1, 'bucket learning-module-media exists', '1',
         count(*)::text, count(*) = 1
  FROM bucket
  UNION ALL
  SELECT 12, 2, 'bucket is private', 'false',
         COALESCE((SELECT b.public::text FROM bucket b), 'missing'),
         COALESCE((SELECT b.public = false FROM bucket b), false)
  UNION ALL
  SELECT 12, 3, 'bucket file size limit is 50 MB', '52428800',
         COALESCE((SELECT b.file_size_limit::text FROM bucket b), 'missing'),
         COALESCE((SELECT b.file_size_limit = 52428800 FROM bucket b), false)
  UNION ALL
  SELECT 12, 4, 'bucket allowed types (exactly these 7)',
         'audio/mp4, audio/mpeg, image/jpeg, image/png, image/webp, text/vtt, video/mp4',
         COALESCE(
           (SELECT array_to_string(ARRAY(SELECT m FROM unnest(b.allowed_mime_types) AS m ORDER BY m COLLATE "C"), ', ')
            FROM bucket b),
           'missing'
         ),
         COALESCE(
           (SELECT b.allowed_mime_types @> ARRAY['audio/mpeg', 'audio/mp4', 'video/mp4', 'text/vtt', 'image/jpeg', 'image/png', 'image/webp']::text[]
                   AND b.allowed_mime_types <@ ARRAY['audio/mpeg', 'audio/mp4', 'video/mp4', 'text/vtt', 'image/jpeg', 'image/png', 'image/webp']::text[]
            FROM bucket b),
           false
         )

  -- 13. No storage.objects policies on the bucket.
  UNION ALL
  SELECT 13, 1, 'no storage.objects policies mention learning-module-media', '0',
         count(*)::text, count(*) = 0
  FROM pg_policies pp
  WHERE pp.schemaname = 'storage'
    AND pp.tablename = 'objects'
    AND (
      pp.qual::text ILIKE '%learning-module-media%'
      OR pp.with_check::text ILIKE '%learning-module-media%'
    )
)
SELECT check_name, expected, actual, passed
FROM checks
ORDER BY section, ord;
