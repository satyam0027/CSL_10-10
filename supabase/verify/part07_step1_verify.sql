-- Part 07 Step 1 verification — READ-ONLY. Run in csl-test after applying
-- 20261219100000 … 20261219100800. Every statement is a SELECT; nothing is changed.
-- Not a migration: lives outside supabase/migrations on purpose.

-- 1. Every new table exists (expect exists = true on all 12 rows).
SELECT t AS table_name, to_regclass('public.' || t) IS NOT NULL AS exists
FROM unnest(ARRAY[
  'knowledge_domains',
  'hos_dimensions',
  'learning_media',
  'learning_item_dimensions',
  'learning_item_practices',
  'learning_item_related',
  'learning_pathways',
  'learning_pathway_items',
  'knowledge_revisions',
  'ip_assets',
  'ip_asset_links',
  'learning_items'
]) AS t
ORDER BY t;

-- 2. Row security enabled AND forced (expect both true on every row).
SELECT c.relname AS table_name,
       c.relrowsecurity AS rls_enabled,
       c.relforcerowsecurity AS rls_forced
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN (
    'knowledge_domains',
    'hos_dimensions',
    'learning_media',
    'learning_item_dimensions',
    'learning_item_practices',
    'learning_item_related',
    'learning_pathways',
    'learning_pathway_items',
    'knowledge_revisions',
    'ip_assets',
    'ip_asset_links',
    'learning_items'
  )
ORDER BY c.relname;

-- 3. Table grants for anon / authenticated / service_role.
-- Expected:
--   knowledge_domains, hos_dimensions: anon SELECT; authenticated SELECT; service_role all
--   learning_item_dimensions, learning_item_practices, learning_item_related,
--   learning_pathways, learning_pathway_items: authenticated SELECT; service_role all; no anon
--   learning_media, ip_assets, ip_asset_links: service_role all only
--   knowledge_revisions: service_role INSERT, SELECT only (no UPDATE, DELETE, TRUNCATE)
--   learning_items: no anon; authenticated DELETE, INSERT, SELECT, UPDATE (Part 4, gated by policy); service_role all
SELECT g.table_name,
       g.grantee,
       string_agg(g.privilege_type, ', ' ORDER BY g.privilege_type) AS privileges
FROM information_schema.role_table_grants g
WHERE g.table_schema = 'public'
  AND g.grantee IN ('anon', 'authenticated', 'service_role', 'PUBLIC')
  AND g.table_name IN (
    'knowledge_domains',
    'hos_dimensions',
    'learning_media',
    'learning_item_dimensions',
    'learning_item_practices',
    'learning_item_related',
    'learning_pathways',
    'learning_pathway_items',
    'knowledge_revisions',
    'ip_assets',
    'ip_asset_links',
    'learning_items'
  )
GROUP BY g.table_name, g.grantee
ORDER BY g.table_name, g.grantee;

-- 3b. Quick pass/fail on the grants that matter most (expect every column true).
SELECT
  NOT has_table_privilege('anon', 'public.learning_items', 'SELECT') AS anon_cannot_read_learning_items,
  has_table_privilege('anon', 'public.knowledge_domains', 'SELECT') AS anon_reads_domains,
  has_table_privilege('anon', 'public.hos_dimensions', 'SELECT') AS anon_reads_dimensions,
  NOT has_table_privilege('authenticated', 'public.learning_media', 'SELECT') AS members_cannot_read_media,
  NOT has_table_privilege('authenticated', 'public.ip_assets', 'SELECT') AS members_cannot_read_ip_assets,
  NOT has_table_privilege('authenticated', 'public.knowledge_revisions', 'SELECT') AS members_cannot_read_revisions,
  NOT has_table_privilege('service_role', 'public.knowledge_revisions', 'UPDATE') AS service_cannot_update_revisions,
  NOT has_table_privilege('service_role', 'public.knowledge_revisions', 'DELETE') AS service_cannot_delete_revisions,
  NOT has_table_privilege('service_role', 'public.knowledge_revisions', 'TRUNCATE') AS service_cannot_truncate_revisions,
  has_table_privilege('service_role', 'public.knowledge_revisions', 'INSERT') AS service_can_insert_revisions;

-- 4. Seed rows: 5 Knowledge Domains in order.
SELECT sort_order, slug, title_en, title_hi
FROM public.knowledge_domains
ORDER BY sort_order;

-- 4b. Seed rows: 9 HOS dimensions in order.
SELECT sort_order, key, title_en, title_hi
FROM public.hos_dimensions
ORDER BY sort_order;

-- 4c. Seed pass/fail (expect both true).
SELECT
  (SELECT count(*) FROM public.knowledge_domains
    WHERE slug IN (
      'understanding-the-human-being',
      'living-well',
      'meaning-and-inner-development',
      'relationships-and-society',
      'future-and-contribution'
    )) = 5 AS five_domains_ok,
  (SELECT count(*) FROM public.hos_dimensions
    WHERE key IN (
      'body', 'mind', 'emotion', 'energy', 'relationships',
      'purpose', 'work', 'consciousness', 'legacy'
    )) = 9 AS nine_dimensions_ok;

