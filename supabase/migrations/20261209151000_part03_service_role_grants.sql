-- After REVOKE FROM PUBLIC/anon, ensure service_role retains full table access.
-- Seed and /api use the service role key; anon must stay without private grants.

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
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', t);
  END LOOP;
END $$;
