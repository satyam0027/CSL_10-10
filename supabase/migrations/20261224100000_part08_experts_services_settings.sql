-- Part 08 migration — NOT APPLIED YET. Apply to csl-test only after review.
--
-- Part 08 Step 1a: experts, credentials, services, availability, calendar blocks,
-- the one-row appointment settings and the per-record-type retention settings.
--
-- An expert is an existing member account (users row) with the existing `expert`
-- role plus one row here. No new role. Nothing real is seeded: no experts, no fees,
-- no services. Test experts ("zz ... (TEST)", is_test = true) are created only by a
-- seed script that refuses to run unless APP_ENV=test.
--
-- Row security on and forced on every table. The API uses service_role; members and
-- experts reach these rows only through the API, which checks ownership again.

CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;

-- ---------------------------------------------------------------------------
-- Shared helper: refuse anything that is not an IANA time zone name.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.part08_assert_timezone(p_zone text, p_field text)
RETURNS void
LANGUAGE plpgsql
STABLE
SET search_path = public, pg_temp
AS $$
BEGIN
  IF p_zone IS NULL THEN
    RETURN;
  END IF;
  IF p_zone !~ '^(UTC|[A-Za-z]+(/[A-Za-z0-9_+-]+)+)$'
     OR NOT EXISTS (SELECT 1 FROM pg_timezone_names tz WHERE tz.name = p_zone) THEN
    RAISE EXCEPTION 'part08_invalid_timezone: % must be an IANA time zone name', p_field
      USING ERRCODE = '22023';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.part08_assert_timezone(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.part08_assert_timezone(text, text) TO service_role;

-- ---------------------------------------------------------------------------
-- experts: one row per expert account, linked to users by user_id.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.experts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE RESTRICT,
  slug text NOT NULL,
  display_name text NOT NULL,
  professional_title text,
  bio_markdown text,
  languages text[] NOT NULL DEFAULT '{}'::text[],
  categories text[] NOT NULL DEFAULT '{}'::text[],
  photo_storage_key text,
  timezone text NOT NULL DEFAULT 'Asia/Kolkata',
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'pending_verification', 'active', 'suspended', 'retired')),
  is_registered_practitioner boolean NOT NULL DEFAULT false,
  verified_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  verified_at timestamptz,
  is_test boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT experts_user_unique UNIQUE (user_id),
  CONSTRAINT experts_slug_unique UNIQUE (slug),
  CONSTRAINT experts_slug_format CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(slug) <= 80),
  CONSTRAINT experts_display_name_length CHECK (length(btrim(display_name)) BETWEEN 1 AND 120),
  CONSTRAINT experts_title_length CHECK (professional_title IS NULL OR length(professional_title) <= 120),
  CONSTRAINT experts_bio_length CHECK (bio_markdown IS NULL OR length(bio_markdown) <= 4000),
  CONSTRAINT experts_bio_no_html CHECK (bio_markdown IS NULL OR bio_markdown !~ '<\s*[A-Za-z!/]'),
  CONSTRAINT experts_languages_known CHECK (languages <@ ARRAY['en', 'hi']::text[]),
  CONSTRAINT experts_categories_known CHECK (categories <@ ARRAY['yoga', 'ayurveda', 'mentorship']::text[]),
  CONSTRAINT experts_active_needs_verification CHECK (
    status <> 'active' OR (verified_at IS NOT NULL AND verified_by IS NOT NULL)
  ),
  CONSTRAINT experts_test_naming CHECK (
    (is_test AND display_name ~ '^zz .+ \(TEST\)$' AND slug ~ '^zz-')
    OR (NOT is_test AND display_name !~* '^zz ' AND display_name !~* '\(TEST\)' AND slug !~ '^zz-')
  )
);

COMMENT ON TABLE public.experts IS
  'Expert profile linked to an existing users row (role expert). No new role. Public pages show active, verified experts only. No fake people: test rows are "zz ... (TEST)" and is_test = true.';
COMMENT ON COLUMN public.experts.is_registered_practitioner IS
  'True only while a verified, unexpired registration credential exists (trigger). Needed for any medical service.';
COMMENT ON COLUMN public.experts.photo_storage_key IS
  'Key in a private storage bucket. Never a public address.';

