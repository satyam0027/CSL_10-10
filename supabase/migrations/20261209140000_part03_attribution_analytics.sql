-- Signup attribution (UTM / landing / known channels) and first-party analytics events.
-- GA4 receives general labels only (client). Activity/retention/completion/renewals stay here.
-- Never store OTP, email, phone, answers, health payloads in analytics_events.properties.

CREATE TABLE IF NOT EXISTS public.signup_attribution (
  user_id uuid PRIMARY KEY REFERENCES public.users (id) ON DELETE CASCADE,
  channel_key text,
  channel_label text,
  landing_path text,
  referrer_host text,
  utm_source text,
  utm_medium text,
  utm_campaign text,
  utm_content text,
  utm_term text,
  captured_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT signup_attribution_channel_check CHECK (
    channel_key IS NULL
    OR channel_key IN (
      'inner_wealth',
      'urban_sanyasi',
      'curesoullife_channel',
      'sarvesh_mishra_show',
      'google',
      'whatsapp',
      'referral'
    )
  )
);

COMMENT ON TABLE public.signup_attribution IS
  'First-touch acquisition attached at signup. No email/phone. Not editable by the member.';

CREATE TABLE IF NOT EXISTS public.analytics_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES public.users (id) ON DELETE SET NULL,
  event_name text NOT NULL,
  event_group text NOT NULL
    CHECK (event_group IN (
      'general', 'activation', 'activity', 'retention', 'completion', 'renewal'
    )),
  path text,
  channel_key text,
  properties jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT analytics_events_name_nonempty CHECK (length(btrim(event_name)) > 0),
  CONSTRAINT analytics_events_no_email CHECK (NOT (properties ? 'email')),
  CONSTRAINT analytics_events_no_phone CHECK (NOT (properties ? 'phone')),
  CONSTRAINT analytics_events_no_mobile CHECK (NOT (properties ? 'mobile')),
  CONSTRAINT analytics_events_no_otp CHECK (NOT (properties ? 'otp')),
  CONSTRAINT analytics_events_no_code CHECK (NOT (properties ? 'code')),
  CONSTRAINT analytics_events_no_token CHECK (NOT (properties ? 'token')),
  CONSTRAINT analytics_events_no_answers CHECK (NOT (properties ? 'answers')),
  CONSTRAINT analytics_events_no_health CHECK (NOT (properties ? 'health')),
  CONSTRAINT analytics_events_no_notes CHECK (NOT (properties ? 'notes')),
  CONSTRAINT analytics_events_no_name CHECK (NOT (properties ? 'name'))
);

CREATE INDEX IF NOT EXISTS analytics_events_user_id_idx ON public.analytics_events (user_id);
CREATE INDEX IF NOT EXISTS analytics_events_name_created_idx
  ON public.analytics_events (event_name, created_at DESC);
CREATE INDEX IF NOT EXISTS analytics_events_group_created_idx
  ON public.analytics_events (event_group, created_at DESC);

COMMENT ON TABLE public.analytics_events IS
  'First-party product analytics. Activity/retention/completion/renewals. No PII or health payloads.';

ALTER TABLE public.signup_attribution ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.signup_attribution FORCE ROW LEVEL SECURITY;
ALTER TABLE public.analytics_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.analytics_events FORCE ROW LEVEL SECURITY;

-- Members may read own attribution; no client inserts (service role / API only).
GRANT SELECT ON TABLE public.signup_attribution TO authenticated;
CREATE POLICY signup_attribution_select_own ON public.signup_attribution
  FOR SELECT TO authenticated
  USING (user_id = public.current_user_id());

-- No authenticated policies on analytics_events: service role only (deny-by-default).
