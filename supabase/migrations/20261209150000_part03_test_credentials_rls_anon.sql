-- TEST-only password hashes (APP_ENV=test seed). Service role only — anon/authenticated: nothing.
-- Also: allow registration_source test_seed; revoke anon on all Part 03 tables; FORCE RLS on late tables.

ALTER TABLE public.users
  DROP CONSTRAINT IF EXISTS users_registration_source_check;

ALTER TABLE public.users
  ADD CONSTRAINT users_registration_source_check
  CHECK (
    registration_source IS NULL
    OR registration_source IN (
      'web_register',
      'web_login_upgrade',
      'admin',
      'import',
      'staging_seed',
      'test_seed'
    )
  );

CREATE TABLE IF NOT EXISTS public.test_passwords (
  user_id uuid PRIMARY KEY REFERENCES public.users (id) ON DELETE CASCADE,
  password_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT test_passwords_hash_nonempty CHECK (length(btrim(password_hash)) > 0)
);

COMMENT ON TABLE public.test_passwords IS
  'Password hashes for APP_ENV=test seed users only. Never grant to anon or authenticated. Production must not use test-login.';

ALTER TABLE public.test_passwords ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.test_passwords FORCE ROW LEVEL SECURITY;
-- No policies: deny by default for anon/authenticated. Service role bypasses RLS.

REVOKE ALL ON TABLE public.test_passwords FROM PUBLIC;
REVOKE ALL ON TABLE public.test_passwords FROM anon;
REVOKE ALL ON TABLE public.test_passwords FROM authenticated;

-- Ensure late tables have FORCE RLS and anon cannot read private data.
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
    'service_entity_mapping',
    'consent_events',
    'account_deletion_requests',
    'email_change_requests',
    'mfa_totp_secrets',
    'signup_attribution',
    'analytics_events',
    'test_passwords'
  ];
BEGIN
  FOREACH t IN ARRAY tables LOOP
    IF to_regclass('public.' || t) IS NULL THEN
      CONTINUE;
    END IF;
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', t);
  END LOOP;
END $$;
