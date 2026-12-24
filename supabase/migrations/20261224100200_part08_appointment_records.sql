-- Part 08 migration — NOT APPLIED YET. Apply to csl-test only after review.
--
-- Part 08 Step 1c: records attached to an appointment.
--   appointment_consents          per-appointment consent (booking terms, check-in share, ...)
--   appointment_intake            pre-session form (restricted; expert reads are audited)
--   appointment_checkin_shares    copy of the check-in summary the member chose to share
--   appointment_shared_resources  published practices / modules an expert shares
--   appointment_followups         next actions (fixed codes, no free text)
--   appointment_feedback          rating 1-5 + fixed reason codes (NO free-text column)
--   appointment_free_grants       extra free sessions given by an admin
--   appointment_reminders_sent    one row per appointment + reminder kind (never twice)
--
-- Every row is tied to its appointment by a trigger that checks the member and the
-- expert really are the parties of that appointment.
-- Row security enabled and forced. Intake and check-in share content can be read only
-- through the functions in 20261224100400 (expert reads write an audit row).

-- ---------------------------------------------------------------------------
-- Shared trigger: the member (and expert, when the table has one) must be the
-- parties of the appointment.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.part08_check_appointment_party()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  appt record;
  row_data jsonb := to_jsonb(NEW);
BEGIN
  SELECT a.member_user_id, a.expert_user_id INTO appt
    FROM public.expert_appointments a
   WHERE a.id = NEW.appointment_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION '%_appointment_missing', TG_TABLE_NAME USING ERRCODE = '23503';
  END IF;
  IF (row_data ? 'member_user_id') AND (row_data->>'member_user_id')::uuid IS DISTINCT FROM appt.member_user_id THEN
    RAISE EXCEPTION '%_member_not_party', TG_TABLE_NAME USING ERRCODE = '42501';
  END IF;
  IF (row_data ? 'expert_user_id') AND (row_data->>'expert_user_id')::uuid IS DISTINCT FROM appt.expert_user_id THEN
    RAISE EXCEPTION '%_expert_not_party', TG_TABLE_NAME USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.appointment_id IS DISTINCT FROM OLD.appointment_id THEN
    RAISE EXCEPTION '%_appointment_locked', TG_TABLE_NAME USING ERRCODE = '23514';
  END IF;
  IF row_data ? 'updated_at' THEN
    NEW := jsonb_populate_record(NEW, jsonb_build_object('updated_at', now()));
  END IF;
  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- appointment_consents
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.appointment_consents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  appointment_id uuid NOT NULL REFERENCES public.expert_appointments (id) ON DELETE CASCADE,
  member_user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  consent_kind text NOT NULL CHECK (consent_kind IN (
    'booking_terms',
    'emergency_notice',
    'checkin_share',
    'medical_intake',
    'medical_declaration'
  )),
  copy_version text NOT NULL,
  accepted_at timestamptz NOT NULL DEFAULT now(),
  withdrawn_at timestamptz,
  CONSTRAINT appointment_consents_one_per_kind UNIQUE (appointment_id, consent_kind),
  CONSTRAINT appointment_consents_copy_version_format CHECK (copy_version ~ '^[a-z0-9][a-z0-9._-]{0,39}$'),
  CONSTRAINT appointment_consents_withdrawn_after CHECK (withdrawn_at IS NULL OR withdrawn_at >= accepted_at)
);

CREATE INDEX IF NOT EXISTS appointment_consents_member_idx ON public.appointment_consents (member_user_id);

COMMENT ON TABLE public.appointment_consents IS
  'Consent per appointment, with the version of the DRAFT COPY the member saw. Member and assigned expert may read.';

-- ---------------------------------------------------------------------------
-- appointment_intake (restricted)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.appointment_intake (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  appointment_id uuid NOT NULL REFERENCES public.expert_appointments (id) ON DELETE CASCADE,
  member_user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  preferred_language text NOT NULL CHECK (preferred_language IN ('en', 'hi')),
  purpose_text text,
  experience_level text CHECK (experience_level IS NULL OR experience_level IN ('none', 'beginner', 'regular', 'advanced')),
  safety_flags text[] NOT NULL DEFAULT '{}'::text[],
  medical_intake jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT appointment_intake_one_per_appointment UNIQUE (appointment_id),
  CONSTRAINT appointment_intake_purpose_length CHECK (purpose_text IS NULL OR length(purpose_text) <= 300),
  CONSTRAINT appointment_intake_purpose_no_html CHECK (purpose_text IS NULL OR purpose_text !~ '<\s*[A-Za-z!/]'),
  CONSTRAINT appointment_intake_safety_flags_known CHECK (safety_flags <@ ARRAY[
    'recent_injury_or_surgery',
    'pregnancy',
    'ongoing_medical_care',
    'prefer_to_discuss'
  ]::text[]),
  CONSTRAINT appointment_intake_medical_shape CHECK (medical_intake IS NULL OR jsonb_typeof(medical_intake) = 'object')
);

