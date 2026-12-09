-- Account page fields: automatic account metadata + optional profile demographics.
-- Additive only. No public profile table.

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS last_login_at timestamptz,
  ADD COLUMN IF NOT EXISTS registration_source text;

COMMENT ON COLUMN public.users.last_login_at IS
  'Updated automatically on successful login/register verify. Not editable by the member.';
COMMENT ON COLUMN public.users.registration_source IS
  'How the account was created (e.g. web_register). Set automatically at creation; not editable by the member.';

ALTER TABLE public.users
  DROP CONSTRAINT IF EXISTS users_registration_source_check;

ALTER TABLE public.users
  ADD CONSTRAINT users_registration_source_check
  CHECK (
    registration_source IS NULL
    OR registration_source IN ('web_register', 'web_login_upgrade', 'admin', 'import')
  );

ALTER TABLE public.member_profiles
  ADD COLUMN IF NOT EXISTS age_group text,
  ADD COLUMN IF NOT EXISTS gender text;

COMMENT ON COLUMN public.member_profiles.age_group IS
  'Optional age group preference. Not required for membership.';
COMMENT ON COLUMN public.member_profiles.gender IS
  'Optional gender preference. Not required for membership.';

ALTER TABLE public.member_profiles
  DROP CONSTRAINT IF EXISTS member_profiles_age_group_check;

ALTER TABLE public.member_profiles
  ADD CONSTRAINT member_profiles_age_group_check
  CHECK (
    age_group IS NULL
    OR age_group IN (
      '18-24', '25-34', '35-44', '45-54', '55-64', '65-plus', 'prefer_not_to_say'
    )
  );

ALTER TABLE public.member_profiles
  DROP CONSTRAINT IF EXISTS member_profiles_gender_check;

ALTER TABLE public.member_profiles
  ADD CONSTRAINT member_profiles_gender_check
  CHECK (
    gender IS NULL
    OR gender IN (
      'woman', 'man', 'non_binary', 'prefer_not_to_say', 'self_describe'
    )
  );