-- 5. New learning_items columns (expect 28 rows, all is_nullable = YES).
SELECT column_name, data_type, udt_name, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'learning_items'
  AND column_name IN (
    'module_code', 'sequence_number', 'language', 'knowledge_domain_id',
    'publication_status', 'access_level', 'estimated_minutes', 'main_media_kind',
    'youtube_video_id', 'media_id', 'written_content', 'key_insights',
    'reflection_questions', 'daily_action', 'references_list', 'knowledge_types',
    'author_name', 'reviewer_name', 'expert_review_required', 'expert_type',
    'expert_reviewer_name', 'last_reviewed_at', 'rights_confirmed', 'approved_by',
    'approved_at', 'content_version', 'published_at', 'translation_group_id'
  )
ORDER BY column_name;

-- 5b. content_progress.declared_completed_at (expect 1 row, timestamp with time zone, YES).
SELECT column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'content_progress'
  AND column_name = 'declared_completed_at';

-- 5c. Backfill and sync (expect both 0).
SELECT
  count(*) FILTER (WHERE publication_status IS NULL) AS rows_without_status,
  count(*) FILTER (WHERE is_published IS DISTINCT FROM (publication_status = 'published')) AS rows_out_of_sync
FROM public.learning_items;

-- 5d. Constraints on learning_items added by Part 07.
SELECT conname, pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE conrelid = to_regclass('public.learning_items')
  AND conname IN (
    'learning_items_module_code_format',
    'learning_items_sequence_number_check',
    'learning_items_language_check',
    'learning_items_publication_status_check',
    'learning_items_access_level_check',
    'learning_items_estimated_minutes_check',
    'learning_items_main_media_kind_check',
    'learning_items_youtube_video_id_format',
    'learning_items_key_insights_array',
    'learning_items_reflection_questions_array',
    'learning_items_references_list_array',
    'learning_items_knowledge_types_check',
    'learning_items_content_version_check'
  )
ORDER BY conname;

-- 5e. Unique indexes on module_code and sequence_number (expect 2 rows).
SELECT indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND tablename = 'learning_items'
  AND indexname IN ('learning_items_module_code_uidx', 'learning_items_sequence_number_uidx')
ORDER BY indexname;

-- 6. The three learning_items triggers (expect 3 rows, enabled = 'O').
SELECT t.tgname, t.tgenabled AS enabled, pg_get_triggerdef(t.oid) AS definition
FROM pg_trigger t
WHERE t.tgrelid = to_regclass('public.learning_items')
  AND NOT t.tgisinternal
  AND t.tgname IN (
    'learning_items_a_sync_publication_trg',
    'learning_items_b_lock_module_identity_trg',
    'learning_items_c_module_publish_gate_trg'
  )
ORDER BY t.tgname;

-- 6b. knowledge_revisions append-only triggers (expect 2 rows).
SELECT t.tgname, t.tgenabled AS enabled, pg_get_triggerdef(t.oid) AS definition
FROM pg_trigger t
WHERE t.tgrelid = to_regclass('public.knowledge_revisions')
  AND NOT t.tgisinternal
ORDER BY t.tgname;

-- 6c. Part 07 functions are not executable by anon or authenticated (expect all false).
SELECT p.proname,
       p.prosecdef AS security_definer,
       has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_execute,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_execute
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'learning_items_sync_publication',
    'learning_items_lock_module_identity',
    'learning_items_module_publish_gate',
    'knowledge_revisions_append_only'
  )
ORDER BY p.proname;

-- 7. Policies. learning_items must show learning_items_select_published_authenticated
-- with qual (is_published = true), plus the unchanged Part 4 learning_items_write_staff,
-- and must NOT show learning_items_select_authenticated.
SELECT tablename, policyname, cmd, roles, qual, with_check
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN (
    'learning_items',
    'knowledge_domains',
    'hos_dimensions',
    'learning_item_dimensions',
    'learning_item_practices',
    'learning_item_related',
    'learning_pathways',
    'learning_pathway_items',
    'learning_media',
    'knowledge_revisions',
    'ip_assets',
    'ip_asset_links'
  )
ORDER BY tablename, policyname;

-- 7b. Old open read policy is gone (expect 0).
SELECT count(*) AS old_open_policy_rows
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename = 'learning_items'
  AND policyname = 'learning_items_select_authenticated';

-- 8. Module media bucket: private, 50 MB, expected types (expect one row, all checks true).
SELECT id,
       public,
       file_size_limit,
       allowed_mime_types,
       public = false AS is_private,
       file_size_limit = 52428800 AS is_50_mb,
       allowed_mime_types @> ARRAY['audio/mpeg', 'audio/mp4', 'video/mp4', 'text/vtt', 'image/jpeg', 'image/png', 'image/webp']::text[]
         AND NOT allowed_mime_types && ARRAY['application/pdf']::text[] AS types_ok
FROM storage.buckets
WHERE id = 'learning-module-media';

-- 8b. No storage.objects policies mention the module bucket (expect 0).
SELECT count(*) AS bucket_policy_rows
FROM pg_policies
WHERE schemaname = 'storage'
  AND tablename = 'objects'
  AND (
    qual::text ILIKE '%learning-module-media%'
    OR with_check::text ILIKE '%learning-module-media%'
  );
