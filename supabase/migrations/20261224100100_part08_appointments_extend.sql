-- Part 08 migration — NOT APPLIED YET. Apply to csl-test only after review.
--
-- Part 08 Step 1b: extend (never copy) the Part 3 tables expert_appointments and
-- restricted_expert_records.
--
-- expert_appointments keeps every existing column and status value, so
-- listUpcomingAppointmentsForMember and older rows keep working. scheduled_start and
-- scheduled_end remain the UTC start and end (timestamptz). New columns are nullable
-- or defaulted so existing rows stay valid.
--
-- Double booking is refused by the DATABASE: an exclusion constraint on
-- (expert_user_id, occupied) for rows that are held or confirmed. occupied is the
-- UTC range from start to end plus the service buffer. A constraint cannot know the
-- current time, so a held row whose hold has passed still counts until it is marked
-- expired; every booking function marks expired holds first, in the same step.
--
-- restricted_expert_records: the member read policy is removed. Only the assigned
-- expert may read notes, and note content (body) can be read only through the audited
-- functions in 20261224100400 (no table-level SELECT on body for any API role).

-- ---------------------------------------------------------------------------
-- expert_appointments: new columns
-- ---------------------------------------------------------------------------
CREATE SEQUENCE IF NOT EXISTS public.appointment_display_code_seq
  AS bigint START WITH 1 INCREMENT BY 1 MINVALUE 1 NO MAXVALUE CACHE 1;