-- ---------------------------------------------------------------------------
-- expert_credentials: qualifications and registrations, verified by expert_ops.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.expert_credentials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  expert_id uuid NOT NULL REFERENCES public.experts (id) ON DELETE CASCADE,
  credential_kind text NOT NULL
    CHECK (credential_kind IN ('qualification', 'registration', 'certification')),
  title text NOT NULL,
  issuing_authority text,
  registration_number text,
  valid_until date,
  evidence_storage_key text,
  verification_status text NOT NULL DEFAULT 'pending'
    CHECK (verification_status IN ('pending', 'verified', 'rejected', 'expired')),
  verified_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  verified_at timestamptz,
  show_on_profile boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT expert_credentials_title_length CHECK (length(btrim(title)) BETWEEN 1 AND 160),
  CONSTRAINT expert_credentials_authority_length CHECK (issuing_authority IS NULL OR length(issuing_authority) <= 160),
  CONSTRAINT expert_credentials_number_length CHECK (registration_number IS NULL OR length(registration_number) <= 80),
  CONSTRAINT expert_credentials_registration_fields CHECK (
    credential_kind <> 'registration'
    OR (registration_number IS NOT NULL AND issuing_authority IS NOT NULL)
  ),
  CONSTRAINT expert_credentials_verified_fields CHECK (
    verification_status <> 'verified' OR (verified_by IS NOT NULL AND verified_at IS NOT NULL)
  ),
  CONSTRAINT expert_credentials_profile_needs_verified CHECK (
    NOT show_on_profile OR verification_status = 'verified'
  )
);

CREATE INDEX IF NOT EXISTS expert_credentials_expert_idx ON public.expert_credentials (expert_id);

COMMENT ON TABLE public.expert_credentials IS
  'Qualifications and registrations. Public profile shows only verified rows marked show_on_profile (registration number and authority). Evidence files live in a private bucket.';

-- ---------------------------------------------------------------------------
-- expert_services: what can be booked. Fees, durations and buffers live here.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.expert_services (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_code text NOT NULL,
  expert_id uuid NOT NULL REFERENCES public.experts (id) ON DELETE RESTRICT,
  category text NOT NULL CHECK (category IN ('yoga', 'ayurveda', 'mentorship')),
  service_kind text NOT NULL DEFAULT 'wellness' CHECK (service_kind IN ('wellness', 'medical')),
  title text NOT NULL,
  summary text,
  duration_minutes integer NOT NULL CHECK (duration_minutes BETWEEN 5 AND 240),
  buffer_minutes integer NOT NULL DEFAULT 0 CHECK (buffer_minutes BETWEEN 0 AND 120),
  is_free boolean NOT NULL,
  fee_paise integer,
  currency text NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  fee_approved boolean NOT NULL DEFAULT false,
  booking_window_days integer CHECK (booking_window_days IS NULL OR booking_window_days BETWEEN 1 AND 90),
  booking_cutoff_minutes integer CHECK (booking_cutoff_minutes IS NULL OR booking_cutoff_minutes BETWEEN 0 AND 10080),
  requires_intake boolean NOT NULL DEFAULT true,
  product_id uuid REFERENCES public.products (id) ON DELETE RESTRICT,
  legal_entity_id uuid REFERENCES public.legal_entities (id) ON DELETE RESTRICT,
  is_active boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT expert_services_code_unique UNIQUE (service_code),
  CONSTRAINT expert_services_code_format CHECK (service_code ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(service_code) <= 80),
  CONSTRAINT expert_services_title_length CHECK (length(btrim(title)) BETWEEN 1 AND 120),
  CONSTRAINT expert_services_summary_length CHECK (summary IS NULL OR length(summary) <= 500),
  CONSTRAINT expert_services_fee_matches_kind CHECK (
    (is_free AND COALESCE(fee_paise, 0) = 0 AND NOT fee_approved)
    OR (NOT is_free AND (fee_paise IS NULL OR fee_paise > 0))
  ),
  CONSTRAINT expert_services_paid_active_needs_fee CHECK (
    NOT is_active OR is_free OR (fee_paise > 0 AND fee_approved AND legal_entity_id IS NOT NULL)
  ),
  CONSTRAINT expert_services_medical_is_ayurveda CHECK (service_kind <> 'medical' OR category = 'ayurveda')
);

CREATE INDEX IF NOT EXISTS expert_services_expert_idx ON public.expert_services (expert_id);

COMMENT ON TABLE public.expert_services IS
  'Bookable services. Fee, duration, buffer, window and cut-off are data, never code. A paid service can be active only with an approved fee and a legal entity. Medical services also need the medical switch (appointment_settings) at booking time.';
COMMENT ON COLUMN public.expert_services.fee_approved IS
  'Set only after Sarvesh approves the fee. Until then no price is shown anywhere.';

