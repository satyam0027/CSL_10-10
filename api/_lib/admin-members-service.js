"use strict";

const { writeAudit } = require("./audit");
const { isEntitlementActive } = require("./entitlements");
const {
  PREFERENCE_TYPES,
  isPreferenceType
} = require("./consent-catalog");

/** Marketing channels that may appear in consented marketing exports. */
const MARKETING_CHANNELS = [
  "wellness_emails",
  "whatsapp_updates",
  "daily_practice_reminders",
  "course_program_offers",
  "marketing"
];

const FORBIDDEN_EXPORT_FIELDS = [
  "age_group",
  "gender",
  "assessment",
  "answers",
  "health",
  "consultation",
  "notes"
];

function normalizeFilters(input) {
  const f = input || {};
  return {
    q: String(f.q || f.name || "").trim().slice(0, 120) || null,
    display_id: String(f.display_id || f.member_id || "").trim().slice(0, 32) || null,
    contact: String(f.contact || f.verified_contact || "").trim().toLowerCase().slice(0, 160) || null,
    created_from: f.created_from || f.date_from || null,
    created_to: f.created_to || f.date_to || null,
    country_code: String(f.country_code || f.country || "")
      .trim()
      .toUpperCase()
      .slice(0, 2) || null,
    source: String(f.source || f.registration_source || "").trim().slice(0, 40) || null,
    status: String(f.status || "").trim().toLowerCase().slice(0, 20) || null,
    product: String(f.product || f.product_sku || "").trim().slice(0, 80) || null,
    limit: Math.min(100, Math.max(1, Number(f.limit) || 25)),
    offset: Math.max(0, Number(f.offset) || 0)
  };
}

function stripForbidden(row) {
  const out = Object.assign({}, row);
  FORBIDDEN_EXPORT_FIELDS.forEach(function (key) {
    delete out[key];
  });
  return out;
}

function createAdminMembersService(deps) {
  const store = deps.store;

  async function requireStore() {
    if (!store || !store.adminSearchMembers || !store.adminMemberTotals) {
      const err = new Error("admin_store_unavailable");
      err.code = "admin_store_unavailable";
      throw err;
    }
  }

  async function totals() {
    await requireStore();
    return store.adminMemberTotals();
  }

  async function search(filters) {
    await requireStore();
    return store.adminSearchMembers(normalizeFilters(filters));
  }

  async function setStatus(actorUserId, subjectDisplayId, nextStatus) {
    await requireStore();
    if (nextStatus !== "suspended" && nextStatus !== "active") {
      return {
        ok: false,
        status: 422,
        body: {
          ok: false,
          error: "validation",
          message: "status must be suspended or active (restore)."
        }
      };
    }
    const subject = await store.findUserByDisplayId(String(subjectDisplayId || "").trim());
    if (!subject) {
      return { ok: false, status: 404, body: { ok: false, error: "subject_not_found" } };
    }
    if (subject.status === "closed") {
      return {
        ok: false,
        status: 409,
        body: {
          ok: false,
          error: "account_closed",
          message: "Closed accounts cannot be suspended or restored here."
        }
      };
    }
    if (subject.id === actorUserId) {
      return {
        ok: false,
        status: 422,
        body: { ok: false, error: "cannot_change_own_status" }
      };
    }

    const updated = await store.updateUser(subject.id, {
      status: nextStatus,
      closed_at: null
    });

    if (nextStatus === "suspended" && store.revokeAllSessionsForUser) {
      await store.revokeAllSessionsForUser(subject.id);
    }

    await writeAudit(store, {
      actor_user_id: actorUserId,
      subject_user_id: subject.id,
      action: nextStatus === "suspended" ? "member_suspended" : "member_restored",
      resource_type: "users",
      resource_id: subject.id,
      details: { status: nextStatus }
    });

    return {
      ok: true,
      status: 200,
      body: {
        ok: true,
        member: {
          display_id: updated.display_id,
          status: updated.status
        }
      }
    };
  }

  /**
   * General member export — privacy/owner only. No assessment/health fields.
   * Always audit-logged.
   */
  async function exportMembers(actorUserId, filters) {
    await requireStore();
    const result = await store.adminSearchMembers(
      Object.assign(normalizeFilters(filters), { limit: 500, offset: 0 })
    );
    const rows = (result.rows || []).map(function (row) {
      return stripForbidden({
        display_id: row.display_id,
        display_name: row.display_name,
        status: row.status,
        registration_source: row.registration_source,
        created_at: row.created_at,
        last_login_at: row.last_login_at,
        country_code: row.country_code,
        locale: row.locale,
        primary_contact_channel: row.primary_contact_channel,
        primary_contact: row.primary_contact,
        verified: row.verified,
        paid: row.paid,
        product_skus: row.product_skus
      });
    });

    await writeAudit(store, {
      actor_user_id: actorUserId,
      subject_user_id: null,
      action: "members_export",
      resource_type: "users",
      details: {
        export_kind: "members",
        row_count: rows.length,
        filters: {
          has_q: !!filters && !!(filters.q || filters.name),
          status: filters && filters.status ? String(filters.status) : null,
          country: filters && (filters.country_code || filters.country) ? true : false,
          product: filters && (filters.product || filters.product_sku) ? true : false
        }
      }
    });

    return {
      ok: true,
      status: 200,
      body: {
        ok: true,
        export_kind: "members",
        generated_at: new Date().toISOString(),
        row_count: rows.length,
        rows: rows,
        note: "Export excludes health and assessment data. Contact values are for authorised privacy use only."
      }
    };
  }

  /**
   * Marketing export — only members who consented to the requested channel.
   * No health data. Audit-logged.
   */
  async function exportMarketing(actorUserId, channel) {
    await requireStore();
    const ch = String(channel || "").trim();
    if (MARKETING_CHANNELS.indexOf(ch) === -1) {
      return {
        ok: false,
        status: 422,
        body: {
          ok: false,
          error: "validation",
          message: "channel must be one of: " + MARKETING_CHANNELS.join(", ")
        }
      };
    }

    const rows = store.adminMarketingExportRows
      ? await store.adminMarketingExportRows(ch)
      : [];

    const safe = rows.map(function (row) {
      return stripForbidden({
        display_id: row.display_id,
        locale: row.locale || null,
        country_code: row.country_code || null,
        channel: ch,
        contact_channel: row.contact_channel,
        contact: row.contact,
        consented_at: row.consented_at || null
      });
    });

    await writeAudit(store, {
      actor_user_id: actorUserId,
      subject_user_id: null,
      action: "marketing_export",
      resource_type: "users",
      details: {
        export_kind: "marketing",
        channel: ch,
        row_count: safe.length
      }
    });

    return {
      ok: true,
      status: 200,
      body: {
        ok: true,
        export_kind: "marketing",
        channel: ch,
        generated_at: new Date().toISOString(),
        row_count: safe.length,
        rows: safe,
        note:
          "Only members who consented to this channel. No health, assessment, age, or gender fields."
      }
    };
  }

  return {
    totals,
    search,
    setStatus,
    exportMembers,
    exportMarketing,
    MARKETING_CHANNELS,
    normalizeFilters,
    isPreferenceType,
    PREFERENCE_TYPES
  };
}

module.exports = {
  createAdminMembersService,
  MARKETING_CHANNELS,
  FORBIDDEN_EXPORT_FIELDS,
  normalizeFilters
};
