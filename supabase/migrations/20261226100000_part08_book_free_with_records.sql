-- Part 08 migration — NOT APPLIED YET. Apply to csl-test only after review.
--
-- Part 08 Step 3: one free booking saved together with its consents and the
-- pre-session form, in a single transaction.
--
-- appointment_book_free (20261224100400) is left unchanged and is still called
-- inside this function. If the consents or the form cannot be saved, the whole
-- call fails and the booking is rolled back, so a confirmed booking can never
-- exist without its booking-terms and emergency-notice consents.
--
-- A repeated request key returns the same booking (outcome duplicate_request)
-- and does not write a second consent or form.
--
-- Execute rights: service_role only. The API passes the member id it took from
-- the session.

CREATE OR REPLACE FUNCTION public.appointment_book_free_with_records(
  p_member_user_id uuid,
  p_service_id uuid,
  p_starts_at timestamptz,
  p_member_timezone text,
  p_request_key text,
  p_member_country_code text,
  p_medical_declaration boolean,
  p_terms_accepted boolean,
  p_emergency_accepted boolean,
  p_copy_version text,
  p_preferred_language text,
  p_purpose_text text,
  p_experience_level text,
  p_safety_flags text[]
)
RETURNS TABLE (
  outcome text,
  appointment_id uuid,
  display_code text,
  appointment_status text,
  hold_expires_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  booked record;
  v_purpose text := NULLIF(btrim(COALESCE(p_purpose_text, '')), '');
  v_flags text[] := COALESCE(p_safety_flags, '{}'::text[]);
BEGIN
  IF NOT COALESCE(p_terms_accepted, false) OR NOT COALESCE(p_emergency_accepted, false) THEN
    RETURN QUERY SELECT 'consent_required'::text, NULL::uuid, NULL::text, NULL::text, NULL::timestamptz;
    RETURN;
  END IF;

  IF p_copy_version IS NULL OR p_copy_version !~ '^[a-z0-9][a-z0-9._-]{0,39}$' THEN
    RETURN QUERY SELECT 'invalid_request'::text, NULL::uuid, NULL::text, NULL::text, NULL::timestamptz;
    RETURN;
  END IF;

  IF p_preferred_language IS NULL OR p_preferred_language NOT IN ('en', 'hi') THEN
    RETURN QUERY SELECT 'intake_invalid'::text, NULL::uuid, NULL::text, NULL::text, NULL::timestamptz;
    RETURN;
  END IF;

  IF v_purpose IS NOT NULL AND (length(v_purpose) > 300 OR v_purpose ~ '<\s*[A-Za-z!/]') THEN
    RETURN QUERY SELECT 'intake_invalid'::text, NULL::uuid, NULL::text, NULL::text, NULL::timestamptz;
    RETURN;
  END IF;

  IF p_experience_level IS NOT NULL
     AND p_experience_level NOT IN ('none', 'beginner', 'regular', 'advanced') THEN
    RETURN QUERY SELECT 'intake_invalid'::text, NULL::uuid, NULL::text, NULL::text, NULL::timestamptz;
    RETURN;
  END IF;

  IF NOT (v_flags <@ ARRAY[
    'recent_injury_or_surgery',
    'pregnancy',
    'ongoing_medical_care',
    'prefer_to_discuss'
  ]::text[]) THEN
    RETURN QUERY SELECT 'intake_invalid'::text, NULL::uuid, NULL::text, NULL::text, NULL::timestamptz;
    RETURN;
  END IF;

  SELECT * INTO booked
    FROM public.appointment_book_free(
      p_member_user_id,
      p_service_id,
      p_starts_at,
      p_member_timezone,
      p_request_key,
      p_member_country_code,
      p_medical_declaration
    );

  IF booked.outcome = 'duplicate_request' THEN
    RETURN QUERY SELECT booked.outcome, booked.appointment_id, booked.display_code, booked.appointment_status, booked.hold_expires_at;
    RETURN;
  END IF;

  IF booked.outcome IS DISTINCT FROM 'confirmed' OR booked.appointment_id IS NULL THEN
    RETURN QUERY SELECT booked.outcome, booked.appointment_id, booked.display_code, booked.appointment_status, booked.hold_expires_at;
    RETURN;
  END IF;

  INSERT INTO public.appointment_consents (appointment_id, member_user_id, consent_kind, copy_version)
  VALUES
    (booked.appointment_id, p_member_user_id, 'booking_terms', p_copy_version),
    (booked.appointment_id, p_member_user_id, 'emergency_notice', p_copy_version);

  INSERT INTO public.appointment_intake (
    appointment_id, member_user_id, preferred_language, purpose_text, experience_level, safety_flags
  ) VALUES (
    booked.appointment_id, p_member_user_id, p_preferred_language, v_purpose, p_experience_level, v_flags
  );

  RETURN QUERY SELECT booked.outcome, booked.appointment_id, booked.display_code, booked.appointment_status, booked.hold_expires_at;
END;
$$;

COMMENT ON FUNCTION public.appointment_book_free_with_records(
  uuid, uuid, timestamptz, text, text, text, boolean, boolean, boolean, text, text, text, text, text[]
) IS
  'Books a free session and saves the booking-terms consent, the emergency-notice consent and the pre-session form in the same transaction. A repeated request key returns the existing booking.';

REVOKE ALL ON FUNCTION public.appointment_book_free_with_records(
  uuid, uuid, timestamptz, text, text, text, boolean, boolean, boolean, text, text, text, text, text[]
) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.appointment_book_free_with_records(
  uuid, uuid, timestamptz, text, text, text, boolean, boolean, boolean, text, text, text, text, text[]
) FROM anon;
REVOKE ALL ON FUNCTION public.appointment_book_free_with_records(
  uuid, uuid, timestamptz, text, text, text, boolean, boolean, boolean, text, text, text, text, text[]
) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.appointment_book_free_with_records(
  uuid, uuid, timestamptz, text, text, text, boolean, boolean, boolean, text, text, text, text, text[]
) TO service_role;
