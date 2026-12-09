-- Optional city on member profiles (onboarding prefs). Non-sensitive.
ALTER TABLE public.member_profiles
  ADD COLUMN IF NOT EXISTS city text;

COMMENT ON COLUMN public.member_profiles.city IS 'Optional city preference from onboarding. Not used for identity.';