-- ---------------------------------------------------------------------------
-- expert_availability_rules: weekly working hours as local times + IANA zone.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.expert_availability_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  expert_id uuid NOT NULL REFERENCES public.experts (id) ON DELETE CASCADE,
  weekday smallint NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  start_local time NOT NULL,
  end_local time NOT NULL,
  timezone text NOT NULL,
  slot_kind text NOT NULL DEFAULT 'any' CHECK (slot_kind IN ('free', 'paid', 'any')),
  valid_from date,
  valid_until date,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT expert_availability_rules_order CHECK (end_local > start_local),
  CONSTRAINT expert_availability_rules_dates CHECK (valid_until IS NULL OR valid_from IS NULL OR valid_until >= valid_from)
);

CREATE INDEX IF NOT EXISTS expert_availability_rules_expert_idx
  ON public.expert_availability_rules (expert_id, weekday);

COMMENT ON TABLE public.expert_availability_rules IS
  'Weekly working hours. weekday is ISO (1 = Monday). Times are local to timezone (IANA). Converted to UTC on the server.';

-- ---------------------------------------------------------------------------
-- expert_calendar_blocks: leave, holidays, recording time. Blocks booking.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.expert_calendar_blocks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  expert_id uuid NOT NULL REFERENCES public.experts (id) ON DELETE CASCADE,
  block_kind text NOT NULL CHECK (block_kind IN ('leave', 'holiday', 'recording', 'content', 'other')),
  blocked tstzrange NOT NULL,
  status text NOT NULL DEFAULT 'approved' CHECK (status IN ('requested', 'approved', 'cancelled')),
  created_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT expert_calendar_blocks_range CHECK (
    NOT isempty(blocked) AND NOT lower_inf(blocked) AND NOT upper_inf(blocked)
  )
);

CREATE INDEX IF NOT EXISTS expert_calendar_blocks_expert_range_idx
  ON public.expert_calendar_blocks USING gist (expert_id, blocked);

COMMENT ON TABLE public.expert_calendar_blocks IS
  'Leave, holidays and recording time. Requested and approved blocks both stop new bookings. No free-text note.';

-- ---------------------------------------------------------------------------
-- appointment_settings: exactly one row. Quotas, windows, hold and medical switch.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.appointment_settings (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  free_sessions_per_category integer NOT NULL DEFAULT 1 CHECK (free_sessions_per_category BETWEEN 0 AND 10),
  free_no_show_rebookings integer NOT NULL DEFAULT 1 CHECK (free_no_show_rebookings BETWEEN 0 AND 5),
  free_daily_limit_per_expert integer NOT NULL DEFAULT 4 CHECK (free_daily_limit_per_expert BETWEEN 0 AND 48),
  repeat_no_show_block_days integer NOT NULL DEFAULT 0 CHECK (repeat_no_show_block_days BETWEEN 0 AND 365),
  booking_window_days integer NOT NULL DEFAULT 7 CHECK (booking_window_days BETWEEN 1 AND 90),
  booking_cutoff_minutes integer NOT NULL DEFAULT 120 CHECK (booking_cutoff_minutes BETWEEN 0 AND 10080),
  hold_minutes integer NOT NULL DEFAULT 10 CHECK (hold_minutes BETWEEN 2 AND 60),
  reschedule_free_before_hours integer NOT NULL DEFAULT 12 CHECK (reschedule_free_before_hours BETWEEN 0 AND 168),
  paid_free_reschedules integer NOT NULL DEFAULT 1 CHECK (paid_free_reschedules BETWEEN 0 AND 5),
  join_window_minutes integer NOT NULL DEFAULT 10 CHECK (join_window_minutes BETWEEN 0 AND 60),
  reminder_long_minutes integer NOT NULL DEFAULT 1440 CHECK (reminder_long_minutes BETWEEN 60 AND 4320),
  reminder_short_minutes integer NOT NULL DEFAULT 30 CHECK (reminder_short_minutes BETWEEN 5 AND 120),
  medical_enabled boolean NOT NULL DEFAULT false,
  medical_legal_signoff_at timestamptz,
  medical_legal_signoff_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  updated_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT appointment_settings_medical_needs_signoff CHECK (
    NOT medical_enabled OR (medical_legal_signoff_at IS NOT NULL AND medical_legal_signoff_by IS NOT NULL)
  ),
  CONSTRAINT appointment_settings_reminders_order CHECK (reminder_short_minutes < reminder_long_minutes)
);

INSERT INTO public.appointment_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

COMMENT ON TABLE public.appointment_settings IS
  'One row (id = 1). Proposed defaults from the Part 8 document, editable by admin. medical_enabled defaults to false and cannot be true without a recorded legal sign-off. Medical booking is also limited to members who declare India.';

