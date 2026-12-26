"use strict";

/**
 * Part 8 Step 2: data access for the admin experts screen (service_role only).
 * Every select names its columns. Evidence and photo storage keys are never
 * read here, and the two-step table is read for status columns only (never the
 * encrypted secret). Updates that carry expected_updated_at return null when the
 * row changed meanwhile, so the caller can answer "stale".
 */

const { SETTINGS_COLUMNS } = require("./appointments-store-supabase");

const EXPERT_COLUMNS = [
  "id",
  "user_id",
  "slug",
  "display_name",
  "professional_title",
  "bio_markdown",
  "languages",
  "categories",
  "timezone",
  "status",
  "is_registered_practitioner",
  "verified_by",
  "verified_at",
  "is_test",
  "created_by",
  "created_at",
  "updated_at"
].join(",");

const CREDENTIAL_COLUMNS = [
  "id",
  "expert_id",
  "credential_kind",
  "title",
  "issuing_authority",
  "registration_number",
  "valid_until",
  "verification_status",
  "verified_by",
  "verified_at",
  "show_on_profile",
  "created_at",
  "updated_at"
].join(",");

const SERVICE_COLUMNS = [
  "id",
  "service_code",
  "expert_id",
  "category",
  "service_kind",
  "title",
  "summary",
  "duration_minutes",
  "buffer_minutes",
  "is_free",
  "fee_paise",
  "currency",
  "fee_approved",
  "booking_window_days",
  "booking_cutoff_minutes",
  "requires_intake",
  "legal_entity_id",
  "is_active",
  "sort_order",
  "created_at",
  "updated_at"
].join(",");

const RULE_COLUMNS = [
  "id",
  "expert_id",
  "weekday",
  "start_local",
  "end_local",
  "timezone",
  "slot_kind",
  "valid_from",
  "valid_until",
  "is_active",
  "created_at",
  "updated_at"
].join(",");

const BLOCK_COLUMNS = "id,expert_id,block_kind,blocked,status,created_by,created_at,updated_at";
const LEGAL_ENTITY_COLUMNS = "id,code,legal_name,country_code,is_active";
const MFA_STATUS_COLUMNS = "user_id,enrolled_at,last_verified_at,disabled_at";
const RETENTION_COLUMNS = "record_type,retention_days,auto_delete_enabled,decided_at";
const OVERLAP_STATUSES = ["confirmed", "scheduled"];
const OVERLAP_SCAN_LIMIT = 1000;

