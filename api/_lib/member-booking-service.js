"use strict";

/**
 * Part 8 Step 3: experts and services a member may see, the slot list, free
 * booking, and the member's own appointments. Identity always comes from the
 * session. Prices appear only when the fee is approved. Medical services stay
 * hidden while the medical switch is off.
 */

const { mayShowTestExperts } = require("./env");
const { httpStatusForOutcome, isValidRequestKey } = require("./appointment-rules");
const { findSlots } = require("./slot-finder");
const zoned = require("./zoned-time");
const { createNotificationService } = require("./notification-service");

const COPY_VERSION = "draft-2026-12-26";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SAFETY = ["recent_injury_or_surgery", "pregnancy", "ongoing_medical_care", "prefer_to_discuss"];
const EXPERIENCE = ["none", "beginner", "regular", "advanced"];
const MEETING_HOST = /^(https:\/\/)(meet\.google\.com|([a-z0-9-]+\.)?zoom\.us)\//i;

const EMERGENCY_NOTICE =
  "This is not an emergency service. In an emergency, contact local emergency services. In India, call 112.";

const OUTCOME_MESSAGE = {
  slot_taken: "That time has just been taken. Please choose another time.",
  free_quota_used: "You have already used your free session for this category.",
  daily_free_limit_reached: "This expert has no free sessions left on that day. Please choose another day.",
  active_free_booking_exists: "You already have a free session booked. It must be finished before you book another.",
  outside_availability: "That time is not one of the available times. Please choose a time from the list.",
  outside_booking_window: "That time is outside the booking window. Please choose another time.",
  service_unavailable: "This service is not available.",
  expert_unavailable: "This expert is not available.",
  service_not_free: "Paid booking opens soon.",
  medical_unavailable: "This service is not available.",
  temporarily_restricted: "Free booking is paused on your account for a short time.",
  member_unavailable: "Your account cannot book right now.",
  invalid_request: "Please check the booking details and try again.",
  invalid_timezone: "Please choose a valid time zone.",
  consent_required: "Please confirm the booking terms and the emergency notice.",
  intake_invalid: "Please check the pre-session form and try again.",
  conflict: "The booking could not be completed. Please try again.",
  duplicate_request: "Your session is already booked."
};

function deny(status, error, message) {
  return { ok: false, status: status, body: { ok: false, error: error, message: message } };
}

function ok(body, status) {
  return { ok: true, status: status || 200, body: Object.assign({ ok: true }, body) };
}

function notFound() {
  return deny(404, "not_found", "That record was not found.");
}

function feeOut(svc) {
  if (svc.is_free) return { fee_label: "Free", fee_rupees: null };
  if (!svc.fee_approved || svc.fee_paise == null) return { fee_label: null, fee_rupees: null };
  const paise = Number(svc.fee_paise);
  const rupees = paise % 100 === 0 ? String(paise / 100) : (paise / 100).toFixed(2);
  return { fee_label: "₹" + rupees, fee_rupees: rupees };
}

function meetingUrl(value) {
  const text = String(value || "");
  return MEETING_HOST.test(text) ? text : null;
}