COMMENT ON TABLE public.appointment_intake IS
  'Pre-session form. Restricted: content columns are readable only through member_read_intake (own) and expert_read_intake (assigned expert, audited). medical_intake only when the medical switch is on.';

CREATE OR REPLACE FUNCTION public.appointment_intake_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.medical_intake IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.appointment_settings s WHERE s.id = 1 AND s.medical_enabled
  ) THEN
    RAISE EXCEPTION 'appointment_intake_medical_disabled' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- appointment_checkin_shares (restricted copy, chosen by the member)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.appointment_checkin_shares (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  appointment_id uuid NOT NULL REFERENCES public.expert_appointments (id) ON DELETE CASCADE,
  member_user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  attempt_id uuid REFERENCES public.assessment_attempts (id) ON DELETE SET NULL,
  areas jsonb NOT NULL DEFAULT '[]'::jsonb,
  first_area text,
  completed_on date,
  shared_at timestamptz NOT NULL DEFAULT now(),
  withdrawn_at timestamptz,
  CONSTRAINT appointment_checkin_shares_areas_array CHECK (
    jsonb_typeof(areas) = 'array' AND jsonb_array_length(areas) <= 6
  ),
  CONSTRAINT appointment_checkin_shares_no_scores_or_answers CHECK (
    areas::text !~ '"(score|score_stored|score_display|valid_count|option_value|answers?|responses?|question_number)"'
  ),
  CONSTRAINT appointment_checkin_shares_first_area_known CHECK (
    first_area IS NULL OR first_area IN (
      'thinking', 'emotional', 'rest', 'relationships', 'intention', 'decisions', 'undecided'
    )
  ),
  CONSTRAINT appointment_checkin_shares_withdrawn_after CHECK (withdrawn_at IS NULL OR withdrawn_at >= shared_at)
);

CREATE UNIQUE INDEX IF NOT EXISTS appointment_checkin_shares_one_active_uidx
  ON public.appointment_checkin_shares (appointment_id)
  WHERE withdrawn_at IS NULL;

COMMENT ON TABLE public.appointment_checkin_shares IS
  'Copy, made when the member shares, of the check-in areas they picked (area + band label), their first-area choice and the completion date. Never answers or numeric scores. Needs a checkin_share consent on the same appointment. Content readable only through member_read_checkin_share / expert_read_checkin_share (audited).';