function createAdminExpertsStore(client) {
  if (!client) throw new Error("admin experts store needs a client");

  async function one(table, columns, column, value) {
    if (!value) return null;
    const { data, error } = await client.from(table).select(columns).eq(column, value).maybeSingle();
    if (error) throw error;
    return data || null;
  }

  async function many(table, columns, column, value, orderBy) {
    let query = client.from(table).select(columns).eq(column, value);
    (orderBy || []).forEach(function (c) {
      query = query.order(c, { ascending: true });
    });
    const { data, error } = await query;
    if (error) throw error;
    return data || [];
  }

  async function insertRow(table, columns, row) {
    const { data, error } = await client.from(table).insert(row).select(columns).single();
    if (error) throw error;
    return data;
  }

  async function updateRow(table, columns, id, patch, opts) {
    let query = client.from(table).update(patch).eq("id", id);
    if (opts && opts.expected_updated_at) query = query.eq("updated_at", opts.expected_updated_at);
    const { data, error } = await query.select(columns).maybeSingle();
    if (error) throw error;
    return data || null;
  }

  return {
    async listExperts() {
      const { data, error } = await client
        .from("experts")
        .select(EXPERT_COLUMNS)
        .order("display_name", { ascending: true });
      if (error) throw error;
      return data || [];
    },
    getExpertById(id) {
      return one("experts", EXPERT_COLUMNS, "id", id);
    },
    getExpertByUserId(userId) {
      return one("experts", EXPERT_COLUMNS, "user_id", userId);
    },
    getExpertBySlug(slug) {
      return one("experts", EXPERT_COLUMNS, "slug", slug);
    },
    insertExpert(row) {
      return insertRow("experts", EXPERT_COLUMNS, row);
    },
    updateExpert(id, patch, opts) {
      return updateRow("experts", EXPERT_COLUMNS, id, patch, opts);
    },

    listCredentials(expertId) {
      return many("expert_credentials", CREDENTIAL_COLUMNS, "expert_id", expertId, ["created_at"]);
    },
    getCredentialById(id) {
      return one("expert_credentials", CREDENTIAL_COLUMNS, "id", id);
    },
    insertCredential(row) {
      return insertRow("expert_credentials", CREDENTIAL_COLUMNS, row);
    },
    updateCredential(id, patch, opts) {
      return updateRow("expert_credentials", CREDENTIAL_COLUMNS, id, patch, opts);
    },

    listServices(expertId) {
      return many("expert_services", SERVICE_COLUMNS, "expert_id", expertId, ["sort_order", "created_at"]);
    },
    getServiceById(id) {
      return one("expert_services", SERVICE_COLUMNS, "id", id);
    },
    getServiceByCode(code) {
      return one("expert_services", SERVICE_COLUMNS, "service_code", code);
    },
    insertService(row) {
      return insertRow("expert_services", SERVICE_COLUMNS, row);
    },
    updateService(id, patch, opts) {
      return updateRow("expert_services", SERVICE_COLUMNS, id, patch, opts);
    },

    listRules(expertId) {
      return many("expert_availability_rules", RULE_COLUMNS, "expert_id", expertId, ["weekday", "start_local"]);
    },
    getRuleById(id) {
      return one("expert_availability_rules", RULE_COLUMNS, "id", id);
    },
    insertRule(row) {
      return insertRow("expert_availability_rules", RULE_COLUMNS, row);
    },
    updateRule(id, patch, opts) {
      return updateRow("expert_availability_rules", RULE_COLUMNS, id, patch, opts);
    },
    async deleteRule(id) {
      const { data, error } = await client.from("expert_availability_rules").delete().eq("id", id).select("id");
      if (error) throw error;
      return (data || []).length;
    },

    listBlocks(expertId) {
      return many("expert_calendar_blocks", BLOCK_COLUMNS, "expert_id", expertId, ["created_at"]);
    },
    getBlockById(id) {
      return one("expert_calendar_blocks", BLOCK_COLUMNS, "id", id);
    },
    insertBlock(row) {
      return insertRow("expert_calendar_blocks", BLOCK_COLUMNS, row);
    },
    updateBlock(id, patch, opts) {
      return updateRow("expert_calendar_blocks", BLOCK_COLUMNS, id, patch, opts);
    },

    /** Count only. Reads appointment ids, never member or booking details. */
    async countConfirmedOverlaps(expertUserId, startIso, endIso) {
      if (!expertUserId) return 0;
      const { data, error } = await client
        .from("expert_appointments")
        .select("id")
        .eq("expert_user_id", expertUserId)
        .in("status", OVERLAP_STATUSES)
        .lt("scheduled_start", endIso)
        .gt("scheduled_end", startIso)
        .limit(OVERLAP_SCAN_LIMIT);
      if (error) throw error;
      return (data || []).length;
    },

    async listLegalEntities() {
      const { data, error } = await client
        .from("legal_entities")
        .select(LEGAL_ENTITY_COLUMNS)
        .order("legal_name", { ascending: true });
      if (error) throw error;
      return data || [];
    },
    getLegalEntityById(id) {
      return one("legal_entities", LEGAL_ENTITY_COLUMNS, "id", id);
    },

    getMfaStatus(userId) {
      return one("mfa_totp_secrets", MFA_STATUS_COLUMNS, "user_id", userId);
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
    updateSettings(patch, opts) {
      return updateRow("appointment_settings", SETTINGS_COLUMNS, 1, patch, opts);
    },
    async listRetentionSettings() {
      const { data, error } = await client
        .from("record_retention_settings")
        .select(RETENTION_COLUMNS)
        .order("record_type", { ascending: true });
      if (error) throw error;
      return data || [];
    }
  };
}

module.exports = {
  createAdminExpertsStore,
  EXPERT_COLUMNS,
  CREDENTIAL_COLUMNS,
  SERVICE_COLUMNS,
  RULE_COLUMNS,
  BLOCK_COLUMNS,
  LEGAL_ENTITY_COLUMNS,
  MFA_STATUS_COLUMNS,
  RETENTION_COLUMNS
};
