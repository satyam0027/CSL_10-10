"use strict";

/**
 * Part 8 appointment store (service_role client). Row security does not apply to
 * service_role, so every read here is scoped by the member or expert id that the
 * route took from the session. Restricted content (notes, intake, check-in shares) is
 * never selected from tables: it is read only through the audited SQL functions.
 */

const { isActiveBooking } = require("./appointment-rules");

const MEMBER_APPOINTMENT_COLUMNS = [
  "id",
  "display_code",
  "status",
  "service_id",
  "category",
  "service_kind",
  "is_free",
  "scheduled_start",
  "scheduled_end",
  "member_timezone",
  "expert_timezone",
  "hold_expires_at",
  "meeting_url",
  "member_summary",
  "member_summary_shared_at",
  "confirmed_at",
  "completed_at",
  "cancelled_at",
  "cancel_reason_code",
  "member_user_id",
  "expert_user_id"
].join(",");

const EXPERT_APPOINTMENT_COLUMNS = [
  "id",
  "display_code",
  "status",
  "service_id",
  "category",
  "service_kind",
  "is_free",
  "scheduled_start",
  "scheduled_end",
  "member_timezone",
  "expert_timezone",
  "hold_expires_at",
  "meeting_url",
  "member_summary",
  "member_summary_shared_at",
  "confirmed_at",
  "completed_at",
  "no_show_at",
  "cancelled_at",
  "member_user_id",
  "expert_user_id"
].join(",");

const EXPERT_PROFILE_COLUMNS =
  "id,user_id,slug,display_name,status,is_registered_practitioner,timezone,verified_at,is_test";

const SETTINGS_COLUMNS = [
  "id",
  "free_sessions_per_category",
  "free_no_show_rebookings",
  "free_daily_limit_per_expert",
  "repeat_no_show_block_days",
  "booking_window_days",
  "booking_cutoff_minutes",
  "hold_minutes",
  "reschedule_free_before_hours",
  "paid_free_reschedules",
  "join_window_minutes",
  "reminder_long_minutes",
  "reminder_short_minutes",
  "medical_enabled",
  "medical_legal_signoff_at",
  "updated_at"
].join(",");

/** The member sees the expert's summary only once the expert has shared it. */
function forMember(row) {
  if (!row) return null;
  const out = Object.assign({}, row);
  if (!out.member_summary_shared_at) out.member_summary = null;
  return out;
}

function bookingArgs(input) {
  const src = input || {};
  return {
    p_member_user_id: src.memberUserId,
    p_service_id: src.serviceId,
    p_starts_at: src.startsAt,
    p_member_timezone: src.memberTimezone,
    p_request_key: src.requestKey,
    p_member_country_code: src.memberCountryCode || null,
    p_medical_declaration: !!src.medicalDeclaration
  };
}

