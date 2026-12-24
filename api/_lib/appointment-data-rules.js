"use strict";

/**
 * Part 8 member-data rules: one entry per table that holds expert or appointment data.
 * Tests check that every Part 8 table in the migrations is listed and that every
 * retention_type exists in record_retention_settings. Retention periods are a legal
 * decision still open; nothing is deleted automatically.
 *
 * readers: who may read the row (the API runs as service_role and applies these rules).
 * view_my_data: "count" = shown as a count in the member's data summary; "none" = not member data.
 * on_account_close: what confirmDeletion does (rows are kept for the retention decision).
 */

const APPOINTMENT_DATA_RULES = [
  { table: "experts", sensitivity: "public_profile", readers: ["public (active only)", "the expert", "admin expert ops"], view_my_data: "none", on_account_close: "keep", retention_type: null },
  { table: "expert_credentials", sensitivity: "staff_internal", readers: ["the expert", "admin expert ops"], view_my_data: "none", on_account_close: "keep", retention_type: null },
  { table: "expert_services", sensitivity: "public_catalogue", readers: ["public (active only)", "the expert", "admin"], view_my_data: "none", on_account_close: "keep", retention_type: null },
  { table: "expert_availability_rules", sensitivity: "staff_internal", readers: ["the expert", "admin scheduling"], view_my_data: "none", on_account_close: "keep", retention_type: null },
  { table: "expert_calendar_blocks", sensitivity: "staff_internal", readers: ["the expert", "admin scheduling"], view_my_data: "none", on_account_close: "keep", retention_type: null },
  { table: "appointment_settings", sensitivity: "config", readers: ["server only", "admin"], view_my_data: "none", on_account_close: "keep", retention_type: null },
  { table: "record_retention_settings", sensitivity: "config", readers: ["server only", "admin privacy"], view_my_data: "none", on_account_close: "keep", retention_type: null },
  { table: "expert_appointments", sensitivity: "booking", readers: ["the member", "the assigned expert", "admin scheduling (no notes)"], view_my_data: "count", on_account_close: "cancel_future", retention_type: "appointment" },
  { table: "restricted_expert_records", sensitivity: "restricted_health", readers: ["the assigned expert only (audited)"], view_my_data: "none", on_account_close: "keep", retention_type: "restricted_note" },
  { table: "appointment_consents", sensitivity: "consent_record", readers: ["the member", "the assigned expert"], view_my_data: "count", on_account_close: "keep", retention_type: "appointment_consent" },
  { table: "appointment_intake", sensitivity: "restricted_health", readers: ["the member", "the assigned expert (audited)"], view_my_data: "count", on_account_close: "keep", retention_type: "appointment_intake" },
  { table: "appointment_checkin_shares", sensitivity: "restricted_health", readers: ["the member", "the assigned expert (audited, while consent stands)"], view_my_data: "count", on_account_close: "keep", retention_type: "checkin_share" },
  { table: "appointment_shared_resources", sensitivity: "booking", readers: ["the member", "the assigned expert"], view_my_data: "count", on_account_close: "keep", retention_type: "shared_resource" },
  { table: "appointment_followups", sensitivity: "booking", readers: ["the assigned expert", "the member when marked visible"], view_my_data: "none", on_account_close: "keep", retention_type: "followup" },
  { table: "appointment_feedback", sensitivity: "member_feedback", readers: ["the member", "admin (aggregate)"], view_my_data: "count", on_account_close: "keep", retention_type: "feedback" },
  { table: "appointment_free_grants", sensitivity: "booking", readers: ["the member", "admin"], view_my_data: "count", on_account_close: "keep", retention_type: "free_grant" },
  { table: "appointment_reminders_sent", sensitivity: "delivery_log", readers: ["server only"], view_my_data: "none", on_account_close: "stop_sending", retention_type: "reminder_log" },
  { table: "appointment_refunds", sensitivity: "finance", readers: ["the member", "admin finance"], view_my_data: "count", on_account_close: "open_refund_for_paid_future", retention_type: "refund" }
];

function ruleForTable(table) {
  return APPOINTMENT_DATA_RULES.find(function (r) {
    return r.table === table;
  }) || null;
}

module.exports = { APPOINTMENT_DATA_RULES, ruleForTable };