-- ---------------------------------------------------------------------------
-- record_retention_settings: one row per record type. Automatic deletion is OFF
-- and locked by a constraint. No deletion job exists.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.record_retention_settings (
  record_type text PRIMARY KEY
    CHECK (record_type IN (
      'appointment',
      'appointment_consent',
      'appointment_intake',
      'checkin_share',
      'restricted_note',
      'medical_record',
      'member_summary',
      'shared_resource',
      'followup',
      'feedback',
      'free_grant',
      'refund',
      'reminder_log',
      'restricted_read_audit'
    )),
  retention_days integer CHECK (retention_days IS NULL OR retention_days > 0),
  auto_delete_enabled boolean NOT NULL DEFAULT false,
  decided_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  decided_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT record_retention_settings_auto_delete_locked_off CHECK (auto_delete_enabled = false),
  CONSTRAINT record_retention_settings_decision_fields CHECK (
    retention_days IS NULL OR (decided_by IS NOT NULL AND decided_at IS NOT NULL)
  )
);

INSERT INTO public.record_retention_settings (record_type)
VALUES
  ('appointment'),
  ('appointment_consent'),
  ('appointment_intake'),
  ('checkin_share'),
  ('restricted_note'),
  ('medical_record'),
  ('member_summary'),
  ('shared_resource'),
  ('followup'),
  ('feedback'),
  ('free_grant'),
  ('refund'),
  ('reminder_log'),
  ('restricted_read_audit')
ON CONFLICT (record_type) DO NOTHING;

COMMENT ON TABLE public.record_retention_settings IS
  'Retention per record type (a legal decision, not yet made: retention_days NULL). auto_delete_enabled is locked to false by a CHECK constraint. Nothing is ever deleted automatically.';

-- ---------------------------------------------------------------------------
-- Triggers: updated_at, time zones, registered-practitioner rule, medical services.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.part08_touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.experts_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM public.part08_assert_timezone(NEW.timezone, 'experts.timezone');
  IF NEW.is_registered_practitioner AND NOT EXISTS (
    SELECT 1
    FROM public.expert_credentials c
    WHERE c.expert_id = NEW.id
      AND c.credential_kind = 'registration'
      AND c.verification_status = 'verified'
      AND (c.valid_until IS NULL OR c.valid_until >= current_date)
  ) THEN
    RAISE EXCEPTION 'experts_registered_practitioner_needs_verified_registration'
      USING ERRCODE = '23514';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS experts_guard ON public.experts;
CREATE TRIGGER experts_guard
  BEFORE INSERT OR UPDATE ON public.experts
  FOR EACH ROW EXECUTE FUNCTION public.experts_guard();

-- When a registration stops being verified, the practitioner flag drops with it.
CREATE OR REPLACE FUNCTION public.expert_credentials_sync_practitioner()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  target uuid := COALESCE(NEW.expert_id, OLD.expert_id);
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.expert_credentials c
    WHERE c.expert_id = target
      AND c.credential_kind = 'registration'
      AND c.verification_status = 'verified'
      AND (c.valid_until IS NULL OR c.valid_until >= current_date)
  ) THEN
    UPDATE public.experts
       SET is_registered_practitioner = false
     WHERE id = target
       AND is_registered_practitioner;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS expert_credentials_sync_practitioner ON public.expert_credentials;
CREATE TRIGGER expert_credentials_sync_practitioner
  AFTER UPDATE OR DELETE ON public.expert_credentials
  FOR EACH ROW EXECUTE FUNCTION public.expert_credentials_sync_practitioner();

DROP TRIGGER IF EXISTS expert_credentials_touch ON public.expert_credentials;
CREATE TRIGGER expert_credentials_touch
  BEFORE UPDATE ON public.expert_credentials
  FOR EACH ROW EXECUTE FUNCTION public.part08_touch_updated_at();

CREATE OR REPLACE FUNCTION public.expert_services_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.service_kind = 'medical' AND NOT EXISTS (
    SELECT 1 FROM public.experts e
    WHERE e.id = NEW.expert_id AND e.is_registered_practitioner
  ) THEN
    RAISE EXCEPTION 'expert_services_medical_needs_registered_practitioner'
      USING ERRCODE = '23514';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS expert_services_guard ON public.expert_services;
CREATE TRIGGER expert_services_guard
  BEFORE INSERT OR UPDATE ON public.expert_services
  FOR EACH ROW EXECUTE FUNCTION public.expert_services_guard();

CREATE OR REPLACE FUNCTION public.expert_availability_rules_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM public.part08_assert_timezone(NEW.timezone, 'expert_availability_rules.timezone');
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS expert_availability_rules_guard ON public.expert_availability_rules;
CREATE TRIGGER expert_availability_rules_guard
  BEFORE INSERT OR UPDATE ON public.expert_availability_rules
  FOR EACH ROW EXECUTE FUNCTION public.expert_availability_rules_guard();

