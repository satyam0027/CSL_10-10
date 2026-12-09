-- Persistent member sessions: device + last use, sliding renewal support.
-- Staff sessions use session_kind = 'staff' with a short TTL in app code.
-- Logout sets revoked_at immediately so the next request is blocked.

ALTER TABLE public.sessions
  ADD COLUMN IF NOT EXISTS device_key text,
  ADD COLUMN IF NOT EXISTS device_label text,
  ADD COLUMN IF NOT EXISTS last_used_at timestamptz,
  ADD COLUMN IF NOT EXISTS session_kind text NOT NULL DEFAULT 'member',
  ADD COLUMN IF NOT EXISTS reauth_at timestamptz;

ALTER TABLE public.sessions
  DROP CONSTRAINT IF EXISTS sessions_session_kind_check;

ALTER TABLE public.sessions
  ADD CONSTRAINT sessions_session_kind_check
  CHECK (session_kind IN ('member', 'staff'));

COMMENT ON COLUMN public.sessions.device_key IS
  'Hashed device fingerprint for this session. Mismatch requires OTP again.';
COMMENT ON COLUMN public.sessions.device_label IS
  'Short human-readable device summary (browser/OS). Not a secret.';
COMMENT ON COLUMN public.sessions.last_used_at IS
  'Updated on authenticated use. Supports sliding renewal and device lists.';
COMMENT ON COLUMN public.sessions.session_kind IS
  'member = long-lived persistent session; staff = short-lived staff session.';
COMMENT ON COLUMN public.sessions.reauth_at IS
  'Last successful OTP re-authentication on this session (sensitive actions).';

CREATE INDEX IF NOT EXISTS sessions_user_device_key_idx
  ON public.sessions (user_id, device_key)
  WHERE revoked_at IS NULL AND device_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS sessions_last_used_at_idx
  ON public.sessions (last_used_at);

-- OTP purposes for re-auth and email change
ALTER TABLE public.otp_challenges
  DROP CONSTRAINT IF EXISTS otp_challenges_purpose_check;

ALTER TABLE public.otp_challenges
  ADD CONSTRAINT otp_challenges_purpose_check
  CHECK (
    purpose IN (
      'register',
      'login',
      'verify_contact',
      'recover',
      'delete_account',
      'reauth',
      'email_change_old',
      'email_change_new'
    )
  );

-- Pending email-change workflow (old + new must both verify)
CREATE TABLE IF NOT EXISTS public.email_change_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  old_email_hash text NOT NULL,
  new_email_normalized text NOT NULL,
  new_email_display text,
  old_verified_at timestamptz,
  new_verified_at timestamptz,
  completed_at timestamptz,
  cancelled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  CONSTRAINT email_change_new_nonempty CHECK (length(btrim(new_email_normalized)) > 0)
);

CREATE INDEX IF NOT EXISTS email_change_requests_user_id_idx
  ON public.email_change_requests (user_id);

COMMENT ON TABLE public.email_change_requests IS
  'Email change requires recent re-auth plus OTP on old and new addresses. Hashes/normalized values only where noted.';

ALTER TABLE public.email_change_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_change_requests FORCE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE ON TABLE public.email_change_requests TO authenticated;

DROP POLICY IF EXISTS email_change_requests_select_own ON public.email_change_requests;
CREATE POLICY email_change_requests_select_own ON public.email_change_requests
  FOR SELECT TO authenticated
  USING (user_id = public.current_user_id());

DROP POLICY IF EXISTS email_change_requests_insert_own ON public.email_change_requests;
CREATE POLICY email_change_requests_insert_own ON public.email_change_requests
  FOR INSERT TO authenticated
  WITH CHECK (user_id = public.current_user_id());

DROP POLICY IF EXISTS email_change_requests_update_own ON public.email_change_requests;
CREATE POLICY email_change_requests_update_own ON public.email_change_requests
  FOR UPDATE TO authenticated
  USING (user_id = public.current_user_id())
  WITH CHECK (user_id = public.current_user_id());
