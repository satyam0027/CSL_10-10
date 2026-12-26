"use strict";

/**
 * Part 8 appointment rules shared by routes and stores. The database is the final
 * judge (exclusion constraint, unique indexes, guard triggers); these helpers keep the
 * API answers consistent with it.
 */

const PART3_STATUSES = ["requested", "scheduled", "completed", "cancelled", "no_show"];
const BOOKING_STATUSES = ["held", "confirmed", "expired", "late_payment", "rescheduled"];
const APPOINTMENT_STATUSES = PART3_STATUSES.concat(BOOKING_STATUSES);

/** Statuses that take part in the no-overlap rule (a held row only until its hold passes). */
const SLOT_STATUSES = ["held", "confirmed"];

const CATEGORIES = ["yoga", "ayurveda", "mentorship"];

const REQUEST_KEY = /^[A-Za-z0-9_-]{16,80}$/;

/** Booking-function outcome -> HTTP status for the API. */
const OUTCOME_STATUS = {
  confirmed: 200,
  held: 200,
  confirmed_late: 200,
  already_confirmed: 200,
  duplicate_request: 200,
  late_payment: 200,
  refund_needed: 200,
  invalid_request: 422,
  invalid_timezone: 422,
  service_not_free: 422,
  service_not_paid: 422,
  outside_booking_window: 422,
  outside_availability: 422,
  not_found: 404,
  order_mismatch: 409,
  order_not_paid: 409,
  member_unavailable: 403,
  medical_unavailable: 403,
  temporarily_restricted: 403,
  service_unavailable: 409,
  expert_unavailable: 409,
  slot_taken: 409,
  active_free_booking_exists: 409,
  active_hold_exists: 409,
  free_quota_used: 409,
  daily_free_limit_reached: 409,
  conflict: 409,
  consent_required: 422,
  intake_invalid: 422
};

function httpStatusForOutcome(outcome) {
  return OUTCOME_STATUS[outcome] || 500;
}

/** Same rule as the SQL function appointment_is_active: an expired hold is free. */
function isActiveBooking(row, nowMs) {
  if (!row) return false;
  if (row.status === "confirmed") return true;
  if (row.status !== "held" || !row.hold_expires_at) return false;
  const until = Date.parse(row.hold_expires_at);
  return Number.isFinite(until) && until > (nowMs == null ? Date.now() : nowMs);
}

function isValidRequestKey(value) {
  return typeof value === "string" && REQUEST_KEY.test(value);
}

/**
 * The API uses service_role, which bypasses row security, so every expert route must
 * check assignment itself. Anything that is not the expert's own appointment is a 404
 * (never 403), so an expert cannot learn that another expert's booking exists.
 */
function notFound() {
  return { ok: false, status: 404, body: { ok: false, error: "not_found" } };
}

function expertOwnsAppointment(row, expertUserId) {
  return !!(row && expertUserId && String(row.expert_user_id) === String(expertUserId));
}

function memberOwnsAppointment(row, memberUserId) {
  return !!(row && memberUserId && String(row.member_user_id) === String(memberUserId));
}

module.exports = {
  PART3_STATUSES,
  BOOKING_STATUSES,
  APPOINTMENT_STATUSES,
  SLOT_STATUSES,
  CATEGORIES,
  OUTCOME_STATUS,
  httpStatusForOutcome,
  isActiveBooking,
  isValidRequestKey,
  notFound,
  expertOwnsAppointment,
  memberOwnsAppointment
};