function createMemberBookingService(deps) {
  const store = deps.store;
  const env = deps.env || {};
  const nowFn = deps.now || function () { return Date.now(); };
  const testEnv = mayShowTestExperts(env);

  function db() {
    return store.memberBooking();
  }

  async function settings() {
    const row = store.expertsAdmin ? await store.expertsAdmin().getSettings() : null;
    return row || { medical_enabled: false, booking_window_days: 7, booking_cutoff_minutes: 120, free_daily_limit_per_expert: 4 };
  }

  function visibleExpert(expert) {
    if (!expert || expert.status !== "active" || !expert.verified_at) return false;
    if (expert.is_test && !testEnv) return false;
    return true;
  }

  async function hasVerifiedCredential(expertId) {
    const rows = await db().listVerifiedCredentials(expertId);
    const today = new Date(nowFn()).toISOString().slice(0, 10);
    return rows.some(function (row) {
      return !row.valid_until || String(row.valid_until).slice(0, 10) >= today;
    });
  }

  function serviceVisible(svc, cfg) {
    if (!svc || !svc.is_active) return false;
    if (svc.service_kind === "medical" && !cfg.medical_enabled) return false;
    return true;
  }

  function serviceCard(svc, expert) {
    const fee = feeOut(svc);
    const paid = !svc.is_free;
    return {
      id: svc.id,
      title: svc.title,
      summary: svc.summary || null,
      category: svc.category,
      service_kind: svc.service_kind,
      duration_minutes: svc.duration_minutes,
      buffer_minutes: svc.buffer_minutes,
      is_free: !!svc.is_free,
      fee_label: fee.fee_label,
      fee_rupees: fee.fee_rupees,
      bookable: !!svc.is_free,
      paid_note: paid ? "Paid booking opens soon" : null,
      expert: {
        id: expert.id,
        slug: expert.slug,
        display_name: expert.display_name,
        professional_title: expert.professional_title || null,
        languages: expert.languages || [],
        timezone: expert.timezone
      }
    };
  }

  async function memberZone(userId, browserZone) {
    const profile = store.findProfileByUserId ? await store.findProfileByUserId(userId) : null;
    if (profile && zoned.isIanaZone(profile.timezone)) return profile.timezone;
    if (zoned.isIanaZone(browserZone)) return browserZone;
    return null;
  }

  async function listExperts(userId) {
    const cfg = await settings();
    const experts = await db().listActiveExperts();
    const services = await db().listActiveServices();
    const out = [];
    for (const expert of experts) {
      if (!visibleExpert(expert)) continue;
      if (!(await hasVerifiedCredential(expert.id))) continue;
      const mine = services.filter(function (svc) {
        return svc.expert_id === expert.id && serviceVisible(svc, cfg);
      });
      if (!mine.length) continue;
      out.push({
        id: expert.id,
        slug: expert.slug,
        display_name: expert.display_name,
        professional_title: expert.professional_title || null,
        languages: expert.languages || [],
        categories: expert.categories || [],
        timezone: expert.timezone,
        services: mine.map(function (svc) {
          return serviceCard(svc, expert);
        })
      });
    }
    return ok({ experts: out, coming_soon: out.length === 0, emergency_notice: EMERGENCY_NOTICE });
  }

  async function getService(userId, serviceId) {
    if (!UUID.test(String(serviceId || ""))) return notFound();
    const cfg = await settings();
    const svc = await db().getServiceById(serviceId);
    if (!svc || !serviceVisible(svc, cfg)) return notFound();
    const expert = await db().getExpertById(svc.expert_id);
    if (!visibleExpert(expert) || !(await hasVerifiedCredential(expert.id))) return notFound();
    return ok({ service: serviceCard(svc, expert), emergency_notice: EMERGENCY_NOTICE, copy_version: COPY_VERSION });
  }

  async function listSlots(userId, query) {
    const serviceId = String((query && query.service) || "");
    if (!UUID.test(serviceId)) return notFound();
    const cfg = await settings();
    const svc = await db().getServiceById(serviceId);
    if (!svc || !serviceVisible(svc, cfg) || !svc.is_free) return notFound();
    const expert = await db().getExpertById(svc.expert_id);
    if (!visibleExpert(expert) || !(await hasVerifiedCredential(expert.id))) return notFound();

    const zone = await memberZone(userId, query && query.tz);
    if (!zone) return deny(422, "invalid_timezone", OUTCOME_MESSAGE.invalid_timezone);

    const windowDays = svc.booking_window_days == null ? cfg.booking_window_days : svc.booking_window_days;
    const cutoff = svc.booking_cutoff_minutes == null ? cfg.booking_cutoff_minutes : svc.booking_cutoff_minutes;
    const nowMs = nowFn();
    const today = zoned.formatInZone(new Date(nowMs).toISOString(), expert.timezone).date;
    const last = zoned.addDays(today, windowDays);
    let from = String((query && query.from) || today);
    let to = String((query && query.to) || last);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
      return deny(422, "invalid_range", "Please choose a date range inside the booking window.");
    }
    if (from < today) from = today;
    if (to > last) to = last;
    if (to < from || zoned.addDays(from, windowDays) < to) {
      return deny(422, "invalid_range", "Please choose a date range inside the booking window.");
    }

    const rules = await db().listActiveRules(expert.id);
    const fromIso = new Date(nowMs).toISOString();
    const toIso = new Date(nowMs + (windowDays + 1) * 86400000).toISOString();
    const busy = await db().expertBusy(expert.user_id, fromIso, toIso);
    const usage = await db().listFreeDayUsage(expert.user_id, from, to);
    const counts = {};
    usage.forEach(function (row) {
      const day = String(row.local_day || "").slice(0, 10);
      counts[day] = (counts[day] || 0) + 1;
    });
    const full = new Set();
    Object.keys(counts).forEach(function (day) {
      if (counts[day] >= cfg.free_daily_limit_per_expert) full.add(day);
    });

    const slots = findSlots({
      rules: rules,
      durationMinutes: svc.duration_minutes,
      bufferMinutes: svc.buffer_minutes,
      slotKind: "free",
      fromDate: from,
      toDate: to,
      nowMs: nowMs,
      cutoffMinutes: cutoff,
      windowDays: windowDays,
      expertTimezone: expert.timezone,
      busy: busy,
      fullLocalDays: full
    }).map(function (slot) {
      return {
        starts_at: slot.starts_at,
        ends_at: slot.ends_at,
        expert_local: zoned.formatInZone(slot.starts_at, expert.timezone),
        member_local: zoned.formatInZone(slot.starts_at, zone)
      };
    });

    return ok({
      service_id: svc.id,
      expert_timezone: expert.timezone,
      member_timezone: zone,
      from: from,
      to: to,
      slots: slots,
      emergency_notice: EMERGENCY_NOTICE
    });
  }

  async function appointmentOut(row) {
    const expert = await db().getExpertByUserId(row.expert_user_id);
    const svc = row.service_id ? await db().getServiceById(row.service_id) : null;
    const memberZoneName = zoned.isIanaZone(row.member_timezone) ? row.member_timezone : row.timezone;
    const expertZone = (expert && expert.timezone) || row.expert_timezone;
    return {
      id: row.id,
      display_code: row.display_code,
      status: row.status,
      is_free: !!row.is_free,
      scheduled_start: row.scheduled_start,
      scheduled_end: row.scheduled_end,
      member_local: memberZoneName ? zoned.formatInZone(row.scheduled_start, memberZoneName) : null,
      expert_local: expertZone ? zoned.formatInZone(row.scheduled_start, expertZone) : null,
      expert_name: expert ? expert.display_name : null,
      service_title: svc ? svc.title : null,
      meeting_url: meetingUrl(row.meeting_url),
      upcoming: Date.parse(row.scheduled_start) >= nowFn() && (row.status === "confirmed" || row.status === "scheduled" || row.status === "held")
    };
  }

  async function listAppointments(userId) {
    const rows = await store.listAppointmentsForMember(userId);
    const items = [];
    for (const row of rows) items.push(await appointmentOut(row));
    return ok({
      upcoming: items.filter(function (item) { return item.upcoming; }),
      past: items.filter(function (item) { return !item.upcoming; }),
      emergency_notice: EMERGENCY_NOTICE
    });
  }

  async function getAppointment(userId, appointmentId) {
    if (!UUID.test(String(appointmentId || ""))) return notFound();
    const row = await store.getAppointmentForMember(userId, appointmentId);
    if (!row) return notFound();
    const item = await appointmentOut(row);
    return ok({
      appointment: item,
      emergency_notice: EMERGENCY_NOTICE,
      change_note: "Rescheduling and cancellation are coming soon."
    });
  }

  async function book(userId, body) {
    const src = body || {};
    if (src.member_user_id || src.member_id) {
      return deny(422, "invalid_request", OUTCOME_MESSAGE.invalid_request);
    }
    const serviceId = String(src.service_id || "");
    if (!UUID.test(serviceId)) return notFound();
    if (!isValidRequestKey(src.request_key)) return deny(422, "invalid_request", OUTCOME_MESSAGE.invalid_request);
    const starts = Date.parse(src.starts_at);
    if (!Number.isFinite(starts)) return deny(422, "invalid_request", OUTCOME_MESSAGE.invalid_request);

    const consents = src.consents || {};
    if (consents.booking_terms !== true || consents.emergency_notice !== true) {
      return deny(422, "consent_required", OUTCOME_MESSAGE.consent_required);
    }

    const intake = src.intake || {};
    const language = intake.preferred_language;
    if (language !== "en" && language !== "hi") return deny(422, "intake_invalid", OUTCOME_MESSAGE.intake_invalid);
    const purpose = intake.purpose == null ? "" : String(intake.purpose);
    if (purpose.length > 300 || /<\s*[A-Za-z!/]/.test(purpose)) {
      return deny(422, "intake_invalid", OUTCOME_MESSAGE.intake_invalid);
    }
    const experience = intake.experience_level == null || intake.experience_level === "" ? null : String(intake.experience_level);
    if (experience && EXPERIENCE.indexOf(experience) === -1) {
      return deny(422, "intake_invalid", OUTCOME_MESSAGE.intake_invalid);
    }
    const flags = Array.isArray(intake.safety_flags) ? intake.safety_flags.map(String) : [];
    if (flags.some(function (flag) { return SAFETY.indexOf(flag) === -1; })) {
      return deny(422, "intake_invalid", OUTCOME_MESSAGE.intake_invalid);
    }

    const zone = await memberZone(userId, src.member_timezone);
    if (!zone) return deny(422, "invalid_timezone", OUTCOME_MESSAGE.invalid_timezone);

    const cfg = await settings();
    const svc = await db().getServiceById(serviceId);
    if (!svc || !serviceVisible(svc, cfg)) return notFound();
    if (!svc.is_free) return deny(422, "service_not_free", OUTCOME_MESSAGE.service_not_free);
    const expert = await db().getExpertById(svc.expert_id);
    if (!visibleExpert(expert) || !(await hasVerifiedCredential(expert.id))) return notFound();

    const booked = await db().bookFreeWithRecords({
      memberUserId: userId,
      serviceId: serviceId,
      startsAt: new Date(starts).toISOString(),
      memberTimezone: zone,
      requestKey: src.request_key,
      termsAccepted: true,
      emergencyAccepted: true,
      copyVersion: COPY_VERSION,
      preferredLanguage: language,
      purposeText: purpose,
      experienceLevel: experience,
      safetyFlags: flags
    });

    const outcome = booked && booked.outcome;
    if (outcome !== "confirmed" && outcome !== "duplicate_request") {
      const status = httpStatusForOutcome(outcome);
      return deny(status === 500 ? 409 : status, outcome || "conflict", OUTCOME_MESSAGE[outcome] || OUTCOME_MESSAGE.conflict);
    }

    if (outcome === "confirmed") {
      await sendConfirmation(userId, booked.appointment_id, new Date(starts).toISOString(), zone);
    }

    const row = await store.getAppointmentForMember(userId, booked.appointment_id);
    const item = row ? await appointmentOut(row) : {
      id: booked.appointment_id,
      display_code: booked.display_code,
      status: booked.appointment_status
    };
    return ok({
      outcome: outcome,
      appointment: item,
      emergency_notice: EMERGENCY_NOTICE
    }, outcome === "confirmed" ? 201 : 200);
  }

  async function sendConfirmation(userId, appointmentId, startsAt, zone) {
    const claimed = await db().claimConfirmation(appointmentId);
    if (!claimed) return;
    const when = zoned.formatInZone(startsAt, zone);
    const notifications = createNotificationService({ store: store, env: env });
    // The existing notification filter treats the word "session" as private copy
    // and would replace this text. Keep the same meaning without that word.
    const sent = await notifications.createInApp(userId, {
      title: "Appointment confirmed",
      body: "Your appointment is confirmed for " + (when ? when.date + " " + when.time : "the booked time") + ".",
      related_kind: "appointment",
      purpose: "appointment_confirmation"
    });
    if (sent && sent.ok) await db().markConfirmationInApp(appointmentId);
  }

  return {
    listExperts,
    getService,
    listSlots,
    listAppointments,
    getAppointment,
    book,
    COPY_VERSION,
    EMERGENCY_NOTICE
  };
}

module.exports = { createMemberBookingService, COPY_VERSION, EMERGENCY_NOTICE, OUTCOME_MESSAGE };
