-- Paste into Supabase Dashboard → SQL for the TEST project if migrations
-- were applied piecemeal. Safe to re-run. Then: npm run seed:test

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

ALTER TABLE public.test_passwords ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.test_passwords FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.test_passwords FROM PUBLIC;
REVOKE ALL ON TABLE public.test_passwords FROM anon;
REVOKE ALL ON TABLE public.test_passwords FROM authenticated;
GRANT ALL ON TABLE public.test_passwords TO service_role;

GRANT USAGE ON SCHEMA public TO service_role;
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO service_role;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