CREATE OR REPLACE FUNCTION public.appointment_checkin_shares_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  el jsonb;
BEGIN
  IF TG_OP = 'INSERT' AND NOT EXISTS (
    SELECT 1 FROM public.appointment_consents c
    WHERE c.appointment_id = NEW.appointment_id
      AND c.consent_kind = 'checkin_share'
      AND c.withdrawn_at IS NULL
  ) THEN
    RAISE EXCEPTION 'appointment_checkin_share_needs_consent' USING ERRCODE = '42501';
  END IF;
  IF NEW.attempt_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.assessment_attempts t
    WHERE t.id = NEW.attempt_id AND t.user_id = NEW.member_user_id AND t.status = 'completed'
  ) THEN
    RAISE EXCEPTION 'appointment_checkin_share_attempt_not_own' USING ERRCODE = '42501';
  END IF;
  FOR el IN SELECT * FROM jsonb_array_elements(NEW.areas) LOOP
    IF jsonb_typeof(el) <> 'object'
       OR (SELECT count(*) FROM jsonb_object_keys(el) k WHERE k NOT IN ('area', 'band_label')) > 0
       OR NOT (el ? 'area')
       OR (el->>'area') NOT IN ('thinking', 'emotional', 'rest', 'relationships', 'intention', 'decisions')
       OR length(COALESCE(el->>'band_label', '')) > 60 THEN
      RAISE EXCEPTION 'appointment_checkin_share_area_shape' USING ERRCODE = '23514';
    END IF;
  END LOOP;
  IF TG_OP = 'UPDATE' AND (
    NEW.areas IS DISTINCT FROM OLD.areas
    OR NEW.first_area IS DISTINCT FROM OLD.first_area
    OR NEW.completed_on IS DISTINCT FROM OLD.completed_on
    OR NEW.attempt_id IS DISTINCT FROM OLD.attempt_id
  ) THEN
    RAISE EXCEPTION 'appointment_checkin_share_is_a_fixed_copy' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- appointment_shared_resources: published practices / modules only.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.appointment_shared_resources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  appointment_id uuid NOT NULL REFERENCES public.expert_appointments (id) ON DELETE CASCADE,
  member_user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  expert_user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  resource_kind text NOT NULL CHECK (resource_kind IN ('practice', 'learning_item')),
  practice_id uuid REFERENCES public.practices (id) ON DELETE CASCADE,
  learning_item_id uuid REFERENCES public.learning_items (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT appointment_shared_resources_target CHECK (
    (resource_kind = 'practice' AND practice_id IS NOT NULL AND learning_item_id IS NULL)
    OR (resource_kind = 'learning_item' AND learning_item_id IS NOT NULL AND practice_id IS NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS appointment_shared_resources_practice_uidx
  ON public.appointment_shared_resources (appointment_id, practice_id)
  WHERE practice_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS appointment_shared_resources_learning_uidx
  ON public.appointment_shared_resources (appointment_id, learning_item_id)
  WHERE learning_item_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS appointment_shared_resources_member_idx
  ON public.appointment_shared_resources (member_user_id);

COMMENT ON TABLE public.appointment_shared_resources IS
  'Practices and modules an expert shares with the member of their appointment. Only published items with access open or free_member at the time of sharing; pages re-check before showing.';

CREATE OR REPLACE FUNCTION public.appointment_shared_resources_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.practice_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.practices p
    WHERE p.id = NEW.practice_id
      AND p.publication_status = 'published'
      AND p.access_level IN ('open', 'free_member')
  ) THEN
    RAISE EXCEPTION 'appointment_shared_resource_not_published' USING ERRCODE = '23514';
  END IF;
  IF NEW.learning_item_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.learning_items li
    WHERE li.id = NEW.learning_item_id
      AND li.item_kind = 'module'
      AND li.publication_status = 'published'
      AND li.access_level IN ('open', 'free_member')
  ) THEN
    RAISE EXCEPTION 'appointment_shared_resource_not_published' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- appointment_followups: fixed action codes, no free text.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.appointment_followups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  appointment_id uuid NOT NULL REFERENCES public.expert_appointments (id) ON DELETE CASCADE,
  member_user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  expert_user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  action_code text NOT NULL CHECK (action_code IN (
    'book_follow_up',
    'practice_resources',
    'check_in_again',
    'refer_externally',
    'no_action'
  )),
  due_on date,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'cancelled')),
  visible_to_member boolean NOT NULL DEFAULT false,
  next_appointment_id uuid REFERENCES public.expert_appointments (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS appointment_followups_expert_idx ON public.appointment_followups (expert_user_id, status);
CREATE INDEX IF NOT EXISTS appointment_followups_member_idx ON public.appointment_followups (member_user_id);

COMMENT ON TABLE public.appointment_followups IS
  'Follow-up actions with fixed codes only. The member sees a row only when visible_to_member is true.';

-- ---------------------------------------------------------------------------
-- appointment_feedback: rating + fixed reasons. There is NO free-text column.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.appointment_feedback (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  appointment_id uuid NOT NULL REFERENCES public.expert_appointments (id) ON DELETE CASCADE,
  member_user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  rating smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
  reason_codes text[] NOT NULL DEFAULT '{}'::text[],
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT appointment_feedback_one_per_appointment UNIQUE (appointment_id),
  CONSTRAINT appointment_feedback_reasons_known CHECK (reason_codes <@ ARRAY[
    'helpful_guidance',
    'clear_explanation',
    'useful_resources',
    'on_time',
    'felt_respected',
    'too_short',
    'started_late',
    'technical_issue',
    'not_relevant',
    'hard_to_understand'
  ]::text[]),
  CONSTRAINT appointment_feedback_reasons_count CHECK (cardinality(reason_codes) <= 5)
);

COMMENT ON TABLE public.appointment_feedback IS
  'Rating 1-5 plus fixed reason codes. No free text by design (no text column). Only for completed appointments. Reports show aggregates only.';

CREATE OR REPLACE FUNCTION public.appointment_feedback_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.expert_appointments a
    WHERE a.id = NEW.appointment_id AND a.status = 'completed'
  ) THEN
    RAISE EXCEPTION 'appointment_feedback_needs_completed' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- appointment_free_grants: extra free sessions given by an admin.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.appointment_free_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  member_user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  category text NOT NULL CHECK (category IN ('yoga', 'ayurveda', 'mentorship')),
  granted_by uuid NOT NULL REFERENCES public.users (id) ON DELETE RESTRICT,
  reason_code text NOT NULL CHECK (reason_code IN (
    'technical_failure',
    'expert_cancelled',
    'expert_recommended_follow_up',
    'support_goodwill',
    'other'
  )),
  granted_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  revoked_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  CONSTRAINT appointment_free_grants_not_self CHECK (granted_by <> member_user_id),
  CONSTRAINT appointment_free_grants_revoke_fields CHECK (
    (revoked_at IS NULL AND revoked_by IS NULL) OR (revoked_at IS NOT NULL AND revoked_by IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS appointment_free_grants_member_idx
  ON public.appointment_free_grants (member_user_id, category);

COMMENT ON TABLE public.appointment_free_grants IS
  'One extra free session per row (who, which category, when, why as a fixed code). Revoked rows do not count. Every grant also writes an audit_logs row from the route.';

-- ---------------------------------------------------------------------------
-- appointment_reminders_sent: claim a reminder before sending it.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.appointment_reminders_sent (
  appointment_id uuid NOT NULL REFERENCES public.expert_appointments (id) ON DELETE CASCADE,
  reminder_kind text NOT NULL CHECK (reminder_kind IN (
    'confirmation',
    'day_before',
    'thirty_minutes',
    'meeting_link',
    'rescheduled',
    'cancelled',
    'refund_status',
    'feedback_request'
  )),
  claimed_at timestamptz NOT NULL DEFAULT now(),
  in_app_sent boolean NOT NULL DEFAULT false,
  email_sent boolean NOT NULL DEFAULT false,
  CONSTRAINT appointment_reminders_sent_pkey PRIMARY KEY (appointment_id, reminder_kind)
);

COMMENT ON TABLE public.appointment_reminders_sent IS
  'The job inserts (appointment, reminder kind) before sending; the primary key makes a second send impossible. service_role only.';

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------
DROP TRIGGER IF EXISTS appointment_consents_party ON public.appointment_consents;
CREATE TRIGGER appointment_consents_party
  BEFORE INSERT OR UPDATE ON public.appointment_consents
  FOR EACH ROW EXECUTE FUNCTION public.part08_check_appointment_party();

DROP TRIGGER IF EXISTS appointment_intake_party ON public.appointment_intake;
CREATE TRIGGER appointment_intake_party
  BEFORE INSERT OR UPDATE ON public.appointment_intake
  FOR EACH ROW EXECUTE FUNCTION public.part08_check_appointment_party();
DROP TRIGGER IF EXISTS appointment_intake_guard ON public.appointment_intake;
CREATE TRIGGER appointment_intake_guard
  BEFORE INSERT OR UPDATE ON public.appointment_intake
  FOR EACH ROW EXECUTE FUNCTION public.appointment_intake_guard();

DROP TRIGGER IF EXISTS appointment_checkin_shares_party ON public.appointment_checkin_shares;
CREATE TRIGGER appointment_checkin_shares_party
  BEFORE INSERT OR UPDATE ON public.appointment_checkin_shares
  FOR EACH ROW EXECUTE FUNCTION public.part08_check_appointment_party();
DROP TRIGGER IF EXISTS appointment_checkin_shares_guard ON public.appointment_checkin_shares;
CREATE TRIGGER appointment_checkin_shares_guard
  BEFORE INSERT OR UPDATE ON public.appointment_checkin_shares
  FOR EACH ROW EXECUTE FUNCTION public.appointment_checkin_shares_guard();

DROP TRIGGER IF EXISTS appointment_shared_resources_party ON public.appointment_shared_resources;
CREATE TRIGGER appointment_shared_resources_party
  BEFORE INSERT OR UPDATE ON public.appointment_shared_resources
  FOR EACH ROW EXECUTE FUNCTION public.part08_check_appointment_party();
DROP TRIGGER IF EXISTS appointment_shared_resources_guard ON public.appointment_shared_resources;
CREATE TRIGGER appointment_shared_resources_guard
  BEFORE INSERT OR UPDATE ON public.appointment_shared_resources
  FOR EACH ROW EXECUTE FUNCTION public.appointment_shared_resources_guard();

DROP TRIGGER IF EXISTS appointment_followups_party ON public.appointment_followups;
CREATE TRIGGER appointment_followups_party
  BEFORE INSERT OR UPDATE ON public.appointment_followups
  FOR EACH ROW EXECUTE FUNCTION public.part08_check_appointment_party();

DROP TRIGGER IF EXISTS appointment_feedback_party ON public.appointment_feedback;
CREATE TRIGGER appointment_feedback_party
  BEFORE INSERT OR UPDATE ON public.appointment_feedback
  FOR EACH ROW EXECUTE FUNCTION public.part08_check_appointment_party();
DROP TRIGGER IF EXISTS appointment_feedback_guard ON public.appointment_feedback;
CREATE TRIGGER appointment_feedback_guard
  BEFORE INSERT ON public.appointment_feedback
  FOR EACH ROW EXECUTE FUNCTION public.appointment_feedback_guard();

-- ---------------------------------------------------------------------------
-- Row security and grants
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  t text;
  tables text[] := ARRAY[
    'appointment_consents',
    'appointment_intake',
    'appointment_checkin_shares',
    'appointment_shared_resources',
    'appointment_followups',
    'appointment_feedback',
    'appointment_free_grants',
    'appointment_reminders_sent'
  ];
BEGIN
  FOREACH t IN ARRAY tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM authenticated', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM service_role', t);
  END LOOP;
END $$;

-- service_role (the API)
-- Consent records are evidence: never deleted, not even by the API.
GRANT SELECT, INSERT, UPDATE ON TABLE public.appointment_consents TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.appointment_shared_resources TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.appointment_followups TO service_role;
GRANT SELECT, INSERT ON TABLE public.appointment_feedback TO service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.appointment_free_grants TO service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.appointment_reminders_sent TO service_role;

-- Restricted content: no table-level SELECT. Only the non-content columns.
GRANT SELECT (id, appointment_id, member_user_id, preferred_language, created_at, updated_at)
  ON TABLE public.appointment_intake TO service_role;
GRANT INSERT, UPDATE ON TABLE public.appointment_intake TO service_role;
GRANT SELECT (id, appointment_id, member_user_id, attempt_id, shared_at, withdrawn_at)
  ON TABLE public.appointment_checkin_shares TO service_role;
GRANT INSERT, UPDATE ON TABLE public.appointment_checkin_shares TO service_role;

-- authenticated (defence in depth; the app itself uses service_role)
GRANT SELECT ON TABLE public.appointment_consents TO authenticated;
GRANT SELECT ON TABLE public.appointment_shared_resources TO authenticated;
GRANT SELECT ON TABLE public.appointment_followups TO authenticated;
GRANT SELECT ON TABLE public.appointment_feedback TO authenticated;
GRANT SELECT ON TABLE public.appointment_free_grants TO authenticated;

DROP POLICY IF EXISTS appointment_consents_select_party ON public.appointment_consents;
CREATE POLICY appointment_consents_select_party ON public.appointment_consents
  FOR SELECT TO authenticated
  USING (
    member_user_id = public.current_user_id()
    OR EXISTS (
      SELECT 1 FROM public.expert_appointments a
      WHERE a.id = appointment_consents.appointment_id
        AND a.expert_user_id = public.current_user_id()
    )
  );

DROP POLICY IF EXISTS appointment_shared_resources_select_party ON public.appointment_shared_resources;
CREATE POLICY appointment_shared_resources_select_party ON public.appointment_shared_resources
  FOR SELECT TO authenticated
  USING (member_user_id = public.current_user_id() OR expert_user_id = public.current_user_id());

DROP POLICY IF EXISTS appointment_followups_select_party ON public.appointment_followups;
CREATE POLICY appointment_followups_select_party ON public.appointment_followups
  FOR SELECT TO authenticated
  USING (
    expert_user_id = public.current_user_id()
    OR (member_user_id = public.current_user_id() AND visible_to_member)
  );

DROP POLICY IF EXISTS appointment_feedback_select_own ON public.appointment_feedback;
CREATE POLICY appointment_feedback_select_own ON public.appointment_feedback
  FOR SELECT TO authenticated
  USING (member_user_id = public.current_user_id());

DROP POLICY IF EXISTS appointment_free_grants_select_own ON public.appointment_free_grants;
CREATE POLICY appointment_free_grants_select_own ON public.appointment_free_grants
  FOR SELECT TO authenticated
  USING (member_user_id = public.current_user_id());

-- appointment_intake, appointment_checkin_shares, appointment_reminders_sent:
-- no authenticated access at all. Intake and share content is read through the
-- functions in 20261224100400.
