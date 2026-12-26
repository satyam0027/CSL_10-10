"use strict";

/**
 * In-memory twin of admin-experts-store-supabase for tests and local dev.
 * It shares appointments, legal entities and two-step rows with the memory auth
 * store it is created from, and copies the database checks that matter here
 * (unique keys, the practitioner trigger, the medical and paid-active rules).
 */

const crypto = require("crypto");

const DEFAULT_SETTINGS = {
  id: 1,
  free_sessions_per_category: 1,
  free_no_show_rebookings: 1,
  free_daily_limit_per_expert: 4,
  repeat_no_show_block_days: 0,
  booking_window_days: 7,
  booking_cutoff_minutes: 120,
  hold_minutes: 10,
  reschedule_free_before_hours: 12,
  paid_free_reschedules: 1,
  join_window_minutes: 10,
  reminder_long_minutes: 1440,
  reminder_short_minutes: 30,
  medical_enabled: false,
  medical_legal_signoff_at: null
};

const RETENTION_TYPES = [
  "appointment",
  "appointment_consent",
  "appointment_intake",
  "checkin_share",
  "restricted_note",
  "medical_record",
  "member_summary",
  "shared_resource",
  "followup",
  "feedback",
  "free_grant",
  "refund",
  "reminder_log",
  "restricted_read_audit"
];

function dbError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function copy(row) {
  return row ? JSON.parse(JSON.stringify(row)) : null;
}

/** Strictly later than the previous stamp, so stale checks work within one millisecond. */
function makeClock() {
  let last = 0;
  return function () {
    let t = Date.now();
    if (t <= last) t = last + 1;
    last = t;
    return new Date(t).toISOString();
  };
}

