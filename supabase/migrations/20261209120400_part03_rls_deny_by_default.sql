-- Enable RLS + FORCE on every Part 03 table. Deny by default (no policy => no access).
-- Then grant least-privilege policies. auth.uid() must equal users.id.

DO $$
DECLARE
  t text;
  tables text[] := ARRAY[
    'users',
    'verified_contacts',
    'sessions',
    'otp_challenges',
    'member_profiles',
    'preferences',
    'consent_records',
    'roles_permissions',
    'content_progress',
    'assessment_records',
    'expert_appointments',
    'restricted_expert_records',
    'products',
    'product_entitlements',
    'course_enrollments',
    'program_enrollments',
    'subscriptions',
    'orders_payments',
    'notification_preferences',
    'privacy_requests',
    'audit_logs',
    'legal_entities',
    'service_entity_mapping'
  ];
BEGIN
  FOREACH t IN ARRAY tables LOOP
    -- Skip if an earlier migration was not applied yet (common when running files by hand).
    IF to_regclass('public.' || t) IS NULL THEN
      RAISE NOTICE 'Skipping RLS for missing table public.%', t;
      CONTINUE;
    END IF;
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM authenticated', t);
  END LOOP;
END $$;

-- Grants (policies still required because RLS is forced)
GRANT SELECT, UPDATE ON TABLE public.users TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.verified_contacts TO authenticated;
GRANT SELECT, DELETE ON TABLE public.sessions TO authenticated;
-- otp_challenges: no grants to authenticated (server/service_role only)
GRANT SELECT, INSERT, UPDATE ON TABLE public.member_profiles TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.preferences TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.consent_records TO authenticated;
GRANT SELECT ON TABLE public.roles_permissions TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.content_progress TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.assessment_records TO authenticated;
GRANT SELECT ON TABLE public.expert_appointments TO authenticated;
-- restricted_expert_records: select for member or expert party only (via policy); insert/update via service or expert
GRANT SELECT, INSERT, UPDATE ON TABLE public.restricted_expert_records TO authenticated;
GRANT SELECT ON TABLE public.products TO authenticated;
GRANT SELECT ON TABLE public.product_entitlements TO authenticated;
GRANT SELECT ON TABLE public.course_enrollments TO authenticated;
GRANT SELECT ON TABLE public.program_enrollments TO authenticated;
GRANT SELECT ON TABLE public.subscriptions TO authenticated;
GRANT SELECT ON TABLE public.orders_payments TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.notification_preferences TO authenticated;
GRANT SELECT, INSERT ON TABLE public.privacy_requests TO authenticated;
-- audit_logs: no authenticated write; optional read of own subject rows
GRANT SELECT ON TABLE public.audit_logs TO authenticated;
GRANT SELECT ON TABLE public.legal_entities TO authenticated;
GRANT SELECT ON TABLE public.service_entity_mapping TO authenticated;

-- ---- users ----
CREATE POLICY users_select_own ON public.users
  FOR SELECT TO authenticated
  USING (id = public.current_user_id());

CREATE POLICY users_update_own ON public.users
  FOR UPDATE TO authenticated
  USING (id = public.current_user_id())
  WITH CHECK (id = public.current_user_id());

-- ---- verified_contacts ----
CREATE POLICY verified_contacts_select_own ON public.verified_contacts
  FOR SELECT TO authenticated
  USING (user_id = public.current_user_id());

CREATE POLICY verified_contacts_insert_own ON public.verified_contacts
  FOR INSERT TO authenticated
  WITH CHECK (user_id = public.current_user_id());

CREATE POLICY verified_contacts_update_own ON public.verified_contacts
  FOR UPDATE TO authenticated
  USING (user_id = public.current_user_id())
  WITH CHECK (user_id = public.current_user_id());

CREATE POLICY verified_contacts_delete_own ON public.verified_contacts
  FOR DELETE TO authenticated
  USING (user_id = public.current_user_id());

-- ---- sessions (member may list/revoke own) ----
CREATE POLICY sessions_select_own ON public.sessions
  FOR SELECT TO authenticated
  USING (user_id = public.current_user_id());

CREATE POLICY sessions_delete_own ON public.sessions
  FOR DELETE TO authenticated
  USING (user_id = public.current_user_id());

-- ---- otp_challenges: deny authenticated (no policies) ----

-- ---- member_profiles ----
CREATE POLICY member_profiles_select_own ON public.member_profiles
  FOR SELECT TO authenticated
  USING (user_id = public.current_user_id());

CREATE POLICY member_profiles_insert_own ON public.member_profiles
  FOR INSERT TO authenticated
  WITH CHECK (user_id = public.current_user_id());

CREATE POLICY member_profiles_update_own ON public.member_profiles
  FOR UPDATE TO authenticated
  USING (user_id = public.current_user_id())
  WITH CHECK (user_id = public.current_user_id());

-- ---- preferences ----
CREATE POLICY preferences_all_own ON public.preferences
  FOR ALL TO authenticated
  USING (user_id = public.current_user_id())
  WITH CHECK (user_id = public.current_user_id());