function createAppointmentsStore(client) {
  if (!client) throw new Error("appointments store needs a client");

  async function rpcRows(name, args) {
    const { data, error } = await client.rpc(name, args);
    if (error) throw error;
    return Array.isArray(data) ? data : data == null ? [] : [data];
  }

  async function rpcValue(name, args) {
    const { data, error } = await client.rpc(name, args);
    if (error) throw error;
    return data;
  }

  async function idsWhere(table, column, value) {
    const { data, error } = await client.from(table).select("id").eq(column, value);
    if (error) throw error;
    return data || [];
  }

  return {
    async getAppointmentForMember(memberUserId, appointmentId) {
      if (!memberUserId || !appointmentId) return null;
      const { data, error } = await client
        .from("expert_appointments")
        .select(MEMBER_APPOINTMENT_COLUMNS)
        .eq("id", appointmentId)
        .eq("member_user_id", memberUserId)
        .maybeSingle();
      if (error) throw error;
      return forMember(data);
    },

    async listAppointmentsForMember(memberUserId, opts) {
      if (!memberUserId) return [];
      const limit = Math.min(100, Math.max(1, Number((opts && opts.limit) || 50) || 50));
      const { data, error } = await client
        .from("expert_appointments")
        .select(MEMBER_APPOINTMENT_COLUMNS)
        .eq("member_user_id", memberUserId)
        .not("status", "in", "(expired)")
        .order("scheduled_start", { ascending: false })
        .limit(limit);
      if (error) throw error;
      const nowMs = opts && opts.nowMs;
      return (data || [])
        .filter(function (row) {
          // A held row whose hold has passed is treated as expired (free).
          return row.status !== "held" || isActiveBooking(row, nowMs);
        })
        .map(forMember);
    },

    async getAppointmentForExpert(expertUserId, appointmentId) {
      if (!expertUserId || !appointmentId) return null;
      const { data, error } = await client
        .from("expert_appointments")
        .select(EXPERT_APPOINTMENT_COLUMNS)
        .eq("id", appointmentId)
        .eq("expert_user_id", expertUserId)
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async listAppointmentsForExpert(expertUserId, opts) {
      if (!expertUserId) return [];
      const limit = Math.min(200, Math.max(1, Number((opts && opts.limit) || 100) || 100));
      const { data, error } = await client
        .from("expert_appointments")
        .select(EXPERT_APPOINTMENT_COLUMNS)
        .eq("expert_user_id", expertUserId)
        .in("status", ["held", "confirmed", "completed", "no_show", "cancelled", "late_payment"])
        .order("scheduled_start", { ascending: true })
        .limit(limit);
      if (error) throw error;
      const nowMs = opts && opts.nowMs;
      return (data || []).filter(function (row) {
        return row.status !== "held" || isActiveBooking(row, nowMs);
      });
    },

    async findExpertByUserId(userId) {
      if (!userId) return null;
      const { data, error } = await client
        .from("experts")
        .select(EXPERT_PROFILE_COLUMNS)
        .eq("user_id", userId)
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    readNotesForExpert(expertUserId, appointmentId) {
      return rpcRows("expert_read_notes", {
        p_expert_user_id: expertUserId,
        p_appointment_id: appointmentId
      });
    },

    async readIntakeForExpert(expertUserId, appointmentId) {
      const rows = await rpcRows("expert_read_intake", {
        p_expert_user_id: expertUserId,
        p_appointment_id: appointmentId
      });
      return rows[0] || null;
    },

    async readCheckinShareForExpert(expertUserId, appointmentId) {
      const rows = await rpcRows("expert_read_checkin_share", {
        p_expert_user_id: expertUserId,
        p_appointment_id: appointmentId
      });
      return rows[0] || null;
    },

    async readIntakeForMember(memberUserId, appointmentId) {
      const rows = await rpcRows("member_read_intake", {
        p_member_user_id: memberUserId,
        p_appointment_id: appointmentId
      });
      return rows[0] || null;
    },

    readCheckinSharesForMember(memberUserId, appointmentId) {
      return rpcRows("member_read_checkin_share", {
        p_member_user_id: memberUserId,
        p_appointment_id: appointmentId
      });
    },

    /** For routes that show restricted facts some other way: writes who/which/when. */
    auditRestrictedRead(input) {
      return rpcValue("appointment_audit_read", {
        p_actor_user_id: input.actorUserId,
        p_appointment_id: input.appointmentId,
        p_resource_type: input.resourceType,
        p_resource_id: input.resourceId
      });
    },

    async bookFree(input) {
      const rows = await rpcRows("appointment_book_free", bookingArgs(input));
      return rows[0] || { outcome: "conflict" };
    },

    async holdPaid(input) {
      const rows = await rpcRows("appointment_hold_paid", bookingArgs(input));
      return rows[0] || { outcome: "conflict" };
    },

    async confirmPayment(appointmentId, orderId) {
      const rows = await rpcRows("appointment_confirm_payment", {
        p_appointment_id: appointmentId,
        p_order_id: orderId
      });
      return rows[0] || { outcome: "conflict" };
    },

    expireHolds(opts) {
      return rpcValue("appointment_expire_holds", {
        p_expert_user_id: (opts && opts.expertUserId) || null,
        p_member_user_id: (opts && opts.memberUserId) || null
      });
    },

    expertBusy(expertUserId, fromIso, toIso) {
      return rpcRows("appointment_expert_busy", {
        p_expert_user_id: expertUserId,
        p_from: fromIso,
        p_to: toIso
      });
    },

    async getSettings() {
      const { data, error } = await client
        .from("appointment_settings")
        .select(SETTINGS_COLUMNS)
        .eq("id", 1)
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async listRetentionSettings() {
      const { data, error } = await client
        .from("record_retention_settings")
        .select("record_type,retention_days,auto_delete_enabled,decided_at")
        .order("record_type", { ascending: true });
      if (error) throw error;
      return data || [];
    },

    /** Counts only, for the member's "view my data" summary. No content. */
    async countAppointmentDataForMember(userId) {
      if (!userId) return null;
      const [appointments, consents, intake, shares, resources, feedback, refunds, grants] = await Promise.all([
        idsWhere("expert_appointments", "member_user_id", userId),
        idsWhere("appointment_consents", "member_user_id", userId),
        idsWhere("appointment_intake", "member_user_id", userId),
        idsWhere("appointment_checkin_shares", "member_user_id", userId),
        idsWhere("appointment_shared_resources", "member_user_id", userId),
        idsWhere("appointment_feedback", "member_user_id", userId),
        idsWhere("appointment_refunds", "member_user_id", userId),
        idsWhere("appointment_free_grants", "member_user_id", userId)
      ]);
      return {
        appointments: appointments.length,
        consents: consents.length,
        pre_session_forms: intake.length,
        checkin_shares: shares.length,
        shared_resources: resources.length,
        feedback: feedback.length,
        refunds: refunds.length,
        extra_free_sessions: grants.length
      };
    },

    closeAppointmentsForAccount(userId) {
      return rpcValue("appointment_close_account", { p_user_id: userId });
    }
  };
}

module.exports = {
  createAppointmentsStore,
  MEMBER_APPOINTMENT_COLUMNS,
  EXPERT_APPOINTMENT_COLUMNS,
  EXPERT_PROFILE_COLUMNS,
  SETTINGS_COLUMNS
};