DROP TRIGGER IF EXISTS expert_calendar_blocks_touch ON public.expert_calendar_blocks;
CREATE TRIGGER expert_calendar_blocks_touch
  BEFORE UPDATE ON public.expert_calendar_blocks
  FOR EACH ROW EXECUTE FUNCTION public.part08_touch_updated_at();

DROP TRIGGER IF EXISTS appointment_settings_touch ON public.appointment_settings;
CREATE TRIGGER appointment_settings_touch
  BEFORE UPDATE ON public.appointment_settings
  FOR EACH ROW EXECUTE FUNCTION public.part08_touch_updated_at();

DROP TRIGGER IF EXISTS record_retention_settings_touch ON public.record_retention_settings;
CREATE TRIGGER record_retention_settings_touch
  BEFORE UPDATE ON public.record_retention_settings
  FOR EACH ROW EXECUTE FUNCTION public.part08_touch_updated_at();

-- The settings rows can be changed but never removed.
CREATE OR REPLACE FUNCTION public.part08_refuse_delete()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'part08_row_cannot_be_deleted: %', TG_TABLE_NAME USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS appointment_settings_no_delete ON public.appointment_settings;
CREATE TRIGGER appointment_settings_no_delete
  BEFORE DELETE ON public.appointment_settings
  FOR EACH ROW EXECUTE FUNCTION public.part08_refuse_delete();

DROP TRIGGER IF EXISTS record_retention_settings_no_delete ON public.record_retention_settings;
CREATE TRIGGER record_retention_settings_no_delete
  BEFORE DELETE ON public.record_retention_settings
  FOR EACH ROW EXECUTE FUNCTION public.part08_refuse_delete();

-- ---------------------------------------------------------------------------
-- Row security: enabled and forced everywhere. Authenticated access only where a
-- policy names the owner; service_role for the API.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  t text;
  tables text[] := ARRAY[
    'experts',
    'expert_credentials',
    'expert_services',
    'expert_availability_rules',
    'expert_calendar_blocks',
    'appointment_settings',
    'record_retention_settings'
  ];
BEGIN
  FOREACH t IN ARRAY tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM authenticated', t);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
  END LOOP;
END $$;

-- Settings rows are never deleted (trigger above) and service_role gets no DELETE.
REVOKE DELETE ON TABLE public.appointment_settings FROM service_role;
REVOKE DELETE ON TABLE public.record_retention_settings FROM service_role;

GRANT SELECT ON TABLE public.experts TO authenticated;
GRANT SELECT ON TABLE public.expert_credentials TO authenticated;
GRANT SELECT ON TABLE public.expert_services TO authenticated;
GRANT SELECT ON TABLE public.expert_availability_rules TO authenticated;
GRANT SELECT ON TABLE public.expert_calendar_blocks TO authenticated;

DROP POLICY IF EXISTS experts_select_own ON public.experts;
CREATE POLICY experts_select_own ON public.experts
  FOR SELECT TO authenticated
  USING (user_id = public.current_user_id());

DROP POLICY IF EXISTS expert_credentials_select_own ON public.expert_credentials;
CREATE POLICY expert_credentials_select_own ON public.expert_credentials
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.experts e
    WHERE e.id = expert_credentials.expert_id AND e.user_id = public.current_user_id()
  ));

-- Members may read the active catalogue; an expert also sees their own inactive rows.
DROP POLICY IF EXISTS expert_services_select_active_or_own ON public.expert_services;
CREATE POLICY expert_services_select_active_or_own ON public.expert_services
  FOR SELECT TO authenticated
  USING (
    is_active
    OR EXISTS (
      SELECT 1 FROM public.experts e
      WHERE e.id = expert_services.expert_id AND e.user_id = public.current_user_id()
    )
  );

DROP POLICY IF EXISTS expert_availability_rules_select_own ON public.expert_availability_rules;
CREATE POLICY expert_availability_rules_select_own ON public.expert_availability_rules
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.experts e
    WHERE e.id = expert_availability_rules.expert_id AND e.user_id = public.current_user_id()
  ));

DROP POLICY IF EXISTS expert_calendar_blocks_select_own ON public.expert_calendar_blocks;
CREATE POLICY expert_calendar_blocks_select_own ON public.expert_calendar_blocks
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.experts e
    WHERE e.id = expert_calendar_blocks.expert_id AND e.user_id = public.current_user_id()
  ));

-- appointment_settings and record_retention_settings: no authenticated access (service_role only).