-- ---- consent_records ----
CREATE POLICY consent_records_select_own ON public.consent_records
  FOR SELECT TO authenticated
  USING (user_id = public.current_user_id());

CREATE POLICY consent_records_insert_own ON public.consent_records
  FOR INSERT TO authenticated
  WITH CHECK (user_id = public.current_user_id());

CREATE POLICY consent_records_update_own ON public.consent_records
  FOR UPDATE TO authenticated
  USING (user_id = public.current_user_id())
  WITH CHECK (user_id = public.current_user_id());

-- ---- roles_permissions (read own grants only) ----
CREATE POLICY roles_permissions_select_own ON public.roles_permissions
  FOR SELECT TO authenticated
  USING (user_id = public.current_user_id());

-- ---- content_progress ----
CREATE POLICY content_progress_all_own ON public.content_progress
  FOR ALL TO authenticated
  USING (user_id = public.current_user_id())
  WITH CHECK (user_id = public.current_user_id());

-- ---- assessment_records (own only; separate from expert tables) ----
CREATE POLICY assessment_records_select_own ON public.assessment_records
  FOR SELECT TO authenticated
  USING (user_id = public.current_user_id());

CREATE POLICY assessment_records_insert_own ON public.assessment_records
  FOR INSERT TO authenticated
  WITH CHECK (user_id = public.current_user_id());

CREATE POLICY assessment_records_update_own ON public.assessment_records
  FOR UPDATE TO authenticated
  USING (user_id = public.current_user_id())
  WITH CHECK (user_id = public.current_user_id());

-- ---- expert_appointments (member or assigned expert) ----
CREATE POLICY expert_appointments_select_party ON public.expert_appointments
  FOR SELECT TO authenticated
  USING (
    member_user_id = public.current_user_id()
    OR expert_user_id = public.current_user_id()
  );

-- ---- restricted_expert_records (member may read own; expert party may read/write own authored) ----
CREATE POLICY restricted_expert_records_select_party ON public.restricted_expert_records
  FOR SELECT TO authenticated
  USING (
    member_user_id = public.current_user_id()
    OR expert_user_id = public.current_user_id()
  );

CREATE POLICY restricted_expert_records_insert_expert ON public.restricted_expert_records
  FOR INSERT TO authenticated
  WITH CHECK (expert_user_id = public.current_user_id());

CREATE POLICY restricted_expert_records_update_expert ON public.restricted_expert_records
  FOR UPDATE TO authenticated
  USING (expert_user_id = public.current_user_id())
  WITH CHECK (expert_user_id = public.current_user_id());

-- ---- products (published catalogue readable) ----
CREATE POLICY products_select_published ON public.products
  FOR SELECT TO authenticated
  USING (is_published = true);

-- ---- product_entitlements / enrollments / subscriptions / orders: own rows ----
CREATE POLICY product_entitlements_select_own ON public.product_entitlements
  FOR SELECT TO authenticated
  USING (user_id = public.current_user_id());

CREATE POLICY course_enrollments_select_own ON public.course_enrollments
  FOR SELECT TO authenticated
  USING (user_id = public.current_user_id());

CREATE POLICY program_enrollments_select_own ON public.program_enrollments
  FOR SELECT TO authenticated
  USING (user_id = public.current_user_id());

CREATE POLICY subscriptions_select_own ON public.subscriptions
  FOR SELECT TO authenticated
  USING (user_id = public.current_user_id());

CREATE POLICY orders_payments_select_own ON public.orders_payments
  FOR SELECT TO authenticated
  USING (user_id = public.current_user_id());

-- ---- notification_preferences ----
CREATE POLICY notification_preferences_select_own ON public.notification_preferences
  FOR SELECT TO authenticated
  USING (user_id = public.current_user_id());

CREATE POLICY notification_preferences_insert_own ON public.notification_preferences
  FOR INSERT TO authenticated
  WITH CHECK (user_id = public.current_user_id());

CREATE POLICY notification_preferences_update_own ON public.notification_preferences
  FOR UPDATE TO authenticated
  USING (user_id = public.current_user_id())
  WITH CHECK (user_id = public.current_user_id());

-- ---- privacy_requests ----
CREATE POLICY privacy_requests_select_own ON public.privacy_requests
  FOR SELECT TO authenticated
  USING (user_id = public.current_user_id());

CREATE POLICY privacy_requests_insert_own ON public.privacy_requests
  FOR INSERT TO authenticated
  WITH CHECK (user_id = public.current_user_id());

-- ---- audit_logs: subject may read rows about themselves (no OTP/token fields by CHECK) ----
CREATE POLICY audit_logs_select_own_subject ON public.audit_logs
  FOR SELECT TO authenticated
  USING (subject_user_id = public.current_user_id());

-- ---- legal_entities / service_entity_mapping: authenticated read ----
CREATE POLICY legal_entities_select_authenticated ON public.legal_entities
  FOR SELECT TO authenticated
  USING (is_active = true);

CREATE POLICY service_entity_mapping_select_authenticated ON public.service_entity_mapping
  FOR SELECT TO authenticated
  USING (true);
