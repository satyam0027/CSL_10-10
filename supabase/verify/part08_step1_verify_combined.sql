-- Part 08 Step 1 verification, single result — READ-ONLY. Run in csl-test after applying
-- the five 20261224100*_part08_*.sql migrations. One SELECT returning one table:
--   check_name | expected | actual | passed
-- Every row should show passed = true.
-- Not a migration: lives outside supabase/migrations on purpose. Changes nothing.

WITH new_tables (ord, tname) AS (
  VALUES
    (1, 'experts'),
    (2, 'expert_credentials'),
    (3, 'expert_services'),
    (4, 'expert_availability_rules'),
    (5, 'expert_calendar_blocks'),
    (6, 'appointment_settings'),
    (7, 'record_retention_settings'),
    (8, 'appointment_consents'),
    (9, 'appointment_intake'),
    (10, 'appointment_checkin_shares'),
    (11, 'appointment_shared_resources'),
    (12, 'appointment_followups'),
    (13, 'appointment_feedback'),
    (14, 'appointment_free_grants'),
    (15, 'appointment_reminders_sent'),
    (16, 'appointment_refunds'),
    -- extended Part 3 tables
    (17, 'expert_appointments'),
    (18, 'restricted_expert_records')
),
tbl AS (
  SELECT n.ord, n.tname, c.oid AS rel, c.relrowsecurity, c.relforcerowsecurity
  FROM new_tables n
  LEFT JOIN pg_class c ON c.oid = to_regclass('public.' || n.tname)
),
expected_unique_indexes (ord, iname) AS (
  VALUES
    (1, 'expert_appointments_member_request_key_uidx'),
    (2, 'expert_appointments_one_active_free_uidx'),
    (3, 'expert_appointments_one_hold_uidx'),
    (4, 'expert_appointments_free_quota_seq_uidx'),
    (5, 'expert_appointments_free_day_no_uidx'),
    (6, 'orders_payments_open_or_paid_appointment_uidx'),
    (7, 'appointment_refunds_one_per_order_uidx'),
    (8, 'appointment_checkin_shares_one_active_uidx')
),
restricted_columns (ord, tname, col) AS (
  VALUES
    (1, 'restricted_expert_records', 'body'),
    (2, 'appointment_intake', 'purpose_text'),
    (3, 'appointment_intake', 'experience_level'),
    (4, 'appointment_intake', 'safety_flags'),
    (5, 'appointment_intake', 'medical_intake'),
    (6, 'appointment_checkin_shares', 'areas'),
    (7, 'appointment_checkin_shares', 'first_area'),
    (8, 'appointment_checkin_shares', 'completed_on')
),
roles_to_check (rord, rname) AS (
  VALUES (1, 'service_role'), (2, 'authenticated'), (3, 'anon')
),
expected_functions (ord, sig) AS (
  VALUES
    (1, 'public.appointment_is_active(text, timestamptz)'),
    (2, 'public.appointment_expire_holds(uuid, uuid)'),
    (3, 'public.appointment_slot_fits_availability(uuid, timestamptz, timestamptz, text, integer, integer)'),
    (4, 'public.appointment_expert_busy(uuid, timestamptz, timestamptz)'),
    (5, 'public.appointment_book_internal(text, uuid, uuid, timestamptz, text, text, text, boolean)'),
    (6, 'public.appointment_book_free(uuid, uuid, timestamptz, text, text, text, boolean)'),
    (7, 'public.appointment_hold_paid(uuid, uuid, timestamptz, text, text, text, boolean)'),
    (8, 'public.appointment_open_refund(uuid, uuid, text)'),
    (9, 'public.appointment_confirm_payment(uuid, uuid)'),
    (10, 'public.appointment_audit_read(uuid, uuid, text, uuid)'),
    (11, 'public.appointment_expert_may_read(uuid, uuid)'),
    (12, 'public.expert_read_notes(uuid, uuid)'),
    (13, 'public.expert_read_intake(uuid, uuid)'),
    (14, 'public.expert_read_checkin_share(uuid, uuid)'),
    (15, 'public.member_read_intake(uuid, uuid)'),
    (16, 'public.member_read_checkin_share(uuid, uuid)'),
    (17, 'public.appointment_close_account(uuid)'),
    (18, 'public.appointment_medical_allowed(uuid, text, boolean)')
),
fn AS (
  SELECT f.ord, f.sig, to_regprocedure(f.sig) AS proc FROM expected_functions f
),
expected_columns (ord, tname, col) AS (
  VALUES
    (1, 'expert_appointments', 'service_id'),
    (2, 'expert_appointments', 'occupied'),
    (3, 'expert_appointments', 'member_timezone'),
    (4, 'expert_appointments', 'expert_timezone'),
    (5, 'expert_appointments', 'hold_expires_at'),
    (6, 'expert_appointments', 'request_key'),
    (7, 'expert_appointments', 'member_summary'),
    (8, 'expert_appointments', 'member_summary_shared_at'),
    (9, 'expert_appointments', 'timezone'),
    (10, 'expert_appointments', 'scheduled_start'),
    (11, 'orders_payments', 'appointment_id'),
    (12, 'orders_payments', 'legal_entity_id')
),
checks (section, ord, check_name, expected, actual, passed) AS (
  -- 1. Tables exist, row security enabled and forced.
  SELECT 1, t.ord * 3 - 2, ('table exists: ' || t.tname)::text, 'true'::text,
         (t.rel IS NOT NULL)::text, t.rel IS NOT NULL
  FROM tbl t
  UNION ALL
  SELECT 1, t.ord * 3 - 1, 'RLS enabled: ' || t.tname, 'true',
         COALESCE(t.relrowsecurity::text, 'table missing'), COALESCE(t.relrowsecurity, false)
  FROM tbl t
  UNION ALL
  SELECT 1, t.ord * 3, 'RLS forced: ' || t.tname, 'true',
         COALESCE(t.relforcerowsecurity::text, 'table missing'), COALESCE(t.relforcerowsecurity, false)
  FROM tbl t

  -- 2. btree_gist installed in schema extensions.
  UNION ALL
  SELECT 2, 1, 'btree_gist installed in schema extensions', 'extensions',
         COALESCE((SELECT n.nspname FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace
                   WHERE e.extname = 'btree_gist'), 'not installed'),
         EXISTS (SELECT 1 FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace
                 WHERE e.extname = 'btree_gist' AND n.nspname = 'extensions')

  -- 3. Booking constraints.
  UNION ALL
  SELECT 3, 1, 'exclusion constraint expert_appointments_no_overlap (held/confirmed only)', 'true',
         COALESCE((SELECT (pg_get_constraintdef(oid) ILIKE '%EXCLUDE USING gist%'
                          AND pg_get_constraintdef(oid) ILIKE '%held%'
                          AND pg_get_constraintdef(oid) ILIKE '%confirmed%')::text
                   FROM pg_constraint WHERE conname = 'expert_appointments_no_overlap' AND contype = 'x'), 'missing'),
         COALESCE((SELECT pg_get_constraintdef(oid) ILIKE '%EXCLUDE USING gist%'
                          AND pg_get_constraintdef(oid) ILIKE '%held%'
                          AND pg_get_constraintdef(oid) ILIKE '%confirmed%'
                   FROM pg_constraint WHERE conname = 'expert_appointments_no_overlap' AND contype = 'x'), false)
  UNION ALL
  SELECT 3, 2, 'status check keeps Part 3 values and adds Part 8 values', 'true',
         COALESCE((SELECT (d ILIKE '%requested%' AND d ILIKE '%scheduled%' AND d ILIKE '%completed%'
                           AND d ILIKE '%cancelled%' AND d ILIKE '%no_show%' AND d ILIKE '%held%'
                           AND d ILIKE '%confirmed%' AND d ILIKE '%expired%' AND d ILIKE '%late_payment%'
                           AND d ILIKE '%rescheduled%')::text
                   FROM (SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint
                         WHERE conname = 'expert_appointments_status_check') s), 'missing'),
         COALESCE((SELECT d ILIKE '%requested%' AND d ILIKE '%scheduled%' AND d ILIKE '%completed%'
                           AND d ILIKE '%cancelled%' AND d ILIKE '%no_show%' AND d ILIKE '%held%'
                           AND d ILIKE '%confirmed%' AND d ILIKE '%expired%' AND d ILIKE '%late_payment%'
                           AND d ILIKE '%rescheduled%'
                   FROM (SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint
                         WHERE conname = 'expert_appointments_status_check') s), false)
  UNION ALL
  SELECT 3, 3, 'retention auto-delete locked off by CHECK', 'true',
         (EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'record_retention_settings_auto_delete_locked_off'
                  AND pg_get_constraintdef(oid) ILIKE '%auto_delete_enabled = false%'))::text,
         EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'record_retention_settings_auto_delete_locked_off'
                 AND pg_get_constraintdef(oid) ILIKE '%auto_delete_enabled = false%')
  UNION ALL
  SELECT 3, 4, 'medical switch needs legal sign-off (CHECK)', 'true',
         (EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'appointment_settings_medical_needs_signoff'))::text,
         EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'appointment_settings_medical_needs_signoff')
  UNION ALL
  SELECT 3, 5, 'meeting link limited to Google Meet / Zoom (CHECK)', 'true',
         (EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'expert_appointments_meeting_url_allowed'))::text,
         EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'expert_appointments_meeting_url_allowed')

  -- 4. Unique indexes (race backstops).
  UNION ALL
  SELECT 4, u.ord, 'unique index: ' || u.iname, 'unique',
         COALESCE((SELECT CASE WHEN i.indisunique THEN 'unique' ELSE 'not unique' END
                   FROM pg_index i WHERE i.indexrelid = to_regclass('public.' || u.iname)), 'missing'),
         COALESCE((SELECT i.indisunique FROM pg_index i WHERE i.indexrelid = to_regclass('public.' || u.iname)), false)
  FROM expected_unique_indexes u

  -- 5. Restricted content columns: no direct SELECT for any API role.
  UNION ALL
  SELECT 5, rc.ord * 10 + r.rord, 'no SELECT on ' || rc.tname || '.' || rc.col || ' for ' || r.rname, 'false',
         COALESCE(has_column_privilege(r.rname::name, to_regclass('public.' || rc.tname), rc.col, 'SELECT')::text, 'missing'),
         COALESCE(has_column_privilege(r.rname::name, to_regclass('public.' || rc.tname), rc.col, 'SELECT') = false, false)
  FROM restricted_columns rc CROSS JOIN roles_to_check r
  UNION ALL
  SELECT 5, 900 + x.n, 'service_role can still SELECT ' || x.tname || '.id (metadata only)', 'true',
         COALESCE(has_column_privilege('service_role', to_regclass('public.' || x.tname), 'id', 'SELECT')::text, 'missing'),
         COALESCE(has_column_privilege('service_role', to_regclass('public.' || x.tname), 'id', 'SELECT'), false)
  FROM (VALUES (1, 'restricted_expert_records'), (2, 'appointment_intake'), (3, 'appointment_checkin_shares')) AS x(n, tname)

  -- 6. Feedback has no free-text column.
  UNION ALL
  SELECT 6, 1, 'appointment_feedback: text/varchar/json columns', '0',
         (SELECT count(*)::text FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'appointment_feedback'
            AND data_type IN ('text', 'character varying', 'character', 'json', 'jsonb')),
         (SELECT count(*) = 0 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'appointment_feedback'
            AND data_type IN ('text', 'character varying', 'character', 'json', 'jsonb'))
  UNION ALL
  SELECT 6, 2, 'appointment_feedback columns', 'appointment_id,created_at,id,member_user_id,rating,reason_codes',
         (SELECT string_agg(column_name::text, ',' ORDER BY column_name) FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'appointment_feedback'),
         (SELECT string_agg(column_name::text, ',' ORDER BY column_name) FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'appointment_feedback')
           = 'appointment_id,created_at,id,member_user_id,rating,reason_codes'

  -- 7. Settings rows: one appointment_settings row, medical off; 14 retention rows, nothing decided.
  UNION ALL
  SELECT 7, 1, 'appointment_settings rows', '1',
         (SELECT count(*)::text FROM public.appointment_settings),
         (SELECT count(*) = 1 FROM public.appointment_settings)
  UNION ALL
  SELECT 7, 2, 'medical_enabled is false', 'false',
         COALESCE((SELECT medical_enabled::text FROM public.appointment_settings WHERE id = 1), 'missing'),
         COALESCE((SELECT medical_enabled = false FROM public.appointment_settings WHERE id = 1), false)
  UNION ALL
  SELECT 7, 3, 'medical_enabled column default is false', 'false',
         COALESCE((SELECT column_default FROM information_schema.columns
                   WHERE table_schema = 'public' AND table_name = 'appointment_settings'
                     AND column_name = 'medical_enabled'), 'missing'),
         COALESCE((SELECT column_default = 'false' FROM information_schema.columns
                   WHERE table_schema = 'public' AND table_name = 'appointment_settings'
                     AND column_name = 'medical_enabled'), false)
  UNION ALL
  SELECT 7, 4, 'record_retention_settings rows', '14',
         (SELECT count(*)::text FROM public.record_retention_settings),
         (SELECT count(*) = 14 FROM public.record_retention_settings)
  UNION ALL
  SELECT 7, 5, 'retention rows with auto delete on or a period set', '0',
         (SELECT count(*)::text FROM public.record_retention_settings
          WHERE auto_delete_enabled OR retention_days IS NOT NULL),
         (SELECT count(*) = 0 FROM public.record_retention_settings
          WHERE auto_delete_enabled OR retention_days IS NOT NULL)

  -- 8. Nothing real seeded.
  UNION ALL
  SELECT 8, 1, 'experts that are not test rows', '0',
         (SELECT count(*)::text FROM public.experts WHERE NOT is_test),
         (SELECT count(*) = 0 FROM public.experts WHERE NOT is_test)
  UNION ALL
  SELECT 8, 2, 'expert_services with an approved fee', '0',
         (SELECT count(*)::text FROM public.expert_services WHERE fee_approved),
         (SELECT count(*) = 0 FROM public.expert_services WHERE fee_approved)

  -- 9. Functions exist; only service_role may execute.
  UNION ALL
  SELECT 9, f.ord * 4 - 3, 'function exists: ' || f.sig, 'true',
         (f.proc IS NOT NULL)::text, f.proc IS NOT NULL
  FROM fn f
  UNION ALL
  SELECT 9, f.ord * 4 - 2, 'service_role can execute: ' || f.sig, 'true',
         COALESCE(has_function_privilege('service_role', f.proc, 'EXECUTE')::text, 'missing'),
         COALESCE(has_function_privilege('service_role', f.proc, 'EXECUTE'), false)
  FROM fn f
  UNION ALL
  SELECT 9, f.ord * 4 - 1, 'authenticated cannot execute: ' || f.sig, 'false',
         COALESCE(has_function_privilege('authenticated', f.proc, 'EXECUTE')::text, 'missing'),
         COALESCE(has_function_privilege('authenticated', f.proc, 'EXECUTE') = false, false)
  FROM fn f
  UNION ALL
  SELECT 9, f.ord * 4, 'anon cannot execute: ' || f.sig, 'false',
         COALESCE(has_function_privilege('anon', f.proc, 'EXECUTE')::text, 'missing'),
         COALESCE(has_function_privilege('anon', f.proc, 'EXECUTE') = false, false)
  FROM fn f

  -- 10. Policies: member read on notes removed; restricted tables have no authenticated policy.
  UNION ALL
  SELECT 10, 1, 'policy restricted_expert_records_select_party removed', 'absent',
         CASE WHEN EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                           AND policyname = 'restricted_expert_records_select_party') THEN 'present' ELSE 'absent' END,
         NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                     AND policyname = 'restricted_expert_records_select_party')
  UNION ALL
  SELECT 10, 2, 'policy restricted_expert_records_select_expert (expert only)', 'present',
         CASE WHEN EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                           AND tablename = 'restricted_expert_records'
                           AND policyname = 'restricted_expert_records_select_expert'
                           AND qual ILIKE '%expert_user_id%' AND qual NOT ILIKE '%member_user_id%')
              THEN 'present' ELSE 'absent' END,
         EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                 AND tablename = 'restricted_expert_records'
                 AND policyname = 'restricted_expert_records_select_expert'
                 AND qual ILIKE '%expert_user_id%' AND qual NOT ILIKE '%member_user_id%')
  UNION ALL
  SELECT 10, 3, 'SELECT policies naming member_user_id on restricted_expert_records', '0',
         (SELECT count(*)::text FROM pg_policies WHERE schemaname = 'public'
          AND tablename = 'restricted_expert_records' AND cmd IN ('SELECT', 'ALL')
          AND COALESCE(qual, '') ILIKE '%member_user_id%'),
         (SELECT count(*) = 0 FROM pg_policies WHERE schemaname = 'public'
          AND tablename = 'restricted_expert_records' AND cmd IN ('SELECT', 'ALL')
          AND COALESCE(qual, '') ILIKE '%member_user_id%')
  UNION ALL
  SELECT 10, 4, 'policies on intake / check-in shares / reminders', '0',
         (SELECT count(*)::text FROM pg_policies WHERE schemaname = 'public'
          AND tablename IN ('appointment_intake', 'appointment_checkin_shares', 'appointment_reminders_sent')),
         (SELECT count(*) = 0 FROM pg_policies WHERE schemaname = 'public'
          AND tablename IN ('appointment_intake', 'appointment_checkin_shares', 'appointment_reminders_sent'))
  UNION ALL
  SELECT 10, 5, 'anon has no privilege on any Part 8 table', '0',
         (SELECT count(*)::text FROM tbl t
          WHERE t.rel IS NOT NULL
            AND (has_table_privilege('anon', t.rel, 'SELECT') OR has_table_privilege('anon', t.rel, 'INSERT')
                 OR has_table_privilege('anon', t.rel, 'UPDATE') OR has_table_privilege('anon', t.rel, 'DELETE'))),
         (SELECT count(*) = 0 FROM tbl t
          WHERE t.rel IS NOT NULL
            AND (has_table_privilege('anon', t.rel, 'SELECT') OR has_table_privilege('anon', t.rel, 'INSERT')
                 OR has_table_privilege('anon', t.rel, 'UPDATE') OR has_table_privilege('anon', t.rel, 'DELETE')))
  UNION ALL
  SELECT 10, 6, 'authenticated cannot write any new Part 8 table', '0',
         (SELECT count(*)::text FROM tbl t
          WHERE t.rel IS NOT NULL AND t.ord <= 16
            AND (has_table_privilege('authenticated', t.rel, 'INSERT')
                 OR has_table_privilege('authenticated', t.rel, 'UPDATE')
                 OR has_table_privilege('authenticated', t.rel, 'DELETE'))),
         (SELECT count(*) = 0 FROM tbl t
          WHERE t.rel IS NOT NULL AND t.ord <= 16
            AND (has_table_privilege('authenticated', t.rel, 'INSERT')
                 OR has_table_privilege('authenticated', t.rel, 'UPDATE')
                 OR has_table_privilege('authenticated', t.rel, 'DELETE')))
  UNION ALL
  SELECT 10, 7, 'service_role cannot DELETE settings, refunds, feedback', '0',
         (SELECT count(*)::text FROM (VALUES ('appointment_settings'), ('record_retention_settings'),
                                             ('appointment_refunds'), ('appointment_feedback')) AS x(tname)
          WHERE has_table_privilege('service_role', to_regclass('public.' || x.tname), 'DELETE')),
         (SELECT count(*) = 0 FROM (VALUES ('appointment_settings'), ('record_retention_settings'),
                                           ('appointment_refunds'), ('appointment_feedback')) AS x(tname)
          WHERE has_table_privilege('service_role', to_regclass('public.' || x.tname), 'DELETE'))

  -- 11. Triggers.
  UNION ALL
  SELECT 11, x.n, 'trigger: ' || x.tg, 'present',
         CASE WHEN EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = x.tg AND NOT tgisinternal) THEN 'present' ELSE 'missing' END,
         EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = x.tg AND NOT tgisinternal)
  FROM (VALUES
    (1, 'expert_appointments_guard'),
    (2, 'restricted_expert_records_guard'),
    (3, 'notifications_refuse_closed_account'),
    (4, 'appointment_checkin_shares_guard'),
    (5, 'appointment_feedback_guard'),
    (6, 'experts_guard'),
    (7, 'expert_services_guard'),
    (8, 'appointment_settings_no_delete'),
    (9, 'record_retention_settings_no_delete')
  ) AS x(n, tg)

  -- 12. Columns added to existing tables (Part 3 columns kept).
  UNION ALL
  SELECT 12, c.ord, 'column: ' || c.tname || '.' || c.col, 'present',
         CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns
                           WHERE table_schema = 'public' AND table_name = c.tname AND column_name = c.col)
              THEN 'present' ELSE 'missing' END,
         EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = c.tname AND column_name = c.col)
  FROM expected_columns c

  -- 13. Review fixes: slot grid, write grants, consent delete, closed-account skip, lock order.
  UNION ALL
  SELECT 13, 1, 'slot grid function signature (uuid, timestamptz, timestamptz, text, integer, integer)', 'true',
         (to_regprocedure('public.appointment_slot_fits_availability(uuid, timestamptz, timestamptz, text, integer, integer)') IS NOT NULL)::text,
         to_regprocedure('public.appointment_slot_fits_availability(uuid, timestamptz, timestamptz, text, integer, integer)') IS NOT NULL
  UNION ALL
  SELECT 13, 2, 'old 4-argument slot function absent', 'absent',
         CASE WHEN to_regprocedure('public.appointment_slot_fits_availability(uuid, timestamptz, timestamptz, text)') IS NULL
              THEN 'absent' ELSE 'present' END,
         to_regprocedure('public.appointment_slot_fits_availability(uuid, timestamptz, timestamptz, text)') IS NULL
  UNION ALL
  SELECT 13, 3, 'slot function checks zero seconds and the grid multiple', 'true',
         COALESCE((SELECT (prosrc ILIKE '%extract(second%' AND prosrc ILIKE '%mod(%' AND prosrc ILIKE '%start_local%')::text
                   FROM pg_proc WHERE oid = to_regprocedure('public.appointment_slot_fits_availability(uuid, timestamptz, timestamptz, text, integer, integer)')), 'missing'),
         COALESCE((SELECT prosrc ILIKE '%extract(second%' AND prosrc ILIKE '%mod(%' AND prosrc ILIKE '%start_local%'
                   FROM pg_proc WHERE oid = to_regprocedure('public.appointment_slot_fits_availability(uuid, timestamptz, timestamptz, text, integer, integer)')), false)
  UNION ALL
  SELECT 13, 3 + x.n, 'authenticated cannot ' || x.priv || ' ' || x.tname, 'false',
         COALESCE(has_table_privilege('authenticated', to_regclass('public.' || x.tname), x.priv)::text, 'missing'),
         COALESCE(has_table_privilege('authenticated', to_regclass('public.' || x.tname), x.priv) = false, false)
  FROM (VALUES
    (1, 'expert_appointments', 'INSERT'),
    (2, 'expert_appointments', 'UPDATE'),
    (3, 'expert_appointments', 'DELETE'),
    (4, 'restricted_expert_records', 'INSERT'),
    (5, 'restricted_expert_records', 'UPDATE'),
    (6, 'restricted_expert_records', 'DELETE')
  ) AS x(n, tname, priv)
  UNION ALL
  SELECT 13, 10, 'service_role cannot DELETE appointment_consents', 'false',
         COALESCE(has_table_privilege('service_role', to_regclass('public.appointment_consents'), 'DELETE')::text, 'missing'),
         COALESCE(has_table_privilege('service_role', to_regclass('public.appointment_consents'), 'DELETE') = false, false)
  UNION ALL
  SELECT 13, 11, 'service_role can still INSERT and UPDATE restricted_expert_records (API path)', 'true',
         COALESCE((has_table_privilege('service_role', to_regclass('public.restricted_expert_records'), 'INSERT')
                   AND has_table_privilege('service_role', to_regclass('public.restricted_expert_records'), 'UPDATE'))::text, 'missing'),
         COALESCE(has_table_privilege('service_role', to_regclass('public.restricted_expert_records'), 'INSERT')
                  AND has_table_privilege('service_role', to_regclass('public.restricted_expert_records'), 'UPDATE'), false)
  UNION ALL
  SELECT 13, 12, 'closed-account notification trigger skips silently (RETURN NULL, no RAISE)', 'true',
         COALESCE((SELECT (prosrc ILIKE '%RETURN NULL%' AND prosrc NOT ILIKE '%RAISE%')::text
                   FROM pg_proc WHERE oid = to_regprocedure('public.notifications_refuse_closed_account()')), 'missing'),
         COALESCE((SELECT prosrc ILIKE '%RETURN NULL%' AND prosrc NOT ILIKE '%RAISE%'
                   FROM pg_proc WHERE oid = to_regprocedure('public.notifications_refuse_closed_account()')), false)
  UNION ALL
  SELECT 13, 12 + x.n, 'lock order member < expert < row lock: ' || x.fname, 'true',
         COALESCE((SELECT (position('csl-appt-member:' IN prosrc) > 0
                           AND position('csl-appt-member:' IN prosrc) < position('csl-appt-expert:' IN prosrc)
                           AND position('csl-appt-expert:' IN prosrc) < position('FOR UPDATE' IN prosrc))::text
                   FROM pg_proc WHERE oid = to_regprocedure(x.sig)), 'missing'),
         COALESCE((SELECT position('csl-appt-member:' IN prosrc) > 0
                          AND position('csl-appt-member:' IN prosrc) < position('csl-appt-expert:' IN prosrc)
                          AND position('csl-appt-expert:' IN prosrc) < position('FOR UPDATE' IN prosrc)
                   FROM pg_proc WHERE oid = to_regprocedure(x.sig)), false)
  FROM (VALUES
    (1, 'appointment_confirm_payment', 'public.appointment_confirm_payment(uuid, uuid)'),
    (2, 'appointment_close_account', 'public.appointment_close_account(uuid)')
  ) AS x(n, fname, sig)
  UNION ALL
  SELECT 13, 15, 'expiry job never waits for a row (SKIP LOCKED)', 'true',
         COALESCE((SELECT (prosrc ILIKE '%SKIP LOCKED%')::text
                   FROM pg_proc WHERE oid = to_regprocedure('public.appointment_expire_holds(uuid, uuid)')), 'missing'),
         COALESCE((SELECT prosrc ILIKE '%SKIP LOCKED%'
                   FROM pg_proc WHERE oid = to_regprocedure('public.appointment_expire_holds(uuid, uuid)')), false)
)
SELECT check_name, expected, actual, passed
FROM checks
ORDER BY section, ord;
