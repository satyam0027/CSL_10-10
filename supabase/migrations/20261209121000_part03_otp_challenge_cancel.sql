-- Additive: mark superseded OTP challenges cancelled (new code cancels old).
ALTER TABLE public.otp_challenges
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz;

CREATE INDEX IF NOT EXISTS otp_challenges_destination_open_idx
  ON public.otp_challenges (destination_hash, purpose)
  WHERE consumed_at IS NULL AND cancelled_at IS NULL;

COMMENT ON COLUMN public.otp_challenges.cancelled_at IS 'Set when a newer code supersedes this challenge. Not a successful consume.';