ALTER TABLE public.expert_appointments
  ADD COLUMN IF NOT EXISTS service_id uuid REFERENCES public.expert_services (id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS display_code text,
  ADD COLUMN IF NOT EXISTS category text,
  ADD COLUMN IF NOT EXISTS service_kind text,
  ADD COLUMN IF NOT EXISTS is_free boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS buffer_minutes integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS occupied tstzrange,
  ADD COLUMN IF NOT EXISTS member_timezone text,
  ADD COLUMN IF NOT EXISTS expert_timezone text,
  ADD COLUMN IF NOT EXISTS local_day date,
  ADD COLUMN IF NOT EXISTS hold_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS request_key text,
  ADD COLUMN IF NOT EXISTS free_quota_seq integer,
  ADD COLUMN IF NOT EXISTS free_day_no integer,
  ADD COLUMN IF NOT EXISTS order_id uuid REFERENCES public.orders_payments (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS member_country_code text,
  ADD COLUMN IF NOT EXISTS medical_declaration_at timestamptz,
  ADD COLUMN IF NOT EXISTS confirmed_at timestamptz,
  ADD COLUMN IF NOT EXISTS completed_at timestamptz,
  ADD COLUMN IF NOT EXISTS no_show_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancelled_by_kind text,
  ADD COLUMN IF NOT EXISTS cancel_reason_code text,
  ADD COLUMN IF NOT EXISTS rescheduled_from_id uuid REFERENCES public.expert_appointments (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reschedule_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS meeting_url text,
  ADD COLUMN IF NOT EXISTS meeting_added_at timestamptz,
  ADD COLUMN IF NOT EXISTS member_summary text,
  ADD COLUMN IF NOT EXISTS member_summary_shared_at timestamptz;

-- Existing rows (Part 3 seeds) get a display code before the unique rule.
UPDATE public.expert_appointments
   SET display_code = 'CSL-AP-' || lpad(nextval('public.appointment_display_code_seq')::text, 6, '0')
 WHERE display_code IS NULL;

ALTER TABLE public.expert_appointments
  DROP CONSTRAINT IF EXISTS expert_appointments_status_check;

ALTER TABLE public.expert_appointments
  ADD CONSTRAINT expert_appointments_status_check CHECK (status IN (
    -- Part 3 values, kept for older rows and listUpcomingAppointmentsForMember.
    'requested', 'scheduled', 'completed', 'cancelled', 'no_show',
    -- Part 8 booking states.
    'held', 'confirmed', 'expired', 'late_payment', 'rescheduled'
  )),
  ADD CONSTRAINT expert_appointments_display_code_unique UNIQUE (display_code),
  ADD CONSTRAINT expert_appointments_display_code_format CHECK (
    display_code IS NULL OR display_code ~ '^CSL-AP-[0-9]{6,}$'
  ),
  ADD CONSTRAINT expert_appointments_category_known CHECK (
    category IS NULL OR category IN ('yoga', 'ayurveda', 'mentorship')
  ),
  ADD CONSTRAINT expert_appointments_service_kind_known CHECK (
    service_kind IS NULL OR service_kind IN ('wellness', 'medical')
  ),
  ADD CONSTRAINT expert_appointments_buffer_range CHECK (buffer_minutes BETWEEN 0 AND 120),
  ADD CONSTRAINT expert_appointments_times_order CHECK (
    scheduled_start IS NULL OR scheduled_end IS NULL OR scheduled_end > scheduled_start
  ),
  ADD CONSTRAINT expert_appointments_booking_fields CHECK (
    status NOT IN ('held', 'confirmed', 'expired', 'late_payment')
    OR (
      service_id IS NOT NULL
      AND scheduled_start IS NOT NULL
      AND scheduled_end IS NOT NULL
      AND occupied IS NOT NULL
      AND category IS NOT NULL
      AND service_kind IS NOT NULL
      AND member_timezone IS NOT NULL
      AND expert_timezone IS NOT NULL
    )
  ),
  ADD CONSTRAINT expert_appointments_hold_has_expiry CHECK (status <> 'held' OR hold_expires_at IS NOT NULL),
  ADD CONSTRAINT expert_appointments_free_never_held CHECK (NOT (is_free AND status IN ('held', 'late_payment'))),
  ADD CONSTRAINT expert_appointments_free_counters CHECK (
    (is_free AND (status NOT IN ('confirmed', 'completed', 'no_show') OR service_id IS NULL
      OR (free_quota_seq >= 1 AND free_day_no >= 1 AND local_day IS NOT NULL)))
    OR (NOT is_free AND free_quota_seq IS NULL AND free_day_no IS NULL)
  ),
  ADD CONSTRAINT expert_appointments_request_key_format CHECK (
    request_key IS NULL OR request_key ~ '^[A-Za-z0-9_-]{16,80}$'
  ),
  ADD CONSTRAINT expert_appointments_country_format CHECK (
    member_country_code IS NULL OR member_country_code ~ '^[A-Z]{2}$'
  ),
  ADD CONSTRAINT expert_appointments_cancel_fields CHECK (
    cancelled_by_kind IS NULL OR cancelled_by_kind IN ('member', 'expert', 'admin', 'system')
  ),
  ADD CONSTRAINT expert_appointments_cancel_reason_known CHECK (
    cancel_reason_code IS NULL OR cancel_reason_code IN (
      'member_request', 'expert_unavailable', 'technical_failure', 'duplicate_booking',
      'payment_issue', 'account_closed', 'admin_correction', 'other'
    )
  ),
  ADD CONSTRAINT expert_appointments_meeting_url_allowed CHECK (
    meeting_url IS NULL
    OR meeting_url ~ '^https://meet\.google\.com/[A-Za-z0-9_/?=&.-]{1,200}$'
    OR meeting_url ~ '^https://([a-z0-9-]+\.)*zoom\.us/[A-Za-z0-9_/?=&.-]{1,200}$'
  ),
  ADD CONSTRAINT expert_appointments_member_summary_length CHECK (
    member_summary IS NULL OR length(member_summary) <= 4000
  ),
  ADD CONSTRAINT expert_appointments_member_summary_no_html CHECK (
    member_summary IS NULL OR member_summary !~ '<\s*[A-Za-z!/]'
  ),
  ADD CONSTRAINT expert_appointments_summary_shared_needs_text CHECK (
    member_summary_shared_at IS NULL OR member_summary IS NOT NULL
  );

-- THE double-booking rule. Only held and confirmed rows take part.
ALTER TABLE public.expert_appointments
  ADD CONSTRAINT expert_appointments_no_overlap
  EXCLUDE USING gist (expert_user_id WITH =, occupied WITH &&)
  WHERE (status IN ('held', 'confirmed'));

-- Repeated clicks: one row per member per request key.
CREATE UNIQUE INDEX IF NOT EXISTS expert_appointments_member_request_key_uidx
  ON public.expert_appointments (member_user_id, request_key)
  WHERE request_key IS NOT NULL;

-- One active free booking per member.
CREATE UNIQUE INDEX IF NOT EXISTS expert_appointments_one_active_free_uidx
  ON public.expert_appointments (member_user_id)
  WHERE is_free AND status IN ('held', 'confirmed');

-- A member can hold only one slot at a time.
CREATE UNIQUE INDEX IF NOT EXISTS expert_appointments_one_hold_uidx
  ON public.expert_appointments (member_user_id)
  WHERE status = 'held';

-- Lifetime free quota: each used free session takes a numbered place per category.
-- Two simultaneous requests that pick the same number cannot both succeed.
CREATE UNIQUE INDEX IF NOT EXISTS expert_appointments_free_quota_seq_uidx
  ON public.expert_appointments (member_user_id, category, free_quota_seq)
  WHERE is_free AND status IN ('confirmed', 'completed', 'no_show');

-- Daily free limit per expert: each free booking takes a numbered place per expert
-- per local day. The function never picks a number above the daily limit.
CREATE UNIQUE INDEX IF NOT EXISTS expert_appointments_free_day_no_uidx
  ON public.expert_appointments (expert_user_id, local_day, free_day_no)
  WHERE is_free AND status IN ('confirmed', 'completed', 'no_show');

CREATE INDEX IF NOT EXISTS expert_appointments_expert_start_idx
  ON public.expert_appointments (expert_user_id, scheduled_start);
CREATE INDEX IF NOT EXISTS expert_appointments_hold_expiry_idx
  ON public.expert_appointments (hold_expires_at)
  WHERE status = 'held';
CREATE INDEX IF NOT EXISTS expert_appointments_order_idx
  ON public.expert_appointments (order_id)
  WHERE order_id IS NOT NULL;

COMMENT ON COLUMN public.expert_appointments.scheduled_start IS 'UTC start (timestamptz).';
COMMENT ON COLUMN public.expert_appointments.scheduled_end IS 'UTC end (timestamptz).';
COMMENT ON COLUMN public.expert_appointments.timezone IS
  'Part 3 column, kept. New bookings set it to the member time zone so the Home card keeps working.';
COMMENT ON COLUMN public.expert_appointments.occupied IS
  'UTC range [start, end + buffer). Set by trigger. Used by the no-overlap exclusion constraint.';
COMMENT ON COLUMN public.expert_appointments.local_day IS
  'Calendar day in the expert time zone. Used for the daily free limit.';
COMMENT ON COLUMN public.expert_appointments.member_summary IS
  'Summary the expert writes on purpose for the member. Shown only when member_summary_shared_at is set. Not the restricted notes.';
COMMENT ON COLUMN public.expert_appointments.meeting_url IS
  'Google Meet or Zoom (https) only. Shown only to the member and the assigned expert.';

-- ---------------------------------------------------------------------------
-- expert_appointments guard trigger: copies service facts, computes occupied and
-- local_day, validates time zones, refuses bookings over calendar blocks, enforces the
-- medical switch, and allows only known status moves.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.appointment_medical_allowed(
  p_expert_user_id uuid,
  p_country_code text,
  p_declared boolean
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    COALESCE(p_declared, false)
    AND p_country_code = 'IN'
    AND EXISTS (
      SELECT 1 FROM public.appointment_settings s
      WHERE s.id = 1
        AND s.medical_enabled
        AND s.medical_legal_signoff_at IS NOT NULL
        AND s.medical_legal_signoff_by IS NOT NULL
    )
    AND EXISTS (
      SELECT 1 FROM public.experts e
      WHERE e.user_id = p_expert_user_id
        AND e.status = 'active'
        AND e.is_registered_practitioner
    );
$$;

REVOKE ALL ON FUNCTION public.appointment_medical_allowed(uuid, text, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.appointment_medical_allowed(uuid, text, boolean) FROM anon;
REVOKE ALL ON FUNCTION public.appointment_medical_allowed(uuid, text, boolean) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.appointment_medical_allowed(uuid, text, boolean) TO service_role;

CREATE OR REPLACE FUNCTION public.expert_appointments_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  svc record;
  becoming_active boolean;
  allowed boolean;
BEGIN
  IF TG_OP = 'INSERT' AND NEW.display_code IS NULL THEN
    NEW.display_code := 'CSL-AP-' || lpad(nextval('public.appointment_display_code_seq')::text, 6, '0');
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.member_user_id <> OLD.member_user_id
       OR NEW.expert_user_id <> OLD.expert_user_id
       OR NEW.display_code IS DISTINCT FROM OLD.display_code
       OR NEW.service_id IS DISTINCT FROM OLD.service_id
       OR NEW.is_free <> OLD.is_free
       OR NEW.request_key IS DISTINCT FROM OLD.request_key THEN
      RAISE EXCEPTION 'appointment_identity_locked' USING ERRCODE = '23514';
    END IF;

    IF NEW.status <> OLD.status THEN
      allowed := CASE OLD.status
        WHEN 'requested' THEN NEW.status IN ('scheduled', 'cancelled', 'completed', 'no_show')
        WHEN 'scheduled' THEN NEW.status IN ('completed', 'cancelled', 'no_show')
        WHEN 'held' THEN NEW.status IN ('confirmed', 'expired', 'cancelled')
        WHEN 'expired' THEN NEW.status IN ('confirmed', 'late_payment')
        WHEN 'confirmed' THEN NEW.status IN ('completed', 'cancelled', 'no_show', 'rescheduled')
        WHEN 'no_show' THEN NEW.status IN ('completed')
        WHEN 'late_payment' THEN NEW.status IN ('cancelled')
        ELSE false
      END;
      IF NOT allowed THEN
        RAISE EXCEPTION 'appointment_status_move_refused: % -> %', OLD.status, NEW.status
          USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;

  -- Service facts come from the database, never from the request.
  IF NEW.service_id IS NOT NULL THEN
    SELECT sv.category, sv.service_kind, sv.is_free, sv.buffer_minutes, sv.is_active,
           ex.user_id AS expert_user_id, ex.timezone AS expert_timezone, ex.status AS expert_status,
           ex.id AS expert_id
      INTO svc
      FROM public.expert_services sv
      JOIN public.experts ex ON ex.id = sv.expert_id
     WHERE sv.id = NEW.service_id;

    IF NOT FOUND OR svc.expert_user_id <> NEW.expert_user_id THEN
      RAISE EXCEPTION 'appointment_service_expert_mismatch' USING ERRCODE = '23514';
    END IF;

    IF TG_OP = 'INSERT' THEN
      NEW.category := svc.category;
      NEW.service_kind := svc.service_kind;
      NEW.is_free := svc.is_free;
      NEW.buffer_minutes := svc.buffer_minutes;
      NEW.expert_timezone := svc.expert_timezone;
    END IF;

    becoming_active := NEW.status IN ('held', 'confirmed')
      AND (TG_OP = 'INSERT' OR OLD.status NOT IN ('held', 'confirmed'));

    IF becoming_active THEN
      IF NOT svc.is_active OR svc.expert_status <> 'active' THEN
        RAISE EXCEPTION 'appointment_service_unavailable' USING ERRCODE = 'P0001';
      END IF;
      IF NEW.service_kind = 'medical'
         AND NOT public.appointment_medical_allowed(
           NEW.expert_user_id, NEW.member_country_code, NEW.medical_declaration_at IS NOT NULL
         ) THEN
        RAISE EXCEPTION 'appointment_medical_unavailable' USING ERRCODE = 'P0001';
      END IF;
    END IF;
  END IF;

  PERFORM public.part08_assert_timezone(NEW.member_timezone, 'expert_appointments.member_timezone');
  PERFORM public.part08_assert_timezone(NEW.expert_timezone, 'expert_appointments.expert_timezone');

  IF NEW.scheduled_start IS NOT NULL AND NEW.scheduled_end IS NOT NULL THEN
    NEW.occupied := tstzrange(
      NEW.scheduled_start,
      NEW.scheduled_end + make_interval(mins => NEW.buffer_minutes),
      '[)'
    );
    IF NEW.expert_timezone IS NOT NULL THEN
      NEW.local_day := (NEW.scheduled_start AT TIME ZONE NEW.expert_timezone)::date;
    END IF;
  END IF;

  IF NEW.status IN ('held', 'confirmed')
     AND (TG_OP = 'INSERT' OR OLD.status NOT IN ('held', 'confirmed') OR NEW.occupied IS DISTINCT FROM OLD.occupied)
     AND EXISTS (
       SELECT 1
       FROM public.expert_calendar_blocks b
       JOIN public.experts ex ON ex.id = b.expert_id
       WHERE ex.user_id = NEW.expert_user_id
         AND b.status IN ('requested', 'approved')
         AND b.blocked && NEW.occupied
     ) THEN
    RAISE EXCEPTION 'appointment_expert_unavailable' USING ERRCODE = 'P0001';
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS expert_appointments_guard ON public.expert_appointments;
CREATE TRIGGER expert_appointments_guard
  BEFORE INSERT OR UPDATE ON public.expert_appointments
  FOR EACH ROW EXECUTE FUNCTION public.expert_appointments_guard();

-- Row security stays enabled and forced (Part 3). The existing party policy
-- (member or assigned expert may SELECT) stays. Writes go through service_role only
-- (the API and the booking functions); signed-in users can never write directly.
REVOKE INSERT, UPDATE, DELETE ON TABLE public.expert_appointments FROM authenticated;

-- ---------------------------------------------------------------------------
-- restricted_expert_records: expert-only. Member read policy removed.
-- ---------------------------------------------------------------------------
ALTER TABLE public.restricted_expert_records
  DROP CONSTRAINT IF EXISTS restricted_expert_records_record_kind_check;

ALTER TABLE public.restricted_expert_records
  ADD CONSTRAINT restricted_expert_records_record_kind_check CHECK (record_kind IN (
    'note', 'summary', 'attachment_meta',
    'session_note', 'medical_record'
  ));

DROP POLICY IF EXISTS restricted_expert_records_select_party ON public.restricted_expert_records;
DROP POLICY IF EXISTS restricted_expert_records_select_expert ON public.restricted_expert_records;
CREATE POLICY restricted_expert_records_select_expert ON public.restricted_expert_records
  FOR SELECT TO authenticated
  USING (expert_user_id = public.current_user_id());

-- Note content (body) is never readable through a table grant. Reads go through the
-- audited functions (expert_read_notes). Writes go through service_role only (the API
-- checks the session and the assignment first), plus the guard trigger below. The
-- Part 3 expert insert/update policies stay but are inert without a grant.
REVOKE ALL ON TABLE public.restricted_expert_records FROM authenticated;
REVOKE ALL ON TABLE public.restricted_expert_records FROM service_role;
GRANT SELECT (id, member_user_id, expert_user_id, appointment_id, record_kind, created_at, updated_at)
  ON TABLE public.restricted_expert_records TO authenticated, service_role;
GRANT INSERT, UPDATE ON TABLE public.restricted_expert_records TO service_role;

CREATE OR REPLACE FUNCTION public.restricted_expert_records_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  appt record;
BEGIN
  IF TG_OP = 'UPDATE' AND (
    NEW.member_user_id <> OLD.member_user_id
    OR NEW.expert_user_id <> OLD.expert_user_id
    OR NEW.appointment_id IS DISTINCT FROM OLD.appointment_id
    OR NEW.record_kind <> OLD.record_kind
  ) THEN
    RAISE EXCEPTION 'restricted_record_identity_locked' USING ERRCODE = '23514';
  END IF;

  IF NEW.appointment_id IS NOT NULL THEN
    SELECT a.member_user_id, a.expert_user_id INTO appt
      FROM public.expert_appointments a
     WHERE a.id = NEW.appointment_id;
    IF NOT FOUND
       OR appt.member_user_id <> NEW.member_user_id
       OR appt.expert_user_id <> NEW.expert_user_id THEN
      RAISE EXCEPTION 'restricted_record_not_assigned_expert' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF NEW.record_kind = 'medical_record' AND NOT EXISTS (
    SELECT 1 FROM public.appointment_settings s WHERE s.id = 1 AND s.medical_enabled
  ) THEN
    RAISE EXCEPTION 'restricted_record_medical_disabled' USING ERRCODE = 'P0001';
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS restricted_expert_records_guard ON public.restricted_expert_records;
CREATE TRIGGER restricted_expert_records_guard
  BEFORE INSERT OR UPDATE ON public.restricted_expert_records
  FOR EACH ROW EXECUTE FUNCTION public.restricted_expert_records_guard();

COMMENT ON TABLE public.restricted_expert_records IS
  'Restricted session notes. Readable only by the assigned expert, and body only through the audited function expert_read_notes. No member, admin, support, marketing or founder read path in V1.';
