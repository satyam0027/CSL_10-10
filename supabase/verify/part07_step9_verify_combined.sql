-- Part 07 Step 9 verification, single result — READ-ONLY. Run in csl-test after applying
-- 20261222100000_part07_step9_pathway_ip_columns.sql. One SELECT returning one table:
--   check_name | expected | actual | passed
-- Every row should show passed = true.
-- Not a migration: lives outside supabase/migrations on purpose.

WITH step9_tables (ord, t) AS (
  VALUES
    (1, 'learning_pathways'),
    (2, 'learning_pathway_items'),
    (3, 'ip_assets'),
    (4, 'ip_asset_links'),
    (5, 'ip_asset_practice_links')
),
tbl AS (
  SELECT st.ord, st.t, c.oid AS rel, c.relrowsecurity, c.relforcerowsecurity
  FROM step9_tables st
  LEFT JOIN pg_class c ON c.oid = to_regclass('public.' || st.t)
),
grant_checks (ord, check_name, role_name, table_name, privilege, expect) AS (
  VALUES
    (1, 'anon cannot SELECT learning_pathways', 'anon', 'learning_pathways', 'SELECT', false),
    (2, 'authenticated can SELECT learning_pathways (published rows only, by policy)', 'authenticated', 'learning_pathways', 'SELECT', true),
    (3, 'authenticated cannot UPDATE learning_pathways', 'authenticated', 'learning_pathways', 'UPDATE', false),
    (4, 'authenticated cannot INSERT learning_pathway_items', 'authenticated', 'learning_pathway_items', 'INSERT', false),
    (5, 'anon cannot SELECT ip_assets', 'anon', 'ip_assets', 'SELECT', false),
    (6, 'authenticated cannot SELECT ip_assets', 'authenticated', 'ip_assets', 'SELECT', false),
    (7, 'authenticated cannot SELECT ip_asset_links', 'authenticated', 'ip_asset_links', 'SELECT', false),
    (8, 'anon cannot SELECT ip_asset_practice_links', 'anon', 'ip_asset_practice_links', 'SELECT', false),
    (9, 'authenticated cannot SELECT ip_asset_practice_links', 'authenticated', 'ip_asset_practice_links', 'SELECT', false),
    (10, 'service_role can INSERT ip_asset_practice_links', 'service_role', 'ip_asset_practice_links', 'INSERT', true)
),
expected_columns (ord, table_name, col, expect) AS (
  VALUES
    (1, 'learning_pathways', 'language', 'text, NO, default ''en''::text'),
    (2, 'learning_pathways', 'updated_at', 'timestamp with time zone, NO, default now()'),
    (3, 'ip_assets', 'asset_type', 'text, NO, default ''other''::text'),
    (4, 'ip_assets', 'status', 'text, NO, default ''claimed''::text'),
    (5, 'ip_assets', 'reference_number', 'text, YES, default none'),
    (6, 'ip_assets', 'notes', 'text, YES, default none'),
    (7, 'ip_assets', 'archived_at', 'timestamp with time zone, YES, default none'),
    (8, 'ip_assets', 'updated_at', 'timestamp with time zone, NO, default now()'),
    (9, 'ip_asset_practice_links', 'ip_asset_id', 'uuid, NO, default none'),
    (10, 'ip_asset_practice_links', 'practice_id', 'uuid, NO, default none')
),
-- Allowed values are read back from the constraint definition, sorted.
value_checks (ord, table_name, conname, expect) AS (
  VALUES
    (1, 'learning_pathways', 'learning_pathways_language_check', 'en, hi'),
    (2, 'ip_assets', 'ip_assets_asset_type_check',
     'brand_name, content_work, copyright, framework, other, software, trade_secret, trademark'),
    (3, 'ip_assets', 'ip_assets_status_check', 'application_filed, claimed, lapsed, registered')
),
-- Other checks: present, validated, and their definition mentions the key text.
other_checks (ord, table_name, conname, must_mention) AS (
  VALUES
    (1, 'ip_assets', 'ip_assets_registered_needs_reference', 'reference_number'),
    (2, 'ip_assets', 'ip_assets_reference_number_length', '120'),
    (3, 'ip_assets', 'ip_assets_notes_length', '2000'),
    (4, 'ip_assets', 'ip_assets_asset_code_format', 'CSL-IP-')
),
-- Unique rules: constraint type (p = primary key, u = unique) and columns in order.
key_checks (ord, table_name, conname, expect) AS (
  VALUES
    (1, 'ip_asset_practice_links', 'ip_asset_practice_links_pkey', 'p: ip_asset_id, practice_id'),
    (2, 'ip_asset_links', 'ip_asset_links_pkey', 'p: ip_asset_id, learning_item_id'),
    (3, 'ip_assets', 'ip_assets_asset_code_unique', 'u: asset_code'),
    (4, 'learning_pathways', 'learning_pathways_slug_unique', 'u: slug'),
    (5, 'learning_pathway_items', 'learning_pathway_items_pkey', 'p: pathway_id, learning_item_id'),
    (6, 'learning_pathway_items', 'learning_pathway_items_position_unique', 'u: pathway_id, position')
),
fk_checks (ord, col, ref_table) AS (
  VALUES
    (1, 'ip_asset_id', 'ip_assets'),
    (2, 'practice_id', 'practices')
),
expected_triggers (ord, table_name, tgname) AS (
  VALUES
    (1, 'learning_pathways', 'learning_pathways_touch_updated_at_trg'),
    (2, 'ip_assets', 'ip_assets_a_lock_asset_code_trg'),
    (3, 'ip_assets', 'ip_assets_b_touch_updated_at_trg')
),
expected_functions (ord, proname) AS (
  VALUES
    (1, 'part07_touch_updated_at'),
    (2, 'ip_assets_lock_asset_code')
),
policy_checks (ord, table_name, expect) AS (
  VALUES
    (1, 'learning_pathways', 'learning_pathways_select_published'),
    (2, 'learning_pathway_items', 'learning_pathway_items_select_published'),
    (3, 'ip_assets', 'none'),
    (4, 'ip_asset_links', 'none'),
    (5, 'ip_asset_practice_links', 'none')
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

  -- 5. New columns: type, nullability, default.
  UNION ALL
  SELECT 5, ec.ord, 'column: ' || ec.table_name || '.' || ec.col, ec.expect,
         COALESCE(
           format('%s, %s, default %s', c.data_type, c.is_nullable, COALESCE(c.column_default, 'none')),
           'missing'
         ),
         COALESCE(
           format('%s, %s, default %s', c.data_type, c.is_nullable, COALESCE(c.column_default, 'none')) = ec.expect,
           false
         )
  FROM expected_columns ec
  LEFT JOIN information_schema.columns c
    ON c.table_schema = 'public'
   AND c.table_name = ec.table_name
   AND c.column_name = ec.col

  -- 6. Allowed-value checks list exactly these values.
  UNION ALL
  SELECT 6, vc.ord, 'check values: ' || vc.conname, vc.expect,
         COALESCE(
           (SELECT array_to_string(
                     ARRAY(
                       SELECT DISTINCT m[1] COLLATE "C" AS v
                       FROM regexp_matches(pg_get_constraintdef(pc.oid), '''([a-z_]+)''', 'g') AS m
                       ORDER BY v
                     ),
                     ', ')
            FROM pg_constraint pc
            WHERE pc.conrelid = to_regclass('public.' || vc.table_name)
              AND pc.conname = vc.conname
              AND pc.contype = 'c'),
           'missing'
         ),
         COALESCE(
           (SELECT array_to_string(
                     ARRAY(
                       SELECT DISTINCT m[1] COLLATE "C" AS v
                       FROM regexp_matches(pg_get_constraintdef(pc.oid), '''([a-z_]+)''', 'g') AS m
                       ORDER BY v
                     ),
                     ', ') = vc.expect
            FROM pg_constraint pc
            WHERE pc.conrelid = to_regclass('public.' || vc.table_name)
              AND pc.conname = vc.conname
              AND pc.contype = 'c'),
           false
         )
  FROM value_checks vc

  -- 7. Other checks present, validated, and about the right column or limit.
  UNION ALL
  SELECT 7, oc.ord, 'check present and validated: ' || oc.conname,
         'validated, mentions ' || oc.must_mention,
         COALESCE(
           (SELECT CASE WHEN pc.convalidated THEN 'validated' ELSE 'NOT VALID' END
                   || CASE WHEN position(oc.must_mention IN pg_get_constraintdef(pc.oid)) > 0
                           THEN ', mentions ' || oc.must_mention
                           ELSE ', does not mention ' || oc.must_mention END
            FROM pg_constraint pc
            WHERE pc.conrelid = to_regclass('public.' || oc.table_name)
              AND pc.conname = oc.conname
              AND pc.contype = 'c'),
           'missing'
         ),
         COALESCE(
           (SELECT pc.convalidated AND position(oc.must_mention IN pg_get_constraintdef(pc.oid)) > 0
            FROM pg_constraint pc
            WHERE pc.conrelid = to_regclass('public.' || oc.table_name)
              AND pc.conname = oc.conname
              AND pc.contype = 'c'),
           false
         )
  FROM other_checks oc

  -- 8. Unique rules (primary keys and unique constraints) and their columns.
  UNION ALL
  SELECT 8, kc.ord, 'key: ' || kc.conname, kc.expect,
         COALESCE(
           (SELECT pc.contype::text || ': ' || string_agg(a.attname::text, ', ' ORDER BY k.ord)
            FROM pg_constraint pc
            CROSS JOIN LATERAL unnest(pc.conkey) WITH ORDINALITY AS k (attnum, ord)
            JOIN pg_attribute a ON a.attrelid = pc.conrelid AND a.attnum = k.attnum
            WHERE pc.conrelid = to_regclass('public.' || kc.table_name)
              AND pc.conname = kc.conname
            GROUP BY pc.contype),
           'missing'
         ),
         COALESCE(
           (SELECT pc.contype::text || ': ' || string_agg(a.attname::text, ', ' ORDER BY k.ord) = kc.expect
            FROM pg_constraint pc
            CROSS JOIN LATERAL unnest(pc.conkey) WITH ORDINALITY AS k (attnum, ord)
            JOIN pg_attribute a ON a.attrelid = pc.conrelid AND a.attnum = k.attnum
            WHERE pc.conrelid = to_regclass('public.' || kc.table_name)
              AND pc.conname = kc.conname
            GROUP BY pc.contype),
           false
         )
  FROM key_checks kc

  -- 9. ip_asset_practice_links foreign keys delete the link with the asset or practice.
  UNION ALL
  SELECT 9, fc.ord, 'foreign key: ip_asset_practice_links.' || fc.col || ' -> ' || fc.ref_table,
         'references ' || fc.ref_table || ', ON DELETE CASCADE',
         COALESCE(
           (SELECT 'references ' || pc.confrelid::regclass::text
                   || CASE pc.confdeltype WHEN 'c' THEN ', ON DELETE CASCADE'
                                          ELSE ', confdeltype=' || pc.confdeltype::text END
            FROM pg_constraint pc
            JOIN pg_attribute a ON a.attrelid = pc.conrelid AND a.attnum = pc.conkey[1]
            WHERE pc.conrelid = to_regclass('public.ip_asset_practice_links')
              AND pc.contype = 'f'
              AND array_length(pc.conkey, 1) = 1
              AND a.attname = fc.col
            LIMIT 1),
           'missing'
         ),
         COALESCE(
           (SELECT pc.confrelid = to_regclass('public.' || fc.ref_table) AND pc.confdeltype = 'c'
            FROM pg_constraint pc
            JOIN pg_attribute a ON a.attrelid = pc.conrelid AND a.attnum = pc.conkey[1]
            WHERE pc.conrelid = to_regclass('public.ip_asset_practice_links')
              AND pc.contype = 'f'
              AND array_length(pc.conkey, 1) = 1
              AND a.attname = fc.col
            LIMIT 1),
           false
         )
  FROM fk_checks fc
  UNION ALL
  SELECT 9, 3, 'index ip_asset_practice_links_practice_idx exists', 'true',
         (to_regclass('public.ip_asset_practice_links_practice_idx') IS NOT NULL)::text,
         to_regclass('public.ip_asset_practice_links_practice_idx') IS NOT NULL

  -- 10. Triggers.
  UNION ALL
  SELECT 10, et.ord, 'trigger: ' || et.table_name || '.' || et.tgname,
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

  -- 11. Functions not executable by anon or authenticated.
  UNION ALL
  SELECT 11, ef.ord, 'function not executable by anon/authenticated: ' || ef.proname,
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

  -- 12. Policies: no new ones. Pathways keep their published-only read policy;
  --     the IP tables have none at all.
  UNION ALL
  SELECT 12, pc.ord, 'policies on ' || pc.table_name, pc.expect,
         COALESCE(
           (SELECT string_agg(pp.policyname::text, ', ' ORDER BY pp.policyname)
            FROM pg_policies pp
            WHERE pp.schemaname = 'public'
              AND pp.tablename = pc.table_name),
           'none'
         ),
         COALESCE(
           (SELECT string_agg(pp.policyname::text, ', ' ORDER BY pp.policyname)
            FROM pg_policies pp
            WHERE pp.schemaname = 'public'
              AND pp.tablename = pc.table_name),
           'none'
         ) = pc.expect
  FROM policy_checks pc
)
SELECT check_name, expected, actual, passed
FROM checks
ORDER BY section, ord;
