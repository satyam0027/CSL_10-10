-- Sessions, OTP challenges, profiles, preferences, consents, roles

CREATE TABLE public.sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  token_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  user_agent text,
  ip_hash text,
  CONSTRAINT sessions_token_hash_nonempty CHECK (length(btrim(token_hash)) > 0)
);

CREATE UNIQUE INDEX sessions_token_hash_uidx ON public.sessions (token_hash);
CREATE INDEX sessions_user_id_idx ON public.sessions (user_id);
CREATE INDEX sessions_expires_at_idx ON public.sessions (expires_at);

COMMENT ON TABLE public.sessions IS 'Server-side sessions. Store only token hashes. No OTPs or raw session secrets in logs.';
COMMENT ON COLUMN public.sessions.token_hash IS 'Hash of session secret only — never store the raw token.';

CREATE TABLE public.otp_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES public.users (id) ON DELETE CASCADE,
  channel text NOT NULL CHECK (channel IN ('email', 'mobile')),
  destination_hash text NOT NULL,
  purpose text NOT NULL
    CHECK (purpose IN ('register', 'login', 'verify_contact', 'recover')),
  code_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  attempt_count integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 5,
  CONSTRAINT otp_challenges_code_hash_nonempty CHECK (length(btrim(code_hash)) > 0)
);

CREATE INDEX otp_challenges_destination_hash_idx ON public.otp_challenges (destination_hash);
CREATE INDEX otp_challenges_user_id_idx ON public.otp_challenges (user_id);
CREATE INDEX otp_challenges_expires_at_idx ON public.otp_challenges (expires_at);

COMMENT ON TABLE public.otp_challenges IS 'OTP / magic-link challenges. Store code_hash only; never plaintext OTP.';
COMMENT ON COLUMN public.otp_challenges.code_hash IS 'Hash of OTP or magic token. Never log plaintext.';
COMMENT ON COLUMN public.otp_challenges.destination_hash IS 'Hash of destination contact — avoid storing raw email/mobile here when possible.';

CREATE TABLE public.member_profiles (
  user_id uuid PRIMARY KEY REFERENCES public.users (id) ON DELETE CASCADE,
  display_name text,
  locale text,
  country_code text,
  timezone text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.member_profiles IS 'Non-sensitive member profile fields. Keyed by users.id UUID.';

CREATE TABLE public.preferences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  preference_key text NOT NULL,
  preference_value jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT preferences_key_nonempty CHECK (length(btrim(preference_key)) > 0),
  CONSTRAINT preferences_user_key_unique UNIQUE (user_id, preference_key)
);

CREATE INDEX preferences_user_id_idx ON public.preferences (user_id);

COMMENT ON TABLE public.preferences IS 'Opaque UI/preference JSON per member. No secrets, OTPs, or health payloads.';

CREATE TABLE public.consent_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  purpose text NOT NULL,
  policy_version text NOT NULL,
  granted_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  source text,
  CONSTRAINT consent_records_purpose_nonempty CHECK (length(btrim(purpose)) > 0)
);

CREATE INDEX consent_records_user_id_idx ON public.consent_records (user_id);
CREATE INDEX consent_records_purpose_idx ON public.consent_records (user_id, purpose);

COMMENT ON TABLE public.consent_records IS 'Purpose-based consent grants/revocations for a member.';

-- Role and permission grants (not a separate identity scheme)
CREATE TABLE public.roles_permissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  role text NOT NULL
    CHECK (role IN ('member', 'expert', 'instructor', 'admin')),
  permission text NOT NULL,
  admin_sub_role text
    CHECK (
      admin_sub_role IS NULL
      OR admin_sub_role IN (
        'owner', 'content', 'support', 'scheduling',
        'finance', 'privacy', 'expert_ops'
      )
    ),
  scope_id uuid,
  granted_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  CONSTRAINT roles_permissions_permission_nonempty CHECK (length(btrim(permission)) > 0)
);

CREATE INDEX roles_permissions_user_id_idx ON public.roles_permissions (user_id);
CREATE UNIQUE INDEX roles_permissions_active_uidx
  ON public.roles_permissions (
    user_id,
    role,
    permission,
    (COALESCE(admin_sub_role, '')),
    (COALESCE(scope_id, '00000000-0000-0000-0000-000000000000'::uuid))
  )
  WHERE revoked_at IS NULL;

COMMENT ON TABLE public.roles_permissions IS 'Elevated role/permission assignments. Every person remains a users row.';
