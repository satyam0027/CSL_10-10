-- Part 08 migration — NOT APPLIED YET. Apply to csl-test only after review.
--
-- Part 08 Step 1e: booking functions, hold expiry, audited restricted reads,
-- account closure, and the closed-account guard on notifications.
--
-- All functions are SECURITY DEFINER and executable by service_role only. The API
-- passes the member or expert id it took from the session; the functions re-check
-- ownership themselves.
--
-- Concurrency: every booking takes an advisory lock per member and per expert for the
-- rest of its transaction, so two requests are handled one after the other. The unique
-- indexes and the exclusion constraint (20261224100100) refuse anything a race could
-- still produce, so correctness never depends on the locks alone.
--
-- Lock order (booking, payment confirmation, account closure): the member lock, then
-- expert locks sorted by lock key, then row locks. No function takes an advisory lock
-- while holding a row lock, and a row is changed only while its expert lock is held.
-- The 10-minute expiry job takes no advisory lock and skips locked rows.
--
-- Outcomes are returned as codes (never raised) so the API can map them to 409/422.

-- ---------------------------------------------------------------------------
-- Small helpers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.appointment_is_active(p_status text, p_hold_expires_at timestamptz)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT p_status = 'confirmed' OR (p_status = 'held' AND p_hold_expires_at > now());
$$;

COMMENT ON FUNCTION public.appointment_is_active(text, timestamptz) IS
  'True for confirmed rows and for held rows whose hold has not passed. Lists and the slot finder treat everything else as free.';

