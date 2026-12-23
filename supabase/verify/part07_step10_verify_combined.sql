-- Part 07 Step 10 verification, single result — READ-ONLY. Run in csl-test after applying
-- 20261223100000_part07_step10_learning_analytics.sql. One SELECT returning one table:
--   check_name | expected | actual | passed
-- Every row should show passed = true.
-- Not a migration: lives outside supabase/migrations on purpose.

WITH tbl AS (
  SELECT c.oid AS rel, c.relrowsecurity, c.relforcerowsecurity
  FROM (SELECT to_regclass('public.learning_analytics_events') AS oid) r
  LEFT JOIN pg_class c ON c.oid = r.oid
),
grant_checks (ord, check_name, role_name, privilege, expect) AS (
  VALUES
    (1, 'anon cannot SELECT', 'anon', 'SELECT', false),
    (2, 'anon cannot INSERT', 'anon', 'INSERT', false),
    (3, 'authenticated cannot SELECT', 'authenticated', 'SELECT', false),
    (4, 'authenticated cannot INSERT', 'authenticated', 'INSERT', false),
    (5, 'authenticated cannot DELETE', 'authenticated', 'DELETE', false),
    (6, 'service_role can SELECT', 'service_role', 'SELECT', true),
    (7, 'service_role can INSERT', 'service_role', 'INSERT', true),
    (8, 'service_role can DELETE', 'service_role', 'DELETE', true),
    (9, 'service_role cannot UPDATE (rows are never changed)', 'service_role', 'UPDATE', false)
),
expected_columns (ord, col, expect) AS (
  VALUES
    (1, 'event_name', 'text, NO'),
    (2, 'learning_item_id', 'uuid, NO'),
    (3, 'anon_id', 'text, NO'),
    (4, 'event_date', 'date, NO')
),
expected_functions (ord, proname) AS (
  VALUES
    (1, 'learning_analytics_monthly'),
    (2, 'learning_analytics_monthly_totals')
),
checks (section, ord, check_name, expected, actual, passed) AS (
  -- 1. Table exists, row security enabled and forced.
  SELECT 1, 1, 'table exists: learning_analytics_events'::text, 'true'::text,
         (rel IS NOT NULL)::text, rel IS NOT NULL
  FROM tbl
  UNION ALL
  SELECT 1, 2, 'RLS enabled: learning_analytics_events', 'true',
         COALESCE(relrowsecurity::text, 'table missing'), COALESCE(relrowsecurity, false)
  FROM tbl
  UNION ALL
  SELECT 1, 3, 'RLS forced: learning_analytics_events', 'true',
         COALESCE(relforcerowsecurity::text, 'table missing'), COALESCE(relforcerowsecurity, false)
  FROM tbl

  -- 2. Grants.
  UNION ALL
  SELECT 2, g.ord, 'grant: ' || g.check_name, g.expect::text,
         COALESCE(
           has_table_privilege(g.role_name::name, to_regclass('public.learning_analytics_events'), g.privilege)::text,
           'table missing'
         ),
         COALESCE(
           has_table_privilege(g.role_name::name, to_regclass('public.learning_analytics_events'), g.privilege) = g.expect,
           false
         )
  FROM grant_checks g

  -- 3. Columns: type and nullability.
  UNION ALL
  SELECT 3, ec.ord, 'column: learning_analytics_events.' || ec.col, ec.expect,
         COALESCE(format('%s, %s', c.data_type, c.is_nullable), 'missing'),
         COALESCE(format('%s, %s', c.data_type, c.is_nullable) = ec.expect, false)
  FROM expected_columns ec
  LEFT JOIN information_schema.columns c
    ON c.table_schema = 'public'
   AND c.table_name = 'learning_analytics_events'
   AND c.column_name = ec.col

  -- 4. Exactly these four columns: no user id, no timestamp, no free-text column.
  UNION ALL
  SELECT 4, 1, 'only these columns', 'anon_id, event_date, event_name, learning_item_id',
         COALESCE(
           (SELECT string_agg(c.column_name::text, ', ' ORDER BY c.column_name::text COLLATE "C")
            FROM information_schema.columns c
            WHERE c.table_schema = 'public' AND c.table_name = 'learning_analytics_events'),
           'missing'
         ),
         COALESCE(
           (SELECT string_agg(c.column_name::text, ', ' ORDER BY c.column_name::text COLLATE "C")
            FROM information_schema.columns c
            WHERE c.table_schema = 'public' AND c.table_name = 'learning_analytics_events')
           = 'anon_id, event_date, event_name, learning_item_id',
           false
         )
  UNION ALL
  SELECT 4, 2, 'event_date defaults to the UTC date', 'mentions UTC',
         COALESCE(
           (SELECT CASE WHEN position('UTC' IN c.column_default) > 0 THEN 'mentions UTC'
                        ELSE 'default: ' || COALESCE(c.column_default, 'none') END
            FROM information_schema.columns c
            WHERE c.table_schema = 'public' AND c.table_name = 'learning_analytics_events'
              AND c.column_name = 'event_date'),
           'missing'
         ),
         COALESCE(
           (SELECT position('UTC' IN c.column_default) > 0
            FROM information_schema.columns c
            WHERE c.table_schema = 'public' AND c.table_name = 'learning_analytics_events'
              AND c.column_name = 'event_date'),
           false
         )

  -- 5. Allowed event names, read back from the check, sorted.
  UNION ALL
  SELECT 5, 1, 'check values: learning_analytics_events_event_name_check',
         'learning_resume, module_complete, module_saved, module_start, related_practice_open',
         COALESCE(
           (SELECT array_to_string(
                     ARRAY(
                       SELECT DISTINCT m[1] COLLATE "C" AS v
                       FROM regexp_matches(pg_get_constraintdef(pc.oid), '''([a-z_]+)''', 'g') AS m
                       ORDER BY v
                     ),
                     ', ')
            FROM pg_constraint pc
            WHERE pc.conrelid = to_regclass('public.learning_analytics_events')
              AND pc.conname = 'learning_analytics_events_event_name_check'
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
                     ', ')
                   = 'learning_resume, module_complete, module_saved, module_start, related_practice_open'
            FROM pg_constraint pc
            WHERE pc.conrelid = to_regclass('public.learning_analytics_events')
              AND pc.conname = 'learning_analytics_events_event_name_check'
              AND pc.contype = 'c'),
           false
         )
  UNION ALL
  SELECT 5, 2, 'check present and validated: learning_analytics_events_anon_id_check',
         'validated, mentions a-f0-9',
         COALESCE(
           (SELECT CASE WHEN pc.convalidated THEN 'validated' ELSE 'NOT VALID' END
                   || CASE WHEN position('a-f0-9' IN pg_get_constraintdef(pc.oid)) > 0
                           THEN ', mentions a-f0-9' ELSE ', does not mention a-f0-9' END
            FROM pg_constraint pc
            WHERE pc.conrelid = to_regclass('public.learning_analytics_events')
              AND pc.conname = 'learning_analytics_events_anon_id_check'
              AND pc.contype = 'c'),
           'missing'
         ),
         COALESCE(
           (SELECT pc.convalidated AND position('a-f0-9' IN pg_get_constraintdef(pc.oid)) > 0
            FROM pg_constraint pc
            WHERE pc.conrelid = to_regclass('public.learning_analytics_events')
              AND pc.conname = 'learning_analytics_events_anon_id_check'
              AND pc.contype = 'c'),
           false
         )

  -- 6. Primary key: one row per event, module, learner and day.
  UNION ALL
  SELECT 6, 1, 'key: learning_analytics_events_pkey', 'p: event_name, learning_item_id, anon_id, event_date',
         COALESCE(
           (SELECT pc.contype::text || ': ' || string_agg(a.attname::text, ', ' ORDER BY k.ord)
            FROM pg_constraint pc
            CROSS JOIN LATERAL unnest(pc.conkey) WITH ORDINALITY AS k (attnum, ord)
            JOIN pg_attribute a ON a.attrelid = pc.conrelid AND a.attnum = k.attnum
            WHERE pc.conrelid = to_regclass('public.learning_analytics_events')
              AND pc.conname = 'learning_analytics_events_pkey'
            GROUP BY pc.contype),
           'missing'
         ),
         COALESCE(
           (SELECT pc.contype::text || ': ' || string_agg(a.attname::text, ', ' ORDER BY k.ord)
                   = 'p: event_name, learning_item_id, anon_id, event_date'
            FROM pg_constraint pc
            CROSS JOIN LATERAL unnest(pc.conkey) WITH ORDINALITY AS k (attnum, ord)
            JOIN pg_attribute a ON a.attrelid = pc.conrelid AND a.attnum = k.attnum
            WHERE pc.conrelid = to_regclass('public.learning_analytics_events')
              AND pc.conname = 'learning_analytics_events_pkey'
            GROUP BY pc.contype),
           false
         )

  -- 7. Foreign key: events go when the module row is deleted.
  UNION ALL
  SELECT 7, 1, 'foreign key: learning_item_id -> learning_items', 'references learning_items, ON DELETE CASCADE',
         COALESCE(
           (SELECT 'references ' || pc.confrelid::regclass::text
                   || CASE pc.confdeltype WHEN 'c' THEN ', ON DELETE CASCADE'
                                          ELSE ', confdeltype=' || pc.confdeltype::text END
            FROM pg_constraint pc
            WHERE pc.conrelid = to_regclass('public.learning_analytics_events')
              AND pc.contype = 'f'
            LIMIT 1),
           'missing'
         ),
         COALESCE(
           (SELECT pc.confrelid = to_regclass('public.learning_items') AND pc.confdeltype = 'c'
            FROM pg_constraint pc
            WHERE pc.conrelid = to_regclass('public.learning_analytics_events')
              AND pc.contype = 'f'
            LIMIT 1),
           false
         )

  -- 8. Indexes.
  UNION ALL
  SELECT 8, 1, 'index learning_analytics_events_date_idx exists', 'true',
         (to_regclass('public.learning_analytics_events_date_idx') IS NOT NULL)::text,
         to_regclass('public.learning_analytics_events_date_idx') IS NOT NULL
  UNION ALL
  SELECT 8, 2, 'index learning_analytics_events_item_date_idx exists', 'true',
         (to_regclass('public.learning_analytics_events_item_date_idx') IS NOT NULL)::text,
         to_regclass('public.learning_analytics_events_item_date_idx') IS NOT NULL

  -- 9. Report functions: present, SECURITY DEFINER, service_role only.
  UNION ALL
  SELECT 9, ef.ord, 'function: ' || ef.proname,
         'definer, anon=false, authenticated=false, service_role=true',
         CASE
           WHEN p.oid IS NULL THEN 'missing'
           ELSE format(
             '%s, anon=%s, authenticated=%s, service_role=%s',
             CASE WHEN p.prosecdef THEN 'definer' ELSE 'invoker' END,
             has_function_privilege('anon', p.oid, 'EXECUTE')::text,
             has_function_privilege('authenticated', p.oid, 'EXECUTE')::text,
             has_function_privilege('service_role', p.oid, 'EXECUTE')::text
           )
         END,
         COALESCE(
           p.prosecdef
           AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
           AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
           AND has_function_privilege('service_role', p.oid, 'EXECUTE'),
           false
         )
  FROM expected_functions ef
  LEFT JOIN pg_proc p
    ON p.proname = ef.proname
   AND p.pronamespace = 'public'::regnamespace

  -- 10. The totals function runs and returns exactly one row (read-only).
  UNION ALL
  SELECT 10, 1, 'learning_analytics_monthly_totals(current month) returns one row', '1',
         (SELECT COUNT(*) FROM public.learning_analytics_monthly_totals(current_date))::text,
         (SELECT COUNT(*) FROM public.learning_analytics_monthly_totals(current_date)) = 1

  -- 11. No policies: members and visitors never read this table.
  UNION ALL
  SELECT 11, 1, 'policies on learning_analytics_events', 'none',
         COALESCE(
           (SELECT string_agg(pp.policyname::text, ', ' ORDER BY pp.policyname)
            FROM pg_policies pp
            WHERE pp.schemaname = 'public' AND pp.tablename = 'learning_analytics_events'),
           'none'
         ),
         COALESCE(
           (SELECT string_agg(pp.policyname::text, ', ' ORDER BY pp.policyname)
            FROM pg_policies pp
            WHERE pp.schemaname = 'public' AND pp.tablename = 'learning_analytics_events'),
           'none'
         ) = 'none'
)
SELECT check_name, expected, actual, passed
FROM checks
ORDER BY section, ord;
