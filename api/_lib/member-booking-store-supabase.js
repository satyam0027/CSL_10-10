"use strict";

/**
 * Part 8 Step 3: member-facing reads and the one-transaction free booking.
 * Every select names its columns. Intake content is written only through
 * appointment_book_free_with_records and is never selected back here.
 */

const EXPERT_LIST_COLUMNS =
  "id,user_id,slug,display_name,professional_title,languages,categories,timezone,status,is_test,verified_at";
const SERVICE_LIST_COLUMNS =
  "id,expert_id,category,service_kind,title,summary,duration_minutes,buffer_minutes,is_free,fee_paise,fee_approved,booking_window_days,booking_cutoff_minutes,is_active";
const RULE_COLUMNS =
  "id,expert_id,weekday,start_local,end_local,timezone,slot_kind,valid_from,valid_until,is_active";
const CREDENTIAL_STATUS_COLUMNS = "id,expert_id,verification_status,valid_until";
const FREE_DAY_COLUMNS = "id,expert_user_id,local_day,status,is_free";

function createMemberBookingStore(client) {
  if (!client) throw new Error("member booking store needs a client");

  async function rpcRows(name, args) {
    const { data, error } = await client.rpc(name, args);
    if (error) throw error;
    return Array.isArray(data) ? data : data == null ? [] : [data];
  }

  return {
    async listActiveExperts() {
      const { data, error } = await client
        .from("experts")
        .select(EXPERT_LIST_COLUMNS)
        .eq("status", "active")
        .order("display_name", { ascending: true });
      if (error) throw error;
      return data || [];
    },

    async getExpertByUserId(userId) {
      if (!userId) return null;
      const { data, error } = await client
        .from("experts")
        .select(EXPERT_LIST_COLUMNS)
        .eq("user_id", userId)
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async getExpertById(id) {
      if (!id) return null;
      const { data, error } = await client
        .from("experts")
        .select(EXPERT_LIST_COLUMNS)
        .eq("id", id)
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async listVerifiedCredentials(expertId) {
      const { data, error } = await client
        .from("expert_credentials")
        .select(CREDENTIAL_STATUS_COLUMNS)
        .eq("expert_id", expertId)
        .eq("verification_status", "verified");
      if (error) throw error;
      const today = new Date().toISOString().slice(0, 10);
      return (data || []).filter(function (row) {
        return !row.valid_until || String(row.valid_until).slice(0, 10) >= today;
      });
    },

    async listActiveServices() {
      const { data, error } = await client
        .from("expert_services")
        .select(SERVICE_LIST_COLUMNS)
        .eq("is_active", true)
        .order("title", { ascending: true });
      if (error) throw error;
      return data || [];
    },

    async getServiceById(id) {
      if (!id) return null;
      const { data, error } = await client
        .from("expert_services")
        .select(SERVICE_LIST_COLUMNS)
        .eq("id", id)
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async listActiveRules(expertId) {
      const { data, error } = await client
        .from("expert_availability_rules")
        .select(RULE_COLUMNS)
        .eq("expert_id", expertId)
        .eq("is_active", true);
      if (error) throw error;
      return data || [];
    },

    expertBusy(expertUserId, fromIso, toIso) {
      return rpcRows("appointment_expert_busy", {
        p_expert_user_id: expertUserId,
        p_from: fromIso,
        p_to: toIso
      });
    },

    /** Confirmed free bookings that count toward the expert's daily free limit. */
    async listFreeDayUsage(expertUserId, fromDay, toDay) {
      const { data, error } = await client
        .from("expert_appointments")
        .select(FREE_DAY_COLUMNS)
        .eq("expert_user_id", expertUserId)
        .eq("is_free", true)
        .in("status", ["confirmed", "completed", "no_show"])
        .gte("local_day", fromDay)
        .lte("local_day", toDay);
      if (error) throw error;
      return data || [];
    },

    async bookFreeWithRecords(input) {
      const rows = await rpcRows("appointment_book_free_with_records", {
        p_member_user_id: input.memberUserId,
        p_service_id: input.serviceId,
        p_starts_at: input.startsAt,
        p_member_timezone: input.memberTimezone,
        p_request_key: input.requestKey,
        p_member_country_code: input.memberCountryCode || null,
        p_medical_declaration: !!input.medicalDeclaration,
        p_terms_accepted: !!input.termsAccepted,
        p_emergency_accepted: !!input.emergencyAccepted,
        p_copy_version: input.copyVersion,
        p_preferred_language: input.preferredLanguage,
        p_purpose_text: input.purposeText || null,
        p_experience_level: input.experienceLevel || null,
        p_safety_flags: input.safetyFlags || []
      });
      return rows[0] || { outcome: "conflict" };
    },

    /** Inserts the confirmation claim. Returns false when this appointment was already claimed. */
    async claimConfirmation(appointmentId) {
      const { error } = await client.from("appointment_reminders_sent").insert({
        appointment_id: appointmentId,
        reminder_kind: "confirmation",
        in_app_sent: false,
        email_sent: false
      });
      if (error && (error.code === "23505" || /duplicate key/i.test(String(error.message || "")))) return false;
      if (error) throw error;
      return true;
    },

    async markConfirmationInApp(appointmentId) {
      const { error } = await client
        .from("appointment_reminders_sent")
        .update({ in_app_sent: true })
        .eq("appointment_id", appointmentId)
        .eq("reminder_kind", "confirmation");
      if (error) throw error;
    }
  };
}

module.exports = {
  createMemberBookingStore,
  EXPERT_LIST_COLUMNS,
  SERVICE_LIST_COLUMNS,
  RULE_COLUMNS,
  CREDENTIAL_STATUS_COLUMNS,
  FREE_DAY_COLUMNS
};