function createMemoryExpertsAdminStore(shared) {
  const experts = new Map();
  const credentials = new Map();
  const services = new Map();
  const rules = new Map();
  const blocks = new Map();
  const stamp = makeClock();
  let settings = Object.assign({}, DEFAULT_SETTINGS, { updated_by: null, updated_at: stamp() });
  const retention = RETENTION_TYPES.map(function (type) {
    return { record_type: type, retention_days: null, auto_delete_enabled: false, decided_at: null };
  });

  function hasVerifiedRegistration(expertId) {
    const today = new Date().toISOString().slice(0, 10);
    return Array.from(credentials.values()).some(function (c) {
      return (
        c.expert_id === expertId &&
        c.credential_kind === "registration" &&
        c.verification_status === "verified" &&
        (!c.valid_until || c.valid_until >= today)
      );
    });
  }

  function checkExpert(row, ignoreId) {
    for (const other of experts.values()) {
      if (other.id === ignoreId) continue;
      if (other.slug === row.slug) throw dbError("23505", "duplicate key value violates unique constraint \"experts_slug_unique\"");
      if (other.user_id === row.user_id) throw dbError("23505", "duplicate key value violates unique constraint \"experts_user_unique\"");
    }
    if (row.status === "active" && !(row.verified_by && row.verified_at)) {
      throw dbError("23514", "new row violates check constraint \"experts_active_needs_verification\"");
    }
    if (row.is_registered_practitioner && !hasVerifiedRegistration(row.id)) {
      throw dbError("23514", "experts_registered_practitioner_needs_verified_registration");
    }
  }

  function checkCredential(row) {
    if (row.credential_kind === "registration" && !(row.registration_number && row.issuing_authority)) {
      throw dbError("23514", "new row violates check constraint \"expert_credentials_registration_fields\"");
    }
    if (row.verification_status === "verified" && !(row.verified_by && row.verified_at)) {
      throw dbError("23514", "new row violates check constraint \"expert_credentials_verified_fields\"");
    }
    if (row.show_on_profile && row.verification_status !== "verified") {
      throw dbError("23514", "new row violates check constraint \"expert_credentials_profile_needs_verified\"");
    }
  }

  function checkService(row, ignoreId) {
    for (const other of services.values()) {
      if (other.id !== ignoreId && other.service_code === row.service_code) {
        throw dbError("23505", "duplicate key value violates unique constraint \"expert_services_code_unique\"");
      }
    }
    const feeOk = row.is_free
      ? !row.fee_paise && !row.fee_approved
      : row.fee_paise == null || row.fee_paise > 0;
    if (!feeOk) throw dbError("23514", "new row violates check constraint \"expert_services_fee_matches_kind\"");
    if (row.is_active && !row.is_free && !(row.fee_paise > 0 && row.fee_approved && row.legal_entity_id)) {
      throw dbError("23514", "new row violates check constraint \"expert_services_paid_active_needs_fee\"");
    }
    if (row.service_kind === "medical" && row.category !== "ayurveda") {
      throw dbError("23514", "new row violates check constraint \"expert_services_medical_is_ayurveda\"");
    }
    const expert = experts.get(row.expert_id);
    if (row.service_kind === "medical" && !(expert && expert.is_registered_practitioner)) {
      throw dbError("23514", "expert_services_medical_needs_registered_practitioner");
    }
  }

  function syncPractitioner(expertId) {
    const expert = experts.get(expertId);
    if (expert && expert.is_registered_practitioner && !hasVerifiedRegistration(expertId)) {
      expert.is_registered_practitioner = false;
      expert.updated_at = stamp();
    }
  }

  function listBy(map, expertId, sortKeys) {
    return Array.from(map.values())
      .filter(function (row) {
        return row.expert_id === expertId;
      })
      .sort(function (a, b) {
        for (const key of sortKeys) {
          const x = String(a[key] == null ? "" : a[key]);
          const y = String(b[key] == null ? "" : b[key]);
          if (x !== y) return x < y ? -1 : 1;
        }
        return 0;
      })
      .map(copy);
  }

  function guardedUpdate(map, id, patch, opts, check) {
    const row = map.get(id);
    if (!row) return null;
    if (opts && opts.expected_updated_at && String(opts.expected_updated_at) !== String(row.updated_at)) return null;
    const next = Object.assign({}, row, patch, { updated_at: stamp() });
    if (check) check(next, id);
    map.set(id, next);
    return copy(next);
  }

  function insert(map, row, check) {
    const now = stamp();
    const saved = Object.assign({ id: crypto.randomUUID(), created_at: now }, row, { updated_at: now });
    if (check) check(saved, saved.id);
    map.set(saved.id, saved);
    return copy(saved);
  }

  return {
    async listExperts() {
      return Array.from(experts.values())
        .sort(function (a, b) {
          return a.display_name < b.display_name ? -1 : a.display_name > b.display_name ? 1 : 0;
        })
        .map(copy);
    },
    async getExpertById(id) {
      return copy(experts.get(id) || null);
    },
    async getExpertByUserId(userId) {
      for (const row of experts.values()) if (row.user_id === userId) return copy(row);
      return null;
    },
    async getExpertBySlug(slug) {
      for (const row of experts.values()) if (row.slug === slug) return copy(row);
      return null;
    },
    async insertExpert(row) {
      return insert(
        experts,
        Object.assign({ status: "draft", is_registered_practitioner: false, is_test: false, languages: [], categories: [] }, row),
        checkExpert
      );
    },
    async updateExpert(id, patch, opts) {
      return guardedUpdate(experts, id, patch, opts, checkExpert);
    },

    async listCredentials(expertId) {
      return listBy(credentials, expertId, ["created_at"]);
    },
    async getCredentialById(id) {
      return copy(credentials.get(id) || null);
    },
    async insertCredential(row) {
      return insert(
        credentials,
        Object.assign({ verification_status: "pending", show_on_profile: false, verified_by: null, verified_at: null }, row),
        checkCredential
      );
    },
    async updateCredential(id, patch, opts) {
      const saved = guardedUpdate(credentials, id, patch, opts, checkCredential);
      if (saved) syncPractitioner(saved.expert_id);
      return saved;
    },

    async listServices(expertId) {
      return listBy(services, expertId, ["sort_order", "created_at"]);
    },
    async getServiceById(id) {
      return copy(services.get(id) || null);
    },
    async getServiceByCode(code) {
      for (const row of services.values()) if (row.service_code === code) return copy(row);
      return null;
    },
    async insertService(row) {
      return insert(
        services,
        Object.assign(
          { service_kind: "wellness", buffer_minutes: 0, currency: "INR", fee_approved: false, requires_intake: true, is_active: false, sort_order: 0 },
          row
        ),
        checkService
      );
    },
    async updateService(id, patch, opts) {
      return guardedUpdate(services, id, patch, opts, checkService);
    },

    async listRules(expertId) {
      return listBy(rules, expertId, ["weekday", "start_local"]);
    },
    async getRuleById(id) {
      return copy(rules.get(id) || null);
    },
    async insertRule(row) {
      return insert(rules, Object.assign({ slot_kind: "any", is_active: true }, row));
    },
    async updateRule(id, patch, opts) {
      return guardedUpdate(rules, id, patch, opts);
    },
    async deleteRule(id) {
      return rules.delete(id) ? 1 : 0;
    },

    async listBlocks(expertId) {
      return listBy(blocks, expertId, ["created_at"]);
    },
    async getBlockById(id) {
      return copy(blocks.get(id) || null);
    },
    async insertBlock(row) {
      return insert(blocks, Object.assign({ status: "approved" }, row));
    },
    async updateBlock(id, patch, opts) {
      return guardedUpdate(blocks, id, patch, opts);
    },

    async countConfirmedOverlaps(expertUserId, startIso, endIso) {
      const map = shared._appointments || (shared._appointments = new Map());
      const start = Date.parse(startIso);
      const end = Date.parse(endIso);
      let n = 0;
      map.forEach(function (row) {
        if (row.expert_user_id !== expertUserId) return;
        if (row.status !== "confirmed" && row.status !== "scheduled") return;
        if (Date.parse(row.scheduled_start) < end && Date.parse(row.scheduled_end) > start) n += 1;
      });
      return n;
    },

    async listLegalEntities() {
      const map = shared._legalEntities || (shared._legalEntities = new Map());
      return Array.from(map.values())
        .map(function (row) {
          return { id: row.id, code: row.code, legal_name: row.legal_name, country_code: row.country_code || null, is_active: row.is_active !== false };
        })
        .sort(function (a, b) {
          return a.legal_name < b.legal_name ? -1 : a.legal_name > b.legal_name ? 1 : 0;
        });
    },
    async getLegalEntityById(id) {
      const map = shared._legalEntities || (shared._legalEntities = new Map());
      const row = map.get(id);
      return row ? { id: row.id, code: row.code, legal_name: row.legal_name, country_code: row.country_code || null, is_active: row.is_active !== false } : null;
    },

    async getMfaStatus(userId) {
      const map = shared._mfa || (shared._mfa = new Map());
      const row = map.get(userId);
      if (!row) return null;
      return {
        user_id: row.user_id,
        enrolled_at: row.enrolled_at || null,
        last_verified_at: row.last_verified_at || null,
        disabled_at: row.disabled_at || null
      };
    },

    async getSettings() {
      const out = copy(settings);
      delete out.updated_by;
      return out;
    },
    async updateSettings(patch, opts) {
      if (opts && opts.expected_updated_at && String(opts.expected_updated_at) !== String(settings.updated_at)) return null;
      const next = Object.assign({}, settings, patch, { updated_at: stamp() });
      if (!(next.reminder_short_minutes < next.reminder_long_minutes)) {
        throw dbError("23514", "new row violates check constraint \"appointment_settings_reminders_order\"");
      }
      if (next.medical_enabled && !(next.medical_legal_signoff_at && next.medical_legal_signoff_by)) {
        throw dbError("23514", "new row violates check constraint \"appointment_settings_medical_needs_signoff\"");
      }
      settings = next;
      const out = copy(settings);
      delete out.updated_by;
      return out;
    },
    async listRetentionSettings() {
      return retention.map(copy);
    }
  };
}

module.exports = { createMemoryExpertsAdminStore, DEFAULT_SETTINGS };
