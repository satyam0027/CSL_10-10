-- Preferences (all default off), append-only consent history, deletion requests.
-- Free access never depends on optional preferences.
-- OTP / booking / receipt / service messages stay outside marketing prefs.

-- Current preference snapshot (unchecked by default)
ALTER TABLE public.notification_preferences
  ADD COLUMN IF NOT EXISTS wellness_emails boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS whatsapp_updates boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS daily_practice_reminders boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS course_program_offers boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS optional_analytics boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.notification_preferences.wellness_emails IS
  'Optional wellness email preference. Default false. Free access never depends on this.';
COMMENT ON COLUMN public.notification_preferences.whatsapp_updates IS
  'Optional WhatsApp updates. Default false.';
COMMENT ON COLUMN public.notification_preferences.daily_practice_reminders IS
  'Optional daily practice reminders. Default false.';
COMMENT ON COLUMN public.notification_preferences.course_program_offers IS
  'Optional course and program offers. Default false.';
COMMENT ON COLUMN public.notification_preferences.optional_analytics IS
  'Optional analytics processing. Default false.';

-- Append-only consent change log. Never overwrite; withdrawal is a new row.
CREATE TABLE IF NOT EXISTS public.consent_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  consent_type text NOT NULL,
  action text NOT NULL CHECK (action IN ('accepted', 'withdrawn')),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  notice_version text NOT NULL,
  source text NOT NULL,
  CONSTRAINT consent_events_type_nonempty CHECK (length(btrim(consent_type)) > 0),
  CONSTRAINT consent_events_notice_nonempty CHECK (length(btrim(notice_version)) > 0),
  CONSTRAINT consent_events_source_nonempty CHECK (length(btrim(source)) > 0),
  CONSTRAINT consent_events_type_known CHECK (
    consent_type IN (
      -- Optional marketing / analytics prefs
      'wellness_emails',
      'whatsapp_updates',
      'daily_practice_reminders',
      'course_program_offers',
      'optional_analytics',
      'marketing',
      -- Reserved separate consents (room kept; flows arrive later)
      'assessment_processing',
      'consultation_data',
      'web_push',
      'call_recording',
      'testimonials',
      'identifiable_research',
      -- Account / legal notices recorded at registration
      'age_18_declaration',
      'terms_of_use',
      'privacy_notice'
    )
  )
);

CREATE INDEX IF NOT EXISTS consent_events_user_id_idx ON public.consent_events (user_id);
CREATE INDEX IF NOT EXISTS consent_events_user_type_idx
  ON public.consent_events (user_id, consent_type, occurred_at DESC);

COMMENT ON TABLE public.consent_events IS
  'Append-only consent history. Member ID, type, accepted/withdrawn, datetime, notice version, source. Never overwrite.';

-- Account deletion workflow (honest retention; not instant erasure of legal records)
CREATE TABLE IF NOT EXISTS public.account_deletion_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'started'
    CHECK (
      status IN (
        'started',
        'awaiting_identity',
        'identity_verified',
        'confirmed',
        'processing',
        'completed',
        'cancelled'
      )
    ),
  effects_acknowledged_at timestamptz,
  identity_verified_at timestamptz,
  confirmed_at timestamptz,
  sessions_revoked_at timestamptz,
  optional_messages_stopped_at timestamptz,
  recurring_charges_stop_marked_at timestamptz,
  completed_at timestamptz,
  cancelled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS account_deletion_requests_user_id_idx
  ON public.account_deletion_requests (user_id);
CREATE INDEX IF NOT EXISTS account_deletion_requests_status_idx
  ON public.account_deletion_requests (status);

COMMENT ON TABLE public.account_deletion_requests IS
  'Deletion workflow status. Does not promise instant erasure of invoices, tax, legal or medical records.';

-- OTP purpose for re-verifying identity before deletion
ALTER TABLE public.otp_challenges
  DROP CONSTRAINT IF EXISTS otp_challenges_purpose_check;

ALTER TABLE public.otp_challenges
  ADD CONSTRAINT otp_challenges_purpose_check
  CHECK (
    purpose IN ('register', 'login', 'verify_contact', 'recover', 'delete_account')
  );

-- Privacy request kinds already cover export/erase/rectify/restrict/other.
-- Ensure RLS on new tables (deny by default + own-row policies).
ALTER TABLE public.consent_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.consent_events FORCE ROW LEVEL SECURITY;
ALTER TABLE public.account_deletion_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.account_deletion_requests FORCE ROW LEVEL SECURITY;

GRANT SELECT, INSERT ON TABLE public.consent_events TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.account_deletion_requests TO authenticated;

DROP POLICY IF EXISTS consent_events_select_own ON public.consent_events;
CREATE POLICY consent_events_select_own ON public.consent_events
  FOR SELECT TO authenticated
  USING (user_id = public.current_user_id());

DROP POLICY IF EXISTS consent_events_insert_own ON public.consent_events;
CREATE POLICY consent_events_insert_own ON public.consent_events
  FOR INSERT TO authenticated
  WITH CHECK (user_id = public.current_user_id());
-- No UPDATE/DELETE policies: history is never overwritten by members.

DROP POLICY IF EXISTS account_deletion_requests_select_own ON public.account_deletion_requests;
CREATE POLICY account_deletion_requests_select_own ON public.account_deletion_requests
  FOR SELECT TO authenticated
  USING (user_id = public.current_user_id());

DROP POLICY IF EXISTS account_deletion_requests_insert_own ON public.account_deletion_requests;
CREATE POLICY account_deletion_requests_insert_own ON public.account_deletion_requests
  FOR INSERT TO authenticated
  WITH CHECK (user_id = public.current_user_id());

DROP POLICY IF EXISTS account_deletion_requests_update_own ON public.account_deletion_requests;
CREATE POLICY account_deletion_requests_update_own ON public.account_deletion_requests
  FOR UPDATE TO authenticated
  USING (user_id = public.current_user_id())
  WITH CHECK (user_id = public.current_user_id());