CREATE OR REPLACE FUNCTION public.appointment_expire_holds(p_expert_user_id uuid, p_member_user_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  n integer;
BEGIN
  IF p_expert_user_id IS NULL AND p_member_user_id IS NULL THEN
    -- The 10-minute job takes no advisory lock, so it must never wait for a row:
    -- rows another transaction holds are skipped and picked up on the next run.
    UPDATE public.expert_appointments a
       SET status = 'expired'
     WHERE a.id IN (
       SELECT h.id
         FROM public.expert_appointments h
        WHERE h.status = 'held'
          AND h.hold_expires_at <= now()
          FOR UPDATE SKIP LOCKED
     );
  ELSE
    -- Callers hold the advisory lock of every expert whose rows this touches.
    UPDATE public.expert_appointments a
       SET status = 'expired'
     WHERE a.status = 'held'
       AND a.hold_expires_at <= now()
       AND (a.expert_user_id = p_expert_user_id OR a.member_user_id = p_member_user_id);
  END IF;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$$;

COMMENT ON FUNCTION public.appointment_expire_holds(uuid, uuid) IS
  'Marks passed holds as expired: for one expert, one member, or (both NULL) everyone. Called inside every booking step (after its advisory locks) and by the 10-minute job (skips locked rows, never waits).';

-- A start is bookable only on the slot grid: in the rule's local time zone it has zero
-- seconds and (start - rule.start_local) is a whole multiple of (duration + buffer).
CREATE OR REPLACE FUNCTION public.appointment_slot_fits_availability(
  p_expert_id uuid,
  p_start timestamptz,
  p_end timestamptz,
  p_slot_kind text,
  p_duration_minutes integer,
  p_buffer_minutes integer
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT p_duration_minutes > 0
     AND p_buffer_minutes >= 0
     AND EXISTS (
    SELECT 1
    FROM public.expert_availability_rules r
    WHERE r.expert_id = p_expert_id
      AND r.is_active
      AND r.slot_kind IN (p_slot_kind, 'any')
      AND extract(isodow FROM (p_start AT TIME ZONE r.timezone)) = r.weekday
      AND (p_start AT TIME ZONE r.timezone)::date = (p_end AT TIME ZONE r.timezone)::date
      AND (p_start AT TIME ZONE r.timezone)::time >= r.start_local
      AND (p_end AT TIME ZONE r.timezone)::time <= r.end_local
      AND (r.valid_from IS NULL OR (p_start AT TIME ZONE r.timezone)::date >= r.valid_from)
      AND (r.valid_until IS NULL OR (p_start AT TIME ZONE r.timezone)::date <= r.valid_until)
      AND extract(second FROM (p_start AT TIME ZONE r.timezone)) = 0
      AND mod(
            extract(epoch FROM ((p_start AT TIME ZONE r.timezone)::time - r.start_local))::numeric,
            NULLIF((p_duration_minutes + p_buffer_minutes) * 60, 0)::numeric
          ) = 0
  );
$$;

-- Busy time for the slot finder. No member data: only ranges and where they come from.
CREATE OR REPLACE FUNCTION public.appointment_expert_busy(
  p_expert_user_id uuid,
  p_from timestamptz,
  p_to timestamptz
)
RETURNS TABLE (
  busy_from timestamptz,
  busy_to timestamptz,
  busy_source text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT lower(a.occupied), upper(a.occupied), 'booking'::text
  FROM public.expert_appointments a
  WHERE a.expert_user_id = p_expert_user_id
    AND a.occupied && tstzrange(p_from, p_to, '[)')
    AND public.appointment_is_active(a.status, a.hold_expires_at)
  UNION ALL
  SELECT lower(b.blocked), upper(b.blocked), 'block'::text
  FROM public.expert_calendar_blocks b
  JOIN public.experts e ON e.id = b.expert_id
  WHERE e.user_id = p_expert_user_id
    AND b.status IN ('requested', 'approved')
    AND b.blocked && tstzrange(p_from, p_to, '[)')
  ORDER BY 1;
$$;

-- ---------------------------------------------------------------------------
-- Booking (free confirms at once; paid becomes held with an expiry)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.appointment_book_internal(
  p_kind text,
  p_member_user_id uuid,
  p_service_id uuid,
  p_starts_at timestamptz,
  p_member_timezone text,
  p_request_key text,
  p_member_country_code text,
  p_medical_declaration boolean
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
#variable_conflict use_column
DECLARE
  cfg public.appointment_settings%ROWTYPE;
  svc record;
  prior record;
  v_country text := upper(NULLIF(btrim(COALESCE(p_member_country_code, '')), ''));
  v_end timestamptz;
  v_local_day date;
  v_seq integer;
  v_day_no integer;
  v_allowance integer;
  v_no_shows integer;
  v_grants integer;
  v_hold timestamptz;
  v_id uuid;
  v_code text;
  v_status text;
  v_constraint text;
  v_message text;
  v_lock_expert uuid;
BEGIN
  IF p_kind NOT IN ('free', 'paid')
     OR p_member_user_id IS NULL
     OR p_service_id IS NULL
     OR p_starts_at IS NULL
     OR p_member_timezone IS NULL
     OR p_request_key IS NULL
     OR p_request_key !~ '^[A-Za-z0-9_-]{16,80}$'
     OR (v_country IS NOT NULL AND v_country !~ '^[A-Z]{2}$') THEN
    RETURN QUERY SELECT 'invalid_request'::text, NULL::uuid, NULL::text, NULL::text, NULL::timestamptz;
    RETURN;
  END IF;

  BEGIN
    PERFORM public.part08_assert_timezone(p_member_timezone, 'member_timezone');
  EXCEPTION WHEN invalid_parameter_value THEN
    RETURN QUERY SELECT 'invalid_timezone'::text, NULL::uuid, NULL::text, NULL::text, NULL::timestamptz;
    RETURN;
  END;

  -- One request at a time per member (same key, double clicks, two tabs).
  PERFORM pg_advisory_xact_lock(hashtext('csl-appt-member:' || p_member_user_id::text));

  SELECT a.id, a.display_code, a.status, a.hold_expires_at
    INTO prior
    FROM public.expert_appointments a
   WHERE a.member_user_id = p_member_user_id
     AND a.request_key = p_request_key;
  IF FOUND THEN
    RETURN QUERY SELECT 'duplicate_request'::text, prior.id, prior.display_code, prior.status, prior.hold_expires_at;
    RETURN;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_member_user_id AND u.status = 'active') THEN
    RETURN QUERY SELECT 'member_unavailable'::text, NULL::uuid, NULL::text, NULL::text, NULL::timestamptz;
    RETURN;
  END IF;

  SELECT * INTO cfg FROM public.appointment_settings s WHERE s.id = 1;

  SELECT sv.id, sv.expert_id, sv.category, sv.service_kind, sv.is_free, sv.is_active,
         sv.duration_minutes, sv.buffer_minutes, sv.booking_window_days, sv.booking_cutoff_minutes,
         ex.user_id AS expert_user_id, ex.timezone AS expert_timezone, ex.status AS expert_status
    INTO svc
    FROM public.expert_services sv
    JOIN public.experts ex ON ex.id = sv.expert_id
   WHERE sv.id = p_service_id;

  IF NOT FOUND OR NOT svc.is_active OR svc.expert_status <> 'active' THEN
    RETURN QUERY SELECT 'service_unavailable'::text, NULL::uuid, NULL::text, NULL::text, NULL::timestamptz;
    RETURN;
  END IF;
  IF p_kind = 'free' AND NOT svc.is_free THEN
    RETURN QUERY SELECT 'service_not_free'::text, NULL::uuid, NULL::text, NULL::text, NULL::timestamptz;
    RETURN;
  END IF;
  IF p_kind = 'paid' AND svc.is_free THEN
    RETURN QUERY SELECT 'service_not_paid'::text, NULL::uuid, NULL::text, NULL::text, NULL::timestamptz;
    RETURN;
  END IF;
  IF svc.expert_user_id = p_member_user_id THEN
    RETURN QUERY SELECT 'invalid_request'::text, NULL::uuid, NULL::text, NULL::text, NULL::timestamptz;
    RETURN;
  END IF;
  IF svc.service_kind = 'medical'
     AND NOT public.appointment_medical_allowed(svc.expert_user_id, v_country, p_medical_declaration) THEN
    RETURN QUERY SELECT 'medical_unavailable'::text, NULL::uuid, NULL::text, NULL::text, NULL::timestamptz;
    RETURN;
  END IF;

  v_end := p_starts_at + make_interval(mins => svc.duration_minutes);

  IF p_starts_at < now() + make_interval(mins => COALESCE(svc.booking_cutoff_minutes, cfg.booking_cutoff_minutes))
     OR p_starts_at > now() + make_interval(days => COALESCE(svc.booking_window_days, cfg.booking_window_days)) THEN
    RETURN QUERY SELECT 'outside_booking_window'::text, NULL::uuid, NULL::text, NULL::text, NULL::timestamptz;
    RETURN;
  END IF;

  IF NOT public.appointment_slot_fits_availability(
       svc.expert_id, p_starts_at, v_end, p_kind, svc.duration_minutes, svc.buffer_minutes
     ) THEN
    RETURN QUERY SELECT 'outside_availability'::text, NULL::uuid, NULL::text, NULL::text, NULL::timestamptz;
    RETURN;
  END IF;

  -- One booking at a time per expert (overlap and the daily free limit). Lock order is
  -- the same in every function: member lock, then expert locks sorted by lock key, then
  -- rows. Releasing this member's passed holds changes rows of other experts too, so
  -- their locks are taken as well. The member lock stops new held rows appearing.
  FOR v_lock_expert IN
    SELECT e.uid
      FROM (
        SELECT svc.expert_user_id AS uid
        UNION
        SELECT a.expert_user_id
          FROM public.expert_appointments a
         WHERE a.member_user_id = p_member_user_id AND a.status = 'held'
      ) e
     ORDER BY hashtext('csl-appt-expert:' || e.uid::text)
  LOOP
    PERFORM pg_advisory_xact_lock(hashtext('csl-appt-expert:' || v_lock_expert::text));
  END LOOP;

  -- A constraint cannot see the clock: release passed holds before inserting.
  PERFORM public.appointment_expire_holds(svc.expert_user_id, p_member_user_id);

  IF p_kind = 'free' THEN
    IF cfg.repeat_no_show_block_days > 0
       AND (
         SELECT count(*) FROM public.expert_appointments a
         WHERE a.member_user_id = p_member_user_id AND a.is_free AND a.status = 'no_show'
       ) >= 2
       AND EXISTS (
         SELECT 1 FROM public.expert_appointments a
         WHERE a.member_user_id = p_member_user_id AND a.is_free AND a.status = 'no_show'
           AND a.no_show_at > now() - make_interval(days => cfg.repeat_no_show_block_days)
       ) THEN
      RETURN QUERY SELECT 'temporarily_restricted'::text, NULL::uuid, NULL::text, NULL::text, NULL::timestamptz;
      RETURN;
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.expert_appointments a
      WHERE a.member_user_id = p_member_user_id AND a.is_free AND a.status IN ('held', 'confirmed')
    ) THEN
      RETURN QUERY SELECT 'active_free_booking_exists'::text, NULL::uuid, NULL::text, NULL::text, NULL::timestamptz;
      RETURN;
    END IF;

    SELECT count(*) INTO v_no_shows
      FROM public.expert_appointments a
     WHERE a.member_user_id = p_member_user_id
       AND a.category = svc.category
       AND a.is_free
       AND a.status = 'no_show';

    SELECT count(*) INTO v_grants
      FROM public.appointment_free_grants g
     WHERE g.member_user_id = p_member_user_id
       AND g.category = svc.category
       AND g.revoked_at IS NULL;

    v_allowance := cfg.free_sessions_per_category
      + LEAST(v_no_shows, cfg.free_no_show_rebookings)
      + v_grants;

    SELECT min(g.n) INTO v_seq
      FROM generate_series(1, GREATEST(v_allowance, 0)) AS g(n)
     WHERE NOT EXISTS (
       SELECT 1 FROM public.expert_appointments a
       WHERE a.member_user_id = p_member_user_id
         AND a.category = svc.category
         AND a.is_free
         AND a.status IN ('confirmed', 'completed', 'no_show')
         AND a.free_quota_seq = g.n
     );
    IF v_seq IS NULL THEN
      RETURN QUERY SELECT 'free_quota_used'::text, NULL::uuid, NULL::text, NULL::text, NULL::timestamptz;
      RETURN;
    END IF;

    v_local_day := (p_starts_at AT TIME ZONE svc.expert_timezone)::date;
    SELECT min(g.n) INTO v_day_no
      FROM generate_series(1, GREATEST(cfg.free_daily_limit_per_expert, 0)) AS g(n)
     WHERE NOT EXISTS (
       SELECT 1 FROM public.expert_appointments a
       WHERE a.expert_user_id = svc.expert_user_id
         AND a.local_day = v_local_day
         AND a.is_free
         AND a.status IN ('confirmed', 'completed', 'no_show')
         AND a.free_day_no = g.n
     );
    IF v_day_no IS NULL THEN
      RETURN QUERY SELECT 'daily_free_limit_reached'::text, NULL::uuid, NULL::text, NULL::text, NULL::timestamptz;
      RETURN;
    END IF;
    v_status := 'confirmed';
  ELSE
    IF EXISTS (
      SELECT 1 FROM public.expert_appointments a
      WHERE a.member_user_id = p_member_user_id AND a.status = 'held'
    ) THEN
      RETURN QUERY SELECT 'active_hold_exists'::text, NULL::uuid, NULL::text, NULL::text, NULL::timestamptz;
      RETURN;
    END IF;
    v_hold := now() + make_interval(mins => cfg.hold_minutes);
    v_status := 'held';
  END IF;

  BEGIN
    INSERT INTO public.expert_appointments AS a (
      member_user_id, expert_user_id, service_id, status,
      scheduled_start, scheduled_end, timezone, member_timezone,
      request_key, free_quota_seq, free_day_no, local_day,
      hold_expires_at, member_country_code, medical_declaration_at, confirmed_at
    ) VALUES (
      p_member_user_id, svc.expert_user_id, svc.id, v_status,
      p_starts_at, v_end, p_member_timezone, p_member_timezone,
      p_request_key, v_seq, v_day_no, v_local_day,
      v_hold, v_country,
      CASE WHEN COALESCE(p_medical_declaration, false) THEN now() END,
      CASE WHEN v_status = 'confirmed' THEN now() END
    )
    RETURNING a.id, a.display_code INTO v_id, v_code;
  EXCEPTION
    WHEN exclusion_violation THEN
      RETURN QUERY SELECT 'slot_taken'::text, NULL::uuid, NULL::text, NULL::text, NULL::timestamptz;
      RETURN;
    WHEN unique_violation THEN
      GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
      RETURN QUERY SELECT
        (CASE v_constraint
          WHEN 'expert_appointments_free_quota_seq_uidx' THEN 'free_quota_used'
          WHEN 'expert_appointments_free_day_no_uidx' THEN 'daily_free_limit_reached'
          WHEN 'expert_appointments_one_active_free_uidx' THEN 'active_free_booking_exists'
          WHEN 'expert_appointments_one_hold_uidx' THEN 'active_hold_exists'
          WHEN 'expert_appointments_member_request_key_uidx' THEN 'duplicate_request'
          ELSE 'conflict'
        END)::text,
        NULL::uuid, NULL::text, NULL::text, NULL::timestamptz;
      RETURN;
    WHEN raise_exception THEN
      GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT;
      IF v_message = 'appointment_expert_unavailable' THEN
        RETURN QUERY SELECT 'expert_unavailable'::text, NULL::uuid, NULL::text, NULL::text, NULL::timestamptz;
      ELSIF v_message = 'appointment_medical_unavailable' THEN
        RETURN QUERY SELECT 'medical_unavailable'::text, NULL::uuid, NULL::text, NULL::text, NULL::timestamptz;
      ELSIF v_message = 'appointment_service_unavailable' THEN
        RETURN QUERY SELECT 'service_unavailable'::text, NULL::uuid, NULL::text, NULL::text, NULL::timestamptz;
      ELSE
        RAISE;
      END IF;
      RETURN;
  END;

  RETURN QUERY SELECT v_status, v_id, v_code, v_status, v_hold;
END;
$$;

CREATE OR REPLACE FUNCTION public.appointment_book_free(
  p_member_user_id uuid,
  p_service_id uuid,
  p_starts_at timestamptz,
  p_member_timezone text,
  p_request_key text,
  p_member_country_code text,
  p_medical_declaration boolean
)
RETURNS TABLE (
  outcome text,
  appointment_id uuid,
  display_code text,
  appointment_status text,
  hold_expires_at timestamptz
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT * FROM public.appointment_book_internal(
    'free', p_member_user_id, p_service_id, p_starts_at, p_member_timezone,
    p_request_key, p_member_country_code, p_medical_declaration
  );
$$;

CREATE OR REPLACE FUNCTION public.appointment_hold_paid(
  p_member_user_id uuid,
  p_service_id uuid,
  p_starts_at timestamptz,
  p_member_timezone text,
  p_request_key text,
  p_member_country_code text,
  p_medical_declaration boolean
)
RETURNS TABLE (
  outcome text,
  appointment_id uuid,
  display_code text,
  appointment_status text,
  hold_expires_at timestamptz
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT * FROM public.appointment_book_internal(
    'paid', p_member_user_id, p_service_id, p_starts_at, p_member_timezone,
    p_request_key, p_member_country_code, p_medical_declaration
  );
$$;

-- ---------------------------------------------------------------------------
-- Refund record + safe notification (no health details, no amounts, no names).
-- DRAFT COPY (needs Sarvesh's and legal approval): the two notification texts below.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.appointment_open_refund(
  p_appointment_id uuid,
  p_order_id uuid,
  p_reason text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_id uuid;
  v_member uuid;
BEGIN
  INSERT INTO public.appointment_refunds (appointment_id, order_id, member_user_id, amount_minor, currency, reason_code)
  SELECT p_appointment_id, o.id, o.user_id, o.amount_minor, 'INR', p_reason
    FROM public.orders_payments o
   WHERE o.id = p_order_id
  ON CONFLICT (order_id) WHERE order_id IS NOT NULL AND status <> 'rejected' DO NOTHING
  RETURNING id, member_user_id INTO v_id, v_member;

  IF v_id IS NULL THEN
    SELECT r.id INTO v_id
      FROM public.appointment_refunds r
     WHERE r.order_id = p_order_id AND r.status <> 'rejected';
    RETURN v_id;
  END IF;

  IF EXISTS (SELECT 1 FROM public.users u WHERE u.id = v_member AND u.status <> 'closed') THEN
    INSERT INTO public.notifications (user_id, channel, title, body, status, related_kind, related_id, metadata)
    VALUES (
      v_member,
      'in_app',
      CASE WHEN p_reason = 'late_payment_slot_taken'
        THEN 'Your booking needs a new time'
        ELSE 'About your payment'
      END,
      CASE WHEN p_reason = 'late_payment_slot_taken'
        THEN 'We received your payment, but the time you chose is no longer free. Open My Appointments to choose another time or ask for a refund.'
        ELSE 'We received a payment we could not use for a booking. A refund has been opened. Open My Appointments for details.'
      END,
      'unread',
      'appointment',
      p_appointment_id,
      jsonb_build_object('purpose', 'appointment_refund_needed', 'safe_copy', true, 'draft_copy', true)
    );
  END IF;

  RETURN v_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- Payment confirmation. Call ONLY after the server has verified the payment and the
-- order is marked paid. Every paid order ends with an outcome: confirmed, confirmed
-- late, late_payment (+ refund record), or refund_needed. A second booking for the
-- same slot is never confirmed: the exclusion constraint refuses it.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.appointment_confirm_payment(
  p_appointment_id uuid,
  p_order_id uuid
)
RETURNS TABLE (
  outcome text,
  appointment_id uuid,
  appointment_status text,
  refund_id uuid
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  appt record;
  ord record;
  v_refund uuid;
  v_message text;
  v_was_held_in_time boolean;
  v_member uuid;
  v_expert uuid;
BEGIN
  IF p_appointment_id IS NULL OR p_order_id IS NULL THEN
    RETURN QUERY SELECT 'invalid_request'::text, NULL::uuid, NULL::text, NULL::uuid;
    RETURN;
  END IF;

  -- Same lock order as booking: member lock, then expert lock, then rows. Who the
  -- appointment belongs to is read without a lock first (both ids are locked by the
  -- guard trigger and can never change).
  SELECT x.member_user_id, x.expert_user_id INTO v_member, v_expert
    FROM public.expert_appointments x
   WHERE x.id = p_appointment_id;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'not_found'::text, NULL::uuid, NULL::text, NULL::uuid;
    RETURN;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('csl-appt-member:' || v_member::text));
  PERFORM pg_advisory_xact_lock(hashtext('csl-appt-expert:' || v_expert::text));

  SELECT * INTO appt FROM public.expert_appointments x WHERE x.id = p_appointment_id FOR UPDATE;
  SELECT * INTO ord FROM public.orders_payments y WHERE y.id = p_order_id FOR UPDATE;
  IF NOT FOUND
     OR ord.appointment_id IS DISTINCT FROM appt.id
     OR ord.user_id <> appt.member_user_id
     OR appt.is_free THEN
    RETURN QUERY SELECT 'order_mismatch'::text, appt.id, appt.status, NULL::uuid;
    RETURN;
  END IF;
  IF ord.status <> 'paid' THEN
    RETURN QUERY SELECT 'order_not_paid'::text, appt.id, appt.status, NULL::uuid;
    RETURN;
  END IF;

  IF appt.status = 'confirmed' AND appt.order_id = ord.id THEN
    RETURN QUERY SELECT 'already_confirmed'::text, appt.id, appt.status, NULL::uuid;
    RETURN;
  END IF;

  IF appt.status = 'late_payment' THEN
    v_refund := public.appointment_open_refund(appt.id, ord.id, 'late_payment_slot_taken');
    RETURN QUERY SELECT 'late_payment'::text, appt.id, appt.status, v_refund;
    RETURN;
  END IF;

  IF appt.status IN ('confirmed', 'completed', 'no_show', 'rescheduled') THEN
    v_refund := public.appointment_open_refund(appt.id, ord.id, 'duplicate_payment');
    RETURN QUERY SELECT 'refund_needed'::text, appt.id, appt.status, v_refund;
    RETURN;
  END IF;

  IF appt.status NOT IN ('held', 'expired') THEN
    v_refund := public.appointment_open_refund(appt.id, ord.id, 'payment_after_cancel');
    RETURN QUERY SELECT 'refund_needed'::text, appt.id, appt.status, v_refund;
    RETURN;
  END IF;

  v_was_held_in_time := appt.status = 'held' AND appt.hold_expires_at > now();

  IF appt.status = 'held' AND NOT v_was_held_in_time THEN
    UPDATE public.expert_appointments x SET status = 'expired' WHERE x.id = appt.id;
    appt.status := 'expired';
  END IF;

  IF appt.status = 'expired' THEN
    PERFORM public.appointment_expire_holds(appt.expert_user_id, NULL);
  END IF;

  BEGIN
    UPDATE public.expert_appointments x
       SET status = 'confirmed', order_id = ord.id, confirmed_at = now()
     WHERE x.id = appt.id;
    RETURN QUERY SELECT
      (CASE WHEN v_was_held_in_time THEN 'confirmed' ELSE 'confirmed_late' END)::text,
      appt.id, 'confirmed'::text, NULL::uuid;
    RETURN;
  EXCEPTION
    WHEN exclusion_violation OR raise_exception THEN
      GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT;
      IF SQLSTATE = 'P0001' AND v_message NOT IN (
        'appointment_expert_unavailable', 'appointment_service_unavailable', 'appointment_medical_unavailable'
      ) THEN
        RAISE;
      END IF;
  END;

  -- The slot is gone (or the expert or service is no longer available).
  IF appt.status = 'held' THEN
    UPDATE public.expert_appointments x SET status = 'expired' WHERE x.id = appt.id;
  END IF;
  UPDATE public.expert_appointments x
     SET status = 'late_payment', order_id = ord.id
   WHERE x.id = appt.id;
  v_refund := public.appointment_open_refund(appt.id, ord.id, 'late_payment_slot_taken');
  RETURN QUERY SELECT 'late_payment'::text, appt.id, 'late_payment'::text, v_refund;
END;
$$;

-- ---------------------------------------------------------------------------
-- Audited restricted reads. The audit row says who read which record and when,
-- never the content. Nothing is returned (and nothing logged) unless the reader is
-- the assigned expert with an active expert profile.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.appointment_audit_read(
  p_actor_user_id uuid,
  p_appointment_id uuid,
  p_resource_type text,
  p_resource_id uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_member uuid;
  v_id uuid;
BEGIN
  IF p_resource_type NOT IN ('restricted_expert_records', 'appointment_intake', 'appointment_checkin_shares') THEN
    RAISE EXCEPTION 'appointment_audit_unknown_resource' USING ERRCODE = '22023';
  END IF;
  SELECT a.member_user_id INTO v_member
    FROM public.expert_appointments a
   WHERE a.id = p_appointment_id
     AND a.expert_user_id = p_actor_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'appointment_audit_not_assigned' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.audit_logs (actor_user_id, subject_user_id, action, resource_type, resource_id, details)
  VALUES (
    p_actor_user_id,
    v_member,
    'expert_restricted_read',
    p_resource_type,
    p_resource_id,
    jsonb_build_object('appointment_id', p_appointment_id)
  )
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.appointment_expert_may_read(p_expert_user_id uuid, p_appointment_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.expert_appointments a
    JOIN public.experts e ON e.user_id = a.expert_user_id
    WHERE a.id = p_appointment_id
      AND a.expert_user_id = p_expert_user_id
      AND e.status = 'active'
  );
$$;

CREATE OR REPLACE FUNCTION public.expert_read_notes(p_expert_user_id uuid, p_appointment_id uuid)
RETURNS TABLE (
  record_id uuid,
  record_kind text,
  body jsonb,
  created_at timestamptz,
  updated_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  r record;
BEGIN
  IF NOT public.appointment_expert_may_read(p_expert_user_id, p_appointment_id) THEN
    RETURN;
  END IF;
  FOR r IN
    SELECT x.id, x.record_kind, x.body, x.created_at, x.updated_at
      FROM public.restricted_expert_records x
     WHERE x.appointment_id = p_appointment_id
       AND x.expert_user_id = p_expert_user_id
     ORDER BY x.created_at
  LOOP
    PERFORM public.appointment_audit_read(p_expert_user_id, p_appointment_id, 'restricted_expert_records', r.id);
    record_id := r.id;
    record_kind := r.record_kind;
    body := r.body;
    created_at := r.created_at;
    updated_at := r.updated_at;
    RETURN NEXT;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.expert_read_intake(p_expert_user_id uuid, p_appointment_id uuid)
RETURNS TABLE (
  intake_id uuid,
  preferred_language text,
  purpose_text text,
  experience_level text,
  safety_flags text[],
  medical_intake jsonb,
  created_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  r record;
BEGIN
  IF NOT public.appointment_expert_may_read(p_expert_user_id, p_appointment_id) THEN
    RETURN;
  END IF;
  SELECT i.id, i.preferred_language, i.purpose_text, i.experience_level, i.safety_flags, i.medical_intake, i.created_at
    INTO r
    FROM public.appointment_intake i
   WHERE i.appointment_id = p_appointment_id;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  PERFORM public.appointment_audit_read(p_expert_user_id, p_appointment_id, 'appointment_intake', r.id);
  intake_id := r.id;
  preferred_language := r.preferred_language;
  purpose_text := r.purpose_text;
  experience_level := r.experience_level;
  safety_flags := r.safety_flags;
  medical_intake := r.medical_intake;
  created_at := r.created_at;
  RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION public.expert_read_checkin_share(p_expert_user_id uuid, p_appointment_id uuid)
RETURNS TABLE (
  share_id uuid,
  areas jsonb,
  first_area text,
  completed_on date,
  shared_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  r record;
BEGIN
  IF NOT public.appointment_expert_may_read(p_expert_user_id, p_appointment_id) THEN
    RETURN;
  END IF;
  SELECT s.id, s.areas, s.first_area, s.completed_on, s.shared_at
    INTO r
    FROM public.appointment_checkin_shares s
   WHERE s.appointment_id = p_appointment_id
     AND s.withdrawn_at IS NULL
     AND EXISTS (
       SELECT 1 FROM public.appointment_consents c
       WHERE c.appointment_id = s.appointment_id
         AND c.consent_kind = 'checkin_share'
         AND c.withdrawn_at IS NULL
     );
  IF NOT FOUND THEN
    RETURN;
  END IF;
  PERFORM public.appointment_audit_read(p_expert_user_id, p_appointment_id, 'appointment_checkin_shares', r.id);
  share_id := r.id;
  areas := r.areas;
  first_area := r.first_area;
  completed_on := r.completed_on;
  shared_at := r.shared_at;
  RETURN NEXT;
END;
$$;

-- The member's own copies (no audit: own data).
CREATE OR REPLACE FUNCTION public.member_read_intake(p_member_user_id uuid, p_appointment_id uuid)
RETURNS TABLE (
  intake_id uuid,
  preferred_language text,
  purpose_text text,
  experience_level text,
  safety_flags text[],
  created_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT i.id, i.preferred_language, i.purpose_text, i.experience_level, i.safety_flags, i.created_at
  FROM public.appointment_intake i
  JOIN public.expert_appointments a ON a.id = i.appointment_id
  WHERE i.appointment_id = p_appointment_id
    AND a.member_user_id = p_member_user_id
    AND i.member_user_id = p_member_user_id;
$$;

CREATE OR REPLACE FUNCTION public.member_read_checkin_share(p_member_user_id uuid, p_appointment_id uuid)
RETURNS TABLE (
  share_id uuid,
  areas jsonb,
  first_area text,
  completed_on date,
  shared_at timestamptz,
  withdrawn_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT s.id, s.areas, s.first_area, s.completed_on, s.shared_at, s.withdrawn_at
  FROM public.appointment_checkin_shares s
  JOIN public.expert_appointments a ON a.id = s.appointment_id
  WHERE s.appointment_id = p_appointment_id
    AND a.member_user_id = p_member_user_id
    AND s.member_user_id = p_member_user_id
  ORDER BY s.shared_at DESC;
$$;

-- ---------------------------------------------------------------------------
-- Account closure: future bookings are cancelled; paid ones get a refund record.
-- Called after users.status = 'closed', so no notification is created.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.appointment_close_account(p_user_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  r record;
  n integer := 0;
  v_lock_expert uuid;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN 0;
  END IF;

  -- Same lock order as booking: member lock, then expert locks sorted by lock key,
  -- then rows. While the member lock is held no new booking for this member appears.
  PERFORM pg_advisory_xact_lock(hashtext('csl-appt-member:' || p_user_id::text));
  FOR v_lock_expert IN
    SELECT e.uid
      FROM (
        SELECT DISTINCT a.expert_user_id AS uid
          FROM public.expert_appointments a
         WHERE a.member_user_id = p_user_id
           AND (a.status = 'held' OR (a.status = 'confirmed' AND a.scheduled_start > now()))
      ) e
     ORDER BY hashtext('csl-appt-expert:' || e.uid::text)
  LOOP
    PERFORM pg_advisory_xact_lock(hashtext('csl-appt-expert:' || v_lock_expert::text));
  END LOOP;

  FOR r IN
    SELECT a.id, a.status, a.is_free, a.order_id
      FROM public.expert_appointments a
     WHERE a.member_user_id = p_user_id
       AND (a.status = 'held' OR (a.status = 'confirmed' AND a.scheduled_start > now()))
     FOR UPDATE
  LOOP
    UPDATE public.expert_appointments x
       SET status = 'cancelled',
           cancelled_at = now(),
           cancelled_by_kind = 'system',
           cancel_reason_code = 'account_closed'
     WHERE x.id = r.id;
    IF NOT r.is_free AND r.order_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.orders_payments o WHERE o.id = r.order_id AND o.status = 'paid'
    ) THEN
      PERFORM public.appointment_open_refund(r.id, r.order_id, 'account_closed');
    END IF;
    n := n + 1;
  END LOOP;
  RETURN n;
END;
$$;

-- ---------------------------------------------------------------------------
-- A closed account never receives a notification (backstop for the service check).
-- The insert is skipped silently, so no flow can fail because of it.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.notifications_refuse_closed_account()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.users u WHERE u.id = NEW.user_id AND u.status = 'closed') THEN
    RETURN NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS notifications_refuse_closed_account ON public.notifications;
CREATE TRIGGER notifications_refuse_closed_account
  BEFORE INSERT ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION public.notifications_refuse_closed_account();

-- ---------------------------------------------------------------------------
-- Execute rights: service_role only.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  sig text;
  sigs text[] := ARRAY[
    'public.appointment_is_active(text, timestamptz)',
    'public.appointment_expire_holds(uuid, uuid)',
    'public.appointment_slot_fits_availability(uuid, timestamptz, timestamptz, text, integer, integer)',
    'public.appointment_expert_busy(uuid, timestamptz, timestamptz)',
    'public.appointment_book_internal(text, uuid, uuid, timestamptz, text, text, text, boolean)',
    'public.appointment_book_free(uuid, uuid, timestamptz, text, text, text, boolean)',
    'public.appointment_hold_paid(uuid, uuid, timestamptz, text, text, text, boolean)',
    'public.appointment_open_refund(uuid, uuid, text)',
    'public.appointment_confirm_payment(uuid, uuid)',
    'public.appointment_audit_read(uuid, uuid, text, uuid)',
    'public.appointment_expert_may_read(uuid, uuid)',
    'public.expert_read_notes(uuid, uuid)',
    'public.expert_read_intake(uuid, uuid)',
    'public.expert_read_checkin_share(uuid, uuid)',
    'public.member_read_intake(uuid, uuid)',
    'public.member_read_checkin_share(uuid, uuid)',
    'public.appointment_close_account(uuid)'
  ];
BEGIN
  FOREACH sig IN ARRAY sigs LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', sig);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM anon', sig);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM authenticated', sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', sig);
  END LOOP;
END $$;

-- Trigger functions are never called directly.
DO $$
DECLARE
  sig text;
  sigs text[] := ARRAY[
    'public.part08_touch_updated_at()',
    'public.experts_guard()',
    'public.expert_credentials_sync_practitioner()',
    'public.expert_services_guard()',
    'public.expert_availability_rules_guard()',
    'public.part08_refuse_delete()',
    'public.expert_appointments_guard()',
    'public.restricted_expert_records_guard()',
    'public.part08_check_appointment_party()',
    'public.appointment_intake_guard()',
    'public.appointment_checkin_shares_guard()',
    'public.appointment_shared_resources_guard()',
    'public.appointment_feedback_guard()',
    'public.notifications_refuse_closed_account()'
  ];
BEGIN
  FOREACH sig IN ARRAY sigs LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', sig);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM anon', sig);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM authenticated', sig);
  END LOOP;
END $$;
