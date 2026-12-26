"use strict";

const crypto = require("crypto");
const { createMemoryExpertsAdminStore } = require("./admin-experts-store-memory");
const { createMemoryMemberBookingStore } = require("./member-booking-store-memory");

function id() {
  return crypto.randomUUID();
}

// Mirrors the Part 7 seed migrations (knowledge_domains, hos_dimensions).
const KNOWLEDGE_DOMAIN_SEED = [
  ["understanding-the-human-being", "Understanding the Human Being", "मनुष्य को समझना"],
  ["living-well", "Living Well", "बेहतर जीवन जीना"],
  ["meaning-and-inner-development", "Meaning and Inner Development", "जीवन का अर्थ और आंतरिक विकास"],
  ["relationships-and-society", "Relationships and Society", "रिश्ते और समाज"],
  ["future-and-contribution", "Future and Contribution", "भविष्य और योगदान"]
];
const HOS_DIMENSION_SEED = [
  ["body", "Body"],
  ["mind", "Mind"],
  ["emotion", "Emotion"],
  ["energy", "Energy"],
  ["relationships", "Relationships"],
  ["purpose", "Purpose"],
  ["work", "Work & Wealth"],
  ["consciousness", "Consciousness"],
  ["legacy", "Legacy"]
];
const MEMORY_MODULE_UPDATABLE = [
  "title",
  "summary",
  "language",
  "knowledge_domain_id",
  "estimated_minutes",
  "main_media_kind",
  "youtube_video_id",
  "written_content",
  "key_insights",
  "reflection_questions",
  "daily_action",
  "references_list",
  "knowledge_types",
  "author_name",
  "reviewer_name",
  "expert_review_required",
  "expert_type",
  "expert_reviewer_name",
  "last_reviewed_at",
  "rights_confirmed",
  "publication_status",
  "approved_by",
  "approved_at",
  "content_version"
];

// Same columns as MEMBER_MODULE_COLUMNS in auth-store-supabase.js.
const MEMORY_MEMBER_MODULE_COLUMNS = [
  "id",
  "slug",
  "module_code",
  "title",
  "summary",
  "language",
  "estimated_minutes",
  "knowledge_domain_id",
  "main_media_kind",
  "youtube_video_id",
  "written_content",
  "key_insights",
  "reflection_questions",
  "daily_action",
  "references_list",
  "knowledge_types",
  "author_name",
  "reviewer_name",
  "expert_type",
  "expert_reviewer_name",
  "last_reviewed_at",
  "item_kind",
  "publication_status",
  "is_published",
  "access_level",
  "sequence_number"
];

function uniqueViolation(constraint) {
  const err = new Error("duplicate key value violates unique constraint \"" + constraint + "\"");
  err.code = "23505";
  return err;
}

const MEMORY_PATHWAY_UPDATABLE = ["slug", "title", "description", "language", "publication_status"];
const MEMORY_IP_ASSET_UPDATABLE = ["title", "asset_type", "status", "legal_entity", "reference_number", "notes", "archived_at"];

let lastStamp = 0;
/** Strictly increasing ISO time, so two saves in the same millisecond still differ (stale checks). */
function nextStamp() {
  lastStamp = Math.max(Date.now(), lastStamp + 1);
  return new Date(lastStamp).toISOString();
}

function cloneModuleRow(row) {
  const out = { ...row };
  ["key_insights", "reflection_questions", "references_list", "knowledge_types"].forEach(function (key) {
    if (Array.isArray(row[key])) out[key] = row[key].slice();
  });
  return out;
}

function monthBoundsUtc(pMonth) {
  const raw = String(pMonth || "").slice(0, 10);
  const start = new Date(raw + "T00:00:00.000Z");
  const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
  return { start: start.getTime(), end: end.getTime() };
}

/** Same counts as learning_analytics_monthly / _totals (UTC months, date column). */
async function aggregateLearningAnalytics(store, pMonth) {
  const start = String(pMonth || "").slice(0, 7);
  const events = (store._learningAnalytics || []).filter(function (e) {
    return String(e.event_date).slice(0, 7) === start;
  });
  const items = store._learningItems || new Map();
  const domains = await store.listKnowledgeDomains();
  const domainSlug = {};
  domains.forEach(function (d) {
    domainSlug[d.id] = d.slug;
  });
  const count = function (list, name) {
    return list.filter(function (e) {
      return e.event_name === name;
    }).length;
  };
  const byItem = new Map();
  events.forEach(function (e) {
    if (!items.has(e.learning_item_id)) return;
    if (!byItem.has(e.learning_item_id)) byItem.set(e.learning_item_id, []);
    byItem.get(e.learning_item_id).push(e);
  });
  const modules = [];
  byItem.forEach(function (list, itemId) {
    const li = items.get(itemId);
    const completes = count(list, "module_complete");
    modules.push({
      learning_item_id: itemId,
      module_code: li.module_code || null,
      module_slug: li.slug,
      module_title: li.title,
      language: li.language || null,
      knowledge_domain_slug: domainSlug[li.knowledge_domain_id] || null,
      knowledge_types: Array.isArray(li.knowledge_types) ? li.knowledge_types.slice() : null,
      estimated_minutes: li.estimated_minutes != null ? li.estimated_minutes : null,
      start_count: count(list, "module_start"),
      complete_count: completes,
      saved_count: count(list, "module_saved"),
      resume_count: count(list, "learning_resume"),
      practice_open_count: count(list, "related_practice_open"),
      learner_count: new Set(list.map(function (e) {
        return e.anon_id;
      })).size,
      estimated_learning_minutes: completes * (Number(li.estimated_minutes) || 0)
    });
  });
  modules.sort(function (a, b) {
    if (a.module_code && b.module_code) return a.module_code.localeCompare(b.module_code);
    if (a.module_code) return -1;
    if (b.module_code) return 1;
    return String(a.module_slug).localeCompare(String(b.module_slug));
  });
  const days = new Map();
  events.forEach(function (e) {
    if (!days.has(e.anon_id)) days.set(e.anon_id, new Set());
    days.get(e.anon_id).add(e.event_date);
  });
  let returning = 0;
  days.forEach(function (set) {
    if (set.size >= 2) returning += 1;
  });
  const completes = events.filter(function (e) {
    return e.event_name === "module_complete" && items.has(e.learning_item_id);
  });
  const published = Array.from(items.values()).filter(function (li) {
    return li.item_kind === "module" && li.publication_status === "published";
  }).length;
  return {
    modules: modules,
    totals: {
      published_modules: published,
      active_learners: days.size,
      returning_learners: returning,
      repeat_learners: new Set(
        events
          .filter(function (e) {
            return e.event_name === "learning_resume";
          })
          .map(function (e) {
            return e.anon_id;
          })
      ).size,
      start_count: count(events, "module_start"),
      complete_count: count(events, "module_complete"),
      saved_count: count(events, "module_saved"),
      resume_count: count(events, "learning_resume"),
      practice_open_count: count(events, "related_practice_open"),
      estimated_learning_minutes: completes.reduce(function (sum, e) {
        return sum + (Number(items.get(e.learning_item_id).estimated_minutes) || 0);
      }, 0),
      completed_without_minutes: completes.filter(function (e) {
        return items.get(e.learning_item_id).estimated_minutes == null;
      }).length
    }
  };
}

function aggregateMonthlyAnalytics(store, pMonth) {
  const bounds = monthBoundsUtc(pMonth);
  const events = (store._practiceAnalytics || []).filter(function (row) {
    const at = Date.parse(row.created_at);
    return Number.isFinite(at) && at >= bounds.start && at < bounds.end;
  });
  const practices = store._practices || new Map();
  const mediaMap = store._practiceMedia || new Map();
  const byPractice = new Map();
  events.forEach(function (event) {
    const id = event.practice_id;
    if (!byPractice.has(id)) byPractice.set(id, []);
    byPractice.get(id).push(event);
  });
  const rows = [];
  byPractice.forEach(function (list, practiceId) {
    const practice = practices.get(practiceId) || {};
    const media = mediaMap.get(practiceId) || null;
    const bytes =
      media && media.streaming_file_bytes != null ? Number(media.streaming_file_bytes) : null;
    const playCount = list.filter(function (e) {
      return e.event_name === "practice_play";
    }).length;
    const completeCount = list.filter(function (e) {
      return e.event_name === "practice_complete";
    }).length;
    const listeners = {};
    list.forEach(function (e) {
      if (e.anon_id) listeners[e.anon_id] = true;
    });
    rows.push({
      practice_id: practiceId,
      practice_slug: practice.slug || "",
      practice_title: practice.title || "",
      duration_seconds: practice.duration_seconds != null ? Number(practice.duration_seconds) : null,
      open_count: list.filter(function (e) {
        return e.event_name === "practice_open";
      }).length,
      play_count: playCount,
      pause_count: list.filter(function (e) {
        return e.event_name === "practice_pause";
      }).length,
      complete_count: completeCount,
      unique_listener_count: Object.keys(listeners).length,
      streaming_file_bytes: bytes,
      estimated_transfer_bytes: bytes == null ? null : playCount * bytes,
      estimated_listening_minutes: Math.round((completeCount * (Number(practice.duration_seconds) || 0) / 60) * 100) / 100
    });
  });
  rows.sort(function (a, b) {
    return String(a.practice_title).localeCompare(String(b.practice_title)) || String(a.practice_slug).localeCompare(String(b.practice_slug));
  });
  const allListeners = {};
  events.forEach(function (e) {
    if (e.anon_id) allListeners[e.anon_id] = true;
  });
  let transfer = 0;
  let unknown = 0;
  let minutes = 0;
  rows.forEach(function (row) {
    if (row.streaming_file_bytes == null) {
      if (row.play_count > 0) unknown += 1;
    } else {
      transfer += Number(row.estimated_transfer_bytes) || 0;
    }
    minutes += Number(row.estimated_listening_minutes) || 0;
  });
  return {
    practices: rows,
    totals: {
      open_count: events.filter(function (e) {
        return e.event_name === "practice_open";
      }).length,
      play_count: events.filter(function (e) {
        return e.event_name === "practice_play";
      }).length,
      pause_count: events.filter(function (e) {
        return e.event_name === "practice_pause";
      }).length,
      complete_count: events.filter(function (e) {
        return e.event_name === "practice_complete";
      }).length,
      unique_listener_count: Object.keys(allListeners).length,
      estimated_transfer_bytes: transfer,
      transfer_size_unknown_practices: unknown,
      estimated_listening_minutes: Math.round(minutes * 100) / 100
    }
  };
}

function pickPublicLandingRow(row) {
  return {
    slug: row.slug,
    title: row.title,
    summary: row.summary,
    duration_seconds: row.duration_seconds,
    category: row.category,
    difficulty: row.difficulty,
    language: row.language,
    preparation: row.preparation,
    precautions: row.precautions,
    publication_status: row.publication_status,
    metadata: row.metadata && typeof row.metadata === "object" ? row.metadata : {}
  };
}

function createMemoryAuthStore() {
  const users = new Map();
  const contacts = new Map();
  const profiles = new Map();
  const challenges = new Map();
  const sessions = new Map();
  let displaySeq = 0;

  function formatDisplayId(n) {
    return "CSL-M-" + String(n).padStart(6, "0");
  }

  return {
    async findVerifiedContactByEmail(email) {
      for (const row of contacts.values()) {
        if (row.channel === "email" && row.value_normalized === email) return { ...row };
      }
      return null;
    },

    async findUserById(userId) {
      const row = users.get(userId);
      return row ? { ...row } : null;
    },

    async findUserByDisplayId(displayId) {
      for (const row of users.values()) {
        if (row.display_id === displayId) return { ...row };
      }
      return null;
    },

    async findProfileByUserId(userId) {
      const row = profiles.get(userId);
      return row ? { ...row } : null;
    },

    async cancelOpenChallenges(destinationHash, purpose) {
      const now = new Date().toISOString();
      for (const row of challenges.values()) {
        if (
          row.destination_hash === destinationHash &&
          row.purpose === purpose &&
          !row.consumed_at &&
          !row.cancelled_at
        ) {
          row.cancelled_at = now;
        }
      }
    },

    async findLatestOpenChallenge(destinationHash, purpose) {
      let latest = null;
      for (const row of challenges.values()) {
        if (
          row.destination_hash === destinationHash &&
          row.purpose === purpose &&
          !row.consumed_at &&
          !row.cancelled_at
        ) {
          if (!latest || row.created_at > latest.created_at) latest = row;
        }
      }
      return latest ? { ...latest } : null;
    },

    async createChallenge(row) {
      const challenge = {
        id: id(),
        user_id: row.user_id || null,
        channel: row.channel,
        destination_hash: row.destination_hash,
        purpose: row.purpose,
        code_hash: row.code_hash,
        created_at: new Date().toISOString(),
        expires_at: row.expires_at,
        consumed_at: null,
        cancelled_at: null,
        attempt_count: 0,
        max_attempts: row.max_attempts || 5
      };
      challenges.set(challenge.id, challenge);
      return { ...challenge };
    },

    async getChallenge(challengeId) {
      const row = challenges.get(challengeId);
      return row ? { ...row } : null;
    },

    async updateChallenge(challengeId, patch) {
      const row = challenges.get(challengeId);
      if (!row) return null;
      Object.assign(row, patch);
      return { ...row };
    },

    async createUserWithProfileAndContact(input) {
      for (const row of contacts.values()) {
        if (row.channel === "email" && row.value_normalized === input.email) {
          const err = new Error("duplicate_contact");
          err.code = "duplicate_contact";
          throw err;
        }
      }
      displaySeq += 1;
      const userId = input.id || input.user_id || id();
      const now = new Date().toISOString();
      const user = {
        id: userId,
        display_id: formatDisplayId(displaySeq),
        status: "active",
        created_at: now,
        updated_at: now,
        closed_at: null,
        last_login_at: null,
        registration_source: input.registration_source || "web_register"
      };
      users.set(userId, user);
      profiles.set(userId, {
        user_id: userId,
        display_name: input.display_name || null,
        locale: input.locale || null,
        country_code: null,
        timezone: null,
        city: null,
        age_group: null,
        gender: null,
        created_at: now,
        updated_at: now
      });
      const contact = {
        id: id(),
        user_id: userId,
        channel: "email",
        value_normalized: input.email,
        value_display: input.email,
        verified_at: new Date().toISOString(),
        is_primary: true,
        created_at: new Date().toISOString()
      };
      contacts.set(contact.id, contact);
      return { user: { ...user }, profile: { ...profiles.get(userId) }, contact: { ...contact } };
    },

    async createConsentRecords(userId, items) {
      const consents = this._consents || (this._consents = new Map());
      const created = [];
      const self = this;
      for (const item of items || []) {
        const row = {
          id: id(),
          user_id: userId,
          purpose: item.purpose,
          policy_version: item.policy_version || "v1",
          granted_at: new Date().toISOString(),
          revoked_at: null,
          source: item.source || "register"
        };
        consents.set(row.id, row);
        created.push({ ...row });
        await self.appendConsentEvent({
          user_id: userId,
          consent_type: item.purpose,
          action: "accepted",
          notice_version: item.policy_version || "v1",
          source: item.source || "register"
        });
      }
      return created;
    },

    async appendConsentEvent(row) {
      const events = this._consentEvents || (this._consentEvents = new Map());
      const event = {
        id: id(),
        user_id: row.user_id,
        consent_type: row.consent_type,
        action: row.action,
        occurred_at: row.occurred_at || new Date().toISOString(),
        notice_version: row.notice_version || "v1",
        source: row.source || "account_settings"
      };
      events.set(event.id, event);
      return { ...event };
    },

    async listConsentEvents(userId) {
      const events = this._consentEvents || (this._consentEvents = new Map());
      return Array.from(events.values())
        .filter(function (e) {
          return e.user_id === userId;
        })
        .sort(function (a, b) {
          return a.occurred_at < b.occurred_at ? 1 : -1;
        })
        .map(function (e) {
          return { ...e };
        });
    },

    async getNotificationPreferences(userId) {
      const map = this._notifPrefs || (this._notifPrefs = new Map());
      const row = map.get(userId);
      return row ? { ...row } : null;
    },

    async upsertNotificationPreferences(userId, prefs) {
      const map = this._notifPrefs || (this._notifPrefs = new Map());
      const row = Object.assign(
        {
          user_id: userId,
          wellness_emails: false,
          whatsapp_updates: false,
          daily_practice_reminders: false,
          course_program_offers: false,
          optional_analytics: false
        },
        map.get(userId) || {},
        prefs || {},
        { user_id: userId, updated_at: new Date().toISOString() }
      );
      map.set(userId, row);
      return { ...row };
    },

    async listSessionsForUser(userId) {
      return Array.from(sessions.values())
        .filter(function (s) {
          return s.user_id === userId;
        })
        .sort(function (a, b) {
          const aUse = a.last_used_at || a.created_at;
          const bUse = b.last_used_at || b.created_at;
          return aUse < bUse ? 1 : -1;
        })
        .map(function (s) {
          return {
            id: s.id,
            created_at: s.created_at,
            expires_at: s.expires_at,
            revoked_at: s.revoked_at,
            user_agent: s.user_agent,
            device_label: s.device_label,
            last_used_at: s.last_used_at,
            session_kind: s.session_kind
          };
        });
    },

    async createPrivacyRequest(userId, kind) {
      const map = this._privacyRequests || (this._privacyRequests = new Map());
      const row = {
        id: id(),
        user_id: userId,
        request_kind: kind,
        status: "received",
        created_at: new Date().toISOString(),
        closed_at: null
      };
      map.set(row.id, row);
      return { ...row };
    },

    async listPrivacyRequests(userId) {
      const map = this._privacyRequests || (this._privacyRequests = new Map());
      return Array.from(map.values())
        .filter(function (r) {
          return r.user_id === userId;
        })
        .sort(function (a, b) {
          return a.created_at < b.created_at ? 1 : -1;
        })
        .map(function (r) {
          return { ...r };
        });
    },

    async getOpenDeletionRequest(userId) {
      const map = this._deletionRequests || (this._deletionRequests = new Map());
      let open = null;
      for (const row of map.values()) {
        if (
          row.user_id === userId &&
          row.status !== "completed" &&
          row.status !== "cancelled"
        ) {
          if (!open || row.created_at > open.created_at) open = row;
        }
      }
      return open ? { ...open } : null;
    },

    async createDeletionRequest(userId) {
      const map = this._deletionRequests || (this._deletionRequests = new Map());
      const now = new Date().toISOString();
      const row = {
        id: id(),
        user_id: userId,
        status: "started",
        effects_acknowledged_at: null,
        identity_verified_at: null,
        confirmed_at: null,
        sessions_revoked_at: null,
        optional_messages_stopped_at: null,
        recurring_charges_stop_marked_at: null,
        completed_at: null,
        cancelled_at: null,
        created_at: now,
        updated_at: now
      };
      map.set(row.id, row);
      return { ...row };
    },

    async updateDeletionRequest(idValue, patch) {
      const map = this._deletionRequests || (this._deletionRequests = new Map());
      const row = map.get(idValue);
      if (!row) return null;
      Object.assign(row, patch, { updated_at: new Date().toISOString() });
      return { ...row };
    },

    async getPrimaryEmail(userId) {
      for (const row of contacts.values()) {
        if (row.user_id === userId && row.channel === "email" && row.is_primary) {
          return row.value_normalized;
        }
      }
      for (const row of contacts.values()) {
        if (row.user_id === userId && row.channel === "email") return row.value_normalized;
      }
      return null;
    },

    async updateProfile(userId, patch) {
      const row = profiles.get(userId);
      if (!row) return null;
      const allowed = [
        "display_name",
        "locale",
        "country_code",
        "timezone",
        "city",
        "age_group",
        "gender"
      ];
      allowed.forEach(function (key) {
        if (Object.prototype.hasOwnProperty.call(patch, key)) {
          row[key] = patch[key];
        }
      });
      row.updated_at = new Date().toISOString();
      return { ...row };
    },

    async updateUser(userId, patch) {
      const row = users.get(userId);
      if (!row) return null;
      const allowed = ["last_login_at", "updated_at", "status", "closed_at"];
      allowed.forEach(function (key) {
        if (Object.prototype.hasOwnProperty.call(patch, key)) {
          row[key] = patch[key];
        }
      });
      if (!Object.prototype.hasOwnProperty.call(patch, "updated_at")) {
        row.updated_at = new Date().toISOString();
      }
      return { ...row };
    },

    async getPreference(userId, key) {
      const prefs = this._prefs || (this._prefs = new Map());
      const row = prefs.get(userId + "::" + key);
      return row ? { ...row } : null;
    },

    async upsertPreference(userId, key, value) {
      const prefs = this._prefs || (this._prefs = new Map());
      const mapKey = userId + "::" + key;
      const row = {
        id: (prefs.get(mapKey) && prefs.get(mapKey).id) || id(),
        user_id: userId,
        preference_key: key,
        preference_value: value,
        updated_at: new Date().toISOString()
      };
      prefs.set(mapKey, row);
      return { ...row };
    },

    async createSession(row) {
      const now = new Date().toISOString();
      const session = {
        id: id(),
        user_id: row.user_id,
        token_hash: row.token_hash,
        created_at: now,
        expires_at: row.expires_at,
        revoked_at: null,
        user_agent: row.user_agent || null,
        ip_hash: row.ip_hash || null,
        device_key: row.device_key || null,
        device_label: row.device_label || null,
        last_used_at: row.last_used_at || now,
        session_kind: row.session_kind || "member",
        reauth_at: row.reauth_at || null,
        mfa_verified_at: row.mfa_verified_at || null
      };
      sessions.set(session.id, session);
      return { ...session };
    },

    async findSessionByTokenHash(tokenHash) {
      for (const row of sessions.values()) {
        if (row.token_hash === tokenHash) return { ...row };
      }
      return null;
    },

    async touchSession(sessionId, patch) {
      const row = sessions.get(sessionId);
      if (!row) return null;
      if (patch.last_used_at) row.last_used_at = patch.last_used_at;
      if (patch.expires_at) row.expires_at = patch.expires_at;
      if (Object.prototype.hasOwnProperty.call(patch, "reauth_at")) {
        row.reauth_at = patch.reauth_at;
      }
      if (Object.prototype.hasOwnProperty.call(patch, "mfa_verified_at")) {
        row.mfa_verified_at = patch.mfa_verified_at;
      }
      if (patch.device_key) row.device_key = patch.device_key;
      if (patch.device_label) row.device_label = patch.device_label;
      return { ...row };
    },

    async userHasStaffRole(userId) {
      const roles = this._roles || (this._roles = new Map());
      for (const row of roles.values()) {
        if (
          row.user_id === userId &&
          !row.revoked_at &&
          (row.role === "admin" ||
            row.role === "expert" ||
            row.role === "staff" ||
            row.role === "instructor")
        ) {
          return true;
        }
      }
      return false;
    },

    async grantRole(userId, role, adminSubRole) {
      const roles = this._roles || (this._roles = new Map());
      const row = {
        id: id(),
        user_id: userId,
        role: role,
        permission: "access",
        admin_sub_role: adminSubRole || null,
        revoked_at: null,
        granted_at: new Date().toISOString()
      };
      roles.set(row.id, row);
      return { ...row };
    },

    async listRoleGrants(userId) {
      const roles = this._roles || (this._roles = new Map());
      return Array.from(roles.values())
        .filter(function (row) {
          return row.user_id === userId && !row.revoked_at;
        })
        .map(function (row) {
          return { ...row };
        });
    },

    async countUnreadNotifications(userId) {
      const list = this._notifications || (this._notifications = []);
      return list.filter(function (row) {
        return row.user_id === userId && row.status === "unread";
      }).length;
    },

    async listNotificationsForUser(userId, opts) {
      const list = this._notifications || (this._notifications = []);
      const limit = (opts && opts.limit) || 30;
      return list
        .filter(function (row) {
          return row.user_id === userId;
        })
        .sort(function (a, b) {
          return String(b.created_at || "").localeCompare(String(a.created_at || ""));
        })
        .slice(0, limit)
        .map(function (row) {
          return { ...row };
        });
    },

    async createNotification(row) {
      const list = this._notifications || (this._notifications = []);
      const saved = {
        id: id(),
        user_id: row.user_id,
        channel: row.channel || "in_app",
        title: row.title,
        body: row.body || "",
        status: row.status || "unread",
        related_kind: row.related_kind || null,
        related_id: row.related_id || null,
        metadata: row.metadata || {},
        created_at: new Date().toISOString(),
        read_at: null
      };
      list.unshift(saved);
      return { ...saved };
    },

    async markNotificationRead(userId, notificationId) {
      const list = this._notifications || (this._notifications = []);
      for (let i = 0; i < list.length; i += 1) {
        if (list[i].user_id === userId && list[i].id === notificationId) {
          list[i].status = "read";
          list[i].read_at = new Date().toISOString();
          return { ...list[i] };
        }
      }
      return null;
    },

    async markAllNotificationsRead(userId) {
      const list = this._notifications || (this._notifications = []);
      let count = 0;
      for (let i = 0; i < list.length; i += 1) {
        if (list[i].user_id === userId && list[i].status === "unread") {
          list[i].status = "read";
          list[i].read_at = new Date().toISOString();
          count += 1;
        }
      }
      return count;
    },

    async getMfaSecret(userId) {
      const map = this._mfa || (this._mfa = new Map());
      const row = map.get(userId);
      return row && !row.disabled_at ? { ...row } : null;
    },

    async upsertMfaSecret(userId, secretEncrypted) {
      const map = this._mfa || (this._mfa = new Map());
      const row = {
        user_id: userId,
        secret_encrypted: secretEncrypted,
        enrolled_at: new Date().toISOString(),
        last_verified_at: null,
        disabled_at: null
      };
      map.set(userId, row);
      return { ...row };
    },

    async touchMfaVerified(userId) {
      const map = this._mfa || (this._mfa = new Map());
      const row = map.get(userId);
      if (!row) return null;
      row.last_verified_at = new Date().toISOString();
      return { ...row };
    },

    async listEntitlementsForUser(userId) {
      const map = this._entitlements || (this._entitlements = new Map());
      return Array.from(map.values())
        .filter(function (row) {
          return row.user_id === userId;
        })
        .map(function (row) {
          return { ...row };
        });
    },

    async getFeaturedForDate(scheduleDate) {
      const map = this._featured || (this._featured = new Map());
      for (const row of map.values()) {
        if (row.schedule_date === scheduleDate && row.is_published !== false) return { ...row };
      }
      return null;
    },

    async getPracticeById(practiceId) {
      const map = this._practices || (this._practices = new Map());
      const row = map.get(practiceId);
      return row ? { ...row } : null;
    },

    async getPracticeBySlug(slug) {
      const map = this._practices || (this._practices = new Map());
      for (const row of map.values()) {
        if (row.slug === slug) return { ...row };
      }
      return null;
    },

    async listPracticesByIdsOrSlugs(opts) {
      const map = this._practices || (this._practices = new Map());
      const ids = {};
      const slugs = {};
      ((opts && opts.ids) || []).forEach(function (id) {
        if (id) ids[String(id)] = true;
      });
      ((opts && opts.slugs) || []).forEach(function (slug) {
        if (slug) slugs[String(slug)] = true;
      });
      const limit = (opts && opts.limit) || 200;
      return Array.from(map.values())
        .filter(function (row) {
          return !!(row && (ids[row.id] || slugs[row.slug]));
        })
        .slice(0, limit)
        .map(function (row) {
          return { ...row };
        });
    },

    async getPublishedPracticeLanding(slug) {
      const row = await this.getPracticeBySlug(slug);
      if (!row || row.publication_status !== "published") return null;
      return pickPublicLandingRow(row);
    },

    async getPracticeLandingStatus(slug) {
      const row = await this.getPracticeBySlug(slug);
      if (!row) return null;
      return { slug: row.slug, publication_status: row.publication_status };
    },

    async listPublishedPracticeLandings(limit) {
      const map = this._practices || (this._practices = new Map());
      return Array.from(map.values())
        .filter(function (row) {
          return row && row.publication_status === "published";
        })
        .sort(function (a, b) {
          return (a.sort_order || 0) - (b.sort_order || 0) || String(a.title).localeCompare(String(b.title));
        })
        .slice(0, limit || 200)
        .map(pickPublicLandingRow);
    },

    async listPublishedPracticeLandingSlugs(limit) {
      const map = this._practices || (this._practices = new Map());
      return Array.from(map.values())
        .filter(function (row) {
          return row && row.publication_status === "published";
        })
        .sort(function (a, b) {
          return (a.sort_order || 0) - (b.sort_order || 0);
        })
        .slice(0, limit || 200)
        .map(function (row) {
          return { slug: row.slug, publication_status: row.publication_status };
        });
    },

    async listPublishedPractices(limit) {
      const map = this._practices || (this._practices = new Map());
      return Array.from(map.values())
        .filter(function (row) {
          return row.is_published !== false;
        })
        .sort(function (a, b) {
          return (a.sort_order || 0) - (b.sort_order || 0);
        })
        .slice(0, limit || 8)
        .map(function (row) {
          return { ...row };
        });
    },

    async listPublishedLibraryPractices(limit) {
      const map = this._practices || (this._practices = new Map());
      return Array.from(map.values())
        .filter(function (row) {
          return row && row.publication_status === "published";
        })
        .sort(function (a, b) {
          return (a.sort_order || 0) - (b.sort_order || 0) || String(a.title).localeCompare(String(b.title));
        })
        .slice(0, limit || 200)
        .map(function (row) {
          return { ...row };
        });
    },

    async listPracticesAdmin(opts) {
      const map = this._practices || (this._practices = new Map());
      const limit = (opts && opts.limit) || 200;
      return Array.from(map.values())
        .sort(function (a, b) {
          return (a.sort_order || 0) - (b.sort_order || 0) || String(a.title).localeCompare(String(b.title));
        })
        .slice(0, limit)
        .map(function (row) {
          return { ...row };
        });
    },

    async createPractice(row) {
      const map = this._practices || (this._practices = new Map());
      const practice = Object.assign(
        {
          id: id(),
          is_published: false,
          publication_status: "draft",
          publish_date: null,
          sort_order: 0,
          metadata: {},
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString()
        },
        row || {}
      );
      map.set(practice.id, practice);
      return { ...practice };
    },

    async updatePractice(practiceId, patch) {
      const map = this._practices || (this._practices = new Map());
      const existing = map.get(practiceId);
      if (!existing) throw new Error("practice_not_found");
      const next = Object.assign({}, existing, patch || {}, {
        updated_at: new Date().toISOString()
      });
      if (next.publication_status === "published") next.is_published = true;
      if (
        next.publication_status === "draft" ||
        next.publication_status === "unpublished" ||
        next.publication_status === "archived" ||
        next.publication_status === "review"
      ) {
        if (next.publication_status !== "published") next.is_published = false;
      }
      map.set(practiceId, next);
      return { ...next };
    },

    async getPracticeMedia(practiceId) {
      const map = this._practiceMedia || (this._practiceMedia = new Map());
      const row = map.get(practiceId);
      return row ? { ...row } : null;
    },

    async upsertPracticeMedia(row) {
      const map = this._practiceMedia || (this._practiceMedia = new Map());
      const practiceId = row.practice_id;
      const existing = map.get(practiceId) || {
        id: id(),
        practice_id: practiceId,
        content_version: 1,
        rights_confirmed: false,
        created_at: new Date().toISOString()
      };
      const next = Object.assign({}, existing, row, {
        practice_id: practiceId,
        updated_at: new Date().toISOString()
      });
      map.set(practiceId, next);
      return { ...next };
    },

    async getLearningItemById(itemId) {
      const map = this._learningItems || (this._learningItems = new Map());
      const row = map.get(itemId);
      return row ? { ...row } : null;
    },

    async getLearningItemBySlug(slug) {
      const map = this._learningItems || (this._learningItems = new Map());
      for (const row of map.values()) {
        if (row.slug === slug) return { ...row };
      }
      return null;
    },

    _taxonomy() {
      if (!this._knowledgeDomains) {
        this._knowledgeDomains = KNOWLEDGE_DOMAIN_SEED.map(function (row, index) {
          return { id: id(), slug: row[0], title_en: row[1], title_hi: row[2], sort_order: index + 1 };
        });
      }
      if (!this._hosDimensions) {
        this._hosDimensions = HOS_DIMENSION_SEED.map(function (row, index) {
          return { id: id(), key: row[0], title_en: row[1], title_hi: null, sort_order: index + 1 };
        });
      }
      return { domains: this._knowledgeDomains, dimensions: this._hosDimensions };
    },

    _moduleLinks() {
      if (!this._learningItemLinks) {
        this._learningItemLinks = { dimensions: new Map(), practices: new Map(), related: new Map() };
      }
      return this._learningItemLinks;
    },

    async listKnowledgeDomains() {
      return this._taxonomy().domains.map(function (row) {
        return { ...row };
      });
    },

    async listHosDimensions() {
      return this._taxonomy().dimensions.map(function (row) {
        return { ...row };
      });
    },

    async listModulesAdmin(opts) {
      const map = this._learningItems || (this._learningItems = new Map());
      const limit = (opts && opts.limit) || 500;
      return Array.from(map.values())
        .filter(function (row) {
          if (row.item_kind !== "module") return false;
          if (opts && opts.status && row.publication_status !== opts.status) return false;
          if (opts && opts.knowledge_domain_id && row.knowledge_domain_id !== opts.knowledge_domain_id) {
            return false;
          }
          return true;
        })
        .sort(function (a, b) {
          return (a.sequence_number || 0) - (b.sequence_number || 0);
        })
        .slice(0, limit)
        .map(cloneModuleRow);
    },

    async getModuleById(moduleId) {
      const map = this._learningItems || (this._learningItems = new Map());
      const row = map.get(moduleId);
      return row && row.item_kind === "module" ? cloneModuleRow(row) : null;
    },

    async findLearningItemBySlug(slug) {
      const map = this._learningItems || (this._learningItems = new Map());
      for (const row of map.values()) {
        if (row.slug === slug) return { id: row.id, slug: row.slug, item_kind: row.item_kind };
      }
      return null;
    },

    async findLearningItemBySequence(sequenceNumber) {
      const map = this._learningItems || (this._learningItems = new Map());
      for (const row of map.values()) {
        if (row.sequence_number != null && Number(row.sequence_number) === Number(sequenceNumber)) {
          return { id: row.id, sequence_number: row.sequence_number, module_code: row.module_code || null };
        }
      }
      return null;
    },

    async findLearningItemByModuleCode(moduleCode) {
      const map = this._learningItems || (this._learningItems = new Map());
      for (const row of map.values()) {
        if (row.module_code === moduleCode) {
          return { id: row.id, sequence_number: row.sequence_number, module_code: row.module_code };
        }
      }
      return null;
    },

    async getMaxSequenceNumber() {
      const map = this._learningItems || (this._learningItems = new Map());
      let max = 0;
      for (const row of map.values()) {
        if (row.sequence_number != null && Number(row.sequence_number) > max) max = Number(row.sequence_number);
      }
      return max;
    },

    async createModule(row) {
      const map = this._learningItems || (this._learningItems = new Map());
      for (const existing of map.values()) {
        if (existing.slug === row.slug) throw uniqueViolation("learning_items_slug_unique");
        if (existing.sequence_number != null && Number(existing.sequence_number) === Number(row.sequence_number)) {
          throw uniqueViolation("learning_items_sequence_number_uidx");
        }
        if (existing.module_code && existing.module_code === row.module_code) {
          throw uniqueViolation("learning_items_module_code_uidx");
        }
      }
      const now = new Date().toISOString();
      const item = {
        id: id(),
        slug: row.slug,
        title: row.title,
        summary: row.summary != null ? row.summary : null,
        item_kind: "module",
        is_published: false,
        sort_order: row.sequence_number,
        metadata: {},
        created_at: now,
        updated_at: now,
        module_code: row.module_code,
        sequence_number: row.sequence_number,
        language: row.language,
        knowledge_domain_id: row.knowledge_domain_id || null,
        publication_status: "draft",
        access_level: "free_member",
        estimated_minutes: row.estimated_minutes != null ? row.estimated_minutes : null,
        main_media_kind: "none",
        youtube_video_id: null,
        media_id: null,
        written_content: null,
        key_insights: null,
        reflection_questions: null,
        daily_action: null,
        references_list: null,
        knowledge_types: null,
        author_name: null,
        reviewer_name: null,
        expert_review_required: false,
        expert_type: null,
        expert_reviewer_name: null,
        last_reviewed_at: null,
        rights_confirmed: false,
        approved_by: null,
        approved_at: null,
        content_version: 1,
        published_at: null,
        translation_group_id: null
      };
      map.set(item.id, item);
      return cloneModuleRow(item);
    },

    async updateModule(moduleId, patch, opts) {
      const map = this._learningItems || (this._learningItems = new Map());
      const existing = map.get(moduleId);
      if (!existing || existing.item_kind !== "module") return null;
      if (opts && opts.expected_status && existing.publication_status !== opts.expected_status) return null;
      if (
        opts &&
        opts.expected_content_version != null &&
        Number(existing.content_version) !== Number(opts.expected_content_version)
      ) {
        return null;
      }
      const next = { ...existing, updated_at: new Date().toISOString() };
      MEMORY_MODULE_UPDATABLE.forEach(function (key) {
        if (patch && Object.prototype.hasOwnProperty.call(patch, key)) {
          next[key] = Array.isArray(patch[key]) ? patch[key].slice() : patch[key];
        }
      });
      // Same as learning_items_a_sync_publication_trg.
      next.is_published = next.publication_status === "published";
      if (next.is_published && !next.published_at) next.published_at = new Date().toISOString();
      map.set(moduleId, next);
      return cloneModuleRow(next);
    },

    async listModuleLinks(moduleId) {
      const links = this._moduleLinks();
      return {
        dimension_ids: Array.from(links.dimensions.get(moduleId) || []),
        practice_ids: Array.from(links.practices.get(moduleId) || []),
        related_ids: Array.from(links.related.get(moduleId) || [])
      };
    },

    async replaceModuleLinkSet(moduleId, kind, ids) {
      const links = this._moduleLinks();
      if (!links[kind]) throw new Error("unknown_link_kind");
      links[kind].set(moduleId, new Set(Array.isArray(ids) ? ids : []));
    },

    async findLearningItemsForImport(filters) {
      const map = this._learningItems || (this._learningItems = new Map());
      const sequences = ((filters && filters.sequence_numbers) || []).map(Number);
      const codes = (filters && filters.module_codes) || [];
      const slugs = (filters && filters.slugs) || [];
      return Array.from(map.values())
        .filter(function (row) {
          return (
            (row.sequence_number != null && sequences.indexOf(Number(row.sequence_number)) !== -1) ||
            (row.module_code && codes.indexOf(row.module_code) !== -1) ||
            slugs.indexOf(row.slug) !== -1
          );
        })
        .map(function (row) {
          return {
            id: row.id,
            slug: row.slug,
            title: row.title,
            item_kind: row.item_kind,
            sequence_number: row.sequence_number != null ? row.sequence_number : null,
            module_code: row.module_code || null,
            knowledge_domain_id: row.knowledge_domain_id || null,
            publication_status: row.publication_status || null
          };
        });
    },

    async listModuleIdsWithDimensions(ids) {
      const dims = this._moduleLinks().dimensions;
      return (Array.isArray(ids) ? ids : []).filter(function (moduleId) {
        const set = dims.get(moduleId);
        return !!(set && set.size);
      });
    },

    async listPublishedLibraryModules(limit) {
      const map = this._learningItems || (this._learningItems = new Map());
      return Array.from(map.values())
        .filter(function (row) {
          return row.item_kind === "module" && row.publication_status === "published" && row.is_published === true;
        })
        .sort(function (a, b) {
          return (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0);
        })
        .slice(0, limit || 500)
        .map(function (row) {
          return {
            id: row.id,
            slug: row.slug,
            module_code: row.module_code || null,
            title: row.title,
            summary: row.summary != null ? row.summary : null,
            language: row.language || null,
            estimated_minutes: row.estimated_minutes != null ? row.estimated_minutes : null,
            knowledge_domain_id: row.knowledge_domain_id || null,
            main_media_kind: row.main_media_kind || "none",
            knowledge_types: Array.isArray(row.knowledge_types) ? row.knowledge_types.slice() : null,
            item_kind: row.item_kind,
            publication_status: row.publication_status,
            is_published: row.is_published,
            access_level: row.access_level || null,
            sort_order: row.sort_order,
            sequence_number: row.sequence_number != null ? row.sequence_number : null
          };
        });
    },

    async listLearningItemDimensionLinks(ids) {
      const dims = this._moduleLinks().dimensions;
      const out = [];
      (Array.isArray(ids) ? ids : []).forEach(function (itemId) {
        Array.from(dims.get(itemId) || []).forEach(function (dimensionId) {
          out.push({ learning_item_id: itemId, dimension_id: dimensionId });
        });
      });
      return out;
    },

    async listLearningProgressForUser(userId, limit) {
      const map = this._contentProgress || (this._contentProgress = new Map());
      return Array.from(map.values())
        .filter(function (row) {
          return row.user_id === userId && (row.content_kind === "learning_item" || row.content_kind === "module");
        })
        .slice(0, limit || 1000)
        .map(function (row) {
          return {
            content_kind: row.content_kind,
            content_key: row.content_key,
            content_id: row.content_id || null,
            declared_completed_at: row.declared_completed_at || null,
            updated_at: row.updated_at || null
          };
        });
    },

    async listSavedLearningItemsForUser(userId, limit) {
      const map = this._savedItems || (this._savedItems = new Map());
      return Array.from(map.values())
        .filter(function (row) {
          return row.user_id === userId && row.item_kind === "learning_item";
        })
        .slice(0, limit || 1000)
        .map(function (row) {
          return { item_id: row.item_id, item_key: row.item_key || null, saved_at: row.saved_at || null };
        });
    },

    async listRecentlyViewedLearningForUser(userId, limit) {
      const map = this._recentlyViewed || (this._recentlyViewed = new Map());
      return Array.from(map.values())
        .filter(function (row) {
          return row.user_id === userId && row.item_kind === "learning_item";
        })
        .slice(0, limit || 1000)
        .map(function (row) {
          return { item_id: row.item_id, item_key: row.item_key || null, viewed_at: row.viewed_at || null };
        });
    },

    async listPublishedModuleIndex(limit) {
      const map = this._learningItems || (this._learningItems = new Map());
      return Array.from(map.values())
        .filter(function (row) {
          return row.item_kind === "module" && row.publication_status === "published" && row.is_published === true;
        })
        .sort(function (a, b) {
          return (Number(a.sequence_number) || 0) - (Number(b.sequence_number) || 0);
        })
        .slice(0, limit || 500)
        .map(function (row) {
          return {
            id: row.id,
            slug: row.slug,
            title: row.title,
            language: row.language || null,
            estimated_minutes: row.estimated_minutes != null ? row.estimated_minutes : null,
            knowledge_domain_id: row.knowledge_domain_id || null,
            sequence_number: row.sequence_number != null ? row.sequence_number : null,
            item_kind: row.item_kind,
            publication_status: row.publication_status,
            is_published: row.is_published,
            access_level: row.access_level || null
          };
        });
    },

    async getPublishedModuleForMember(slug) {
      const map = this._learningItems || (this._learningItems = new Map());
      for (const row of map.values()) {
        if (
          row.slug === slug &&
          row.item_kind === "module" &&
          row.publication_status === "published" &&
          row.is_published === true &&
          row.access_level === "free_member"
        ) {
          const out = {};
          MEMORY_MEMBER_MODULE_COLUMNS.forEach(function (key) {
            const value = row[key];
            out[key] = Array.isArray(value) ? value.slice() : value === undefined ? null : value;
          });
          return out;
        }
      }
      return null;
    },

    async listPublishedPracticesByIds(ids) {
      const wanted = new Set((Array.isArray(ids) ? ids : []).slice(0, 100));
      return Array.from((this._practices || new Map()).values())
        .filter(function (row) {
          return wanted.has(row.id) && row.publication_status === "published" && row.is_published === true;
        })
        .map(function (row) {
          return {
            id: row.id,
            slug: row.slug,
            title: row.title,
            duration_seconds: row.duration_seconds != null ? row.duration_seconds : null,
            publication_status: row.publication_status,
            is_published: row.is_published,
            sort_order: row.sort_order != null ? row.sort_order : 0
          };
        });
    },

    async listPublishedModulesByIds(ids) {
      const wanted = new Set((Array.isArray(ids) ? ids : []).slice(0, 100));
      return (await this.listPublishedLibraryModules(500)).filter(function (row) {
        return wanted.has(row.id);
      });
    },

    async listPublishedModulesInDomain(domainId) {
      const map = this._learningItems || (this._learningItems = new Map());
      return Array.from(map.values())
        .filter(function (row) {
          return (
            row.knowledge_domain_id === domainId &&
            row.item_kind === "module" &&
            row.publication_status === "published" &&
            row.is_published === true
          );
        })
        .sort(function (a, b) {
          return (Number(a.sequence_number) || 0) - (Number(b.sequence_number) || 0);
        })
        .slice(0, 500)
        .map(function (row) {
          return {
            id: row.id,
            slug: row.slug,
            title: row.title,
            language: row.language || null,
            sequence_number: row.sequence_number != null ? row.sequence_number : null,
            item_kind: row.item_kind,
            publication_status: row.publication_status,
            is_published: row.is_published,
            access_level: row.access_level || null
          };
        });
    },

    async setLearningDeclaredCompletion(userId, patch) {
      const map = this._contentProgress || (this._contentProgress = new Map());
      const key = userId + "::learning_item::" + patch.content_key;
      const prev = map.get(key) || {
        id: id(),
        user_id: userId,
        content_kind: "learning_item",
        content_key: patch.content_key,
        progress_pct: 0,
        position_seconds: 0,
        playback_seconds: 0,
        completed: false,
        completed_on: null,
        completed_at: null,
        metadata: {}
      };
      const saved = Object.assign({}, prev, {
        content_id: patch.content_id || prev.content_id || null,
        declared_completed_at: patch.declared_completed_at || null,
        updated_at: new Date().toISOString()
      });
      map.set(key, saved);
      return {
        content_kind: saved.content_kind,
        content_key: saved.content_key,
        content_id: saved.content_id,
        declared_completed_at: saved.declared_completed_at,
        updated_at: saved.updated_at
      };
    },

    async listModuleLinkOptions() {
      const practices = Array.from((this._practices || new Map()).values())
        .filter(function (row) {
          return row.publication_status === "published";
        })
        .sort(function (a, b) {
          return String(a.title || "").localeCompare(String(b.title || ""));
        })
        .slice(0, 500)
        .map(function (row) {
          return { id: row.id, slug: row.slug, title: row.title };
        });
      const modules = Array.from((this._learningItems || new Map()).values())
        .filter(function (row) {
          return row.item_kind === "module";
        })
        .sort(function (a, b) {
          return (a.sequence_number || 0) - (b.sequence_number || 0);
        })
        .slice(0, 1000)
        .map(function (row) {
          return { id: row.id, slug: row.slug, title: row.title, module_code: row.module_code || null };
        });
      return { practices: practices, modules: modules };
    },

    async listPracticePublicationByIds(ids) {
      const map = this._practices || (this._practices = new Map());
      const wanted = Array.isArray(ids) ? ids : [];
      return wanted
        .map(function (practiceId) {
          return map.get(practiceId);
        })
        .filter(Boolean)
        .map(function (row) {
          return {
            id: row.id,
            slug: row.slug,
            title: row.title,
            publication_status: row.publication_status
          };
        });
    },

    async listLearningItemKindsByIds(ids) {
      const map = this._learningItems || (this._learningItems = new Map());
      const wanted = Array.isArray(ids) ? ids : [];
      return wanted
        .map(function (itemId) {
          return map.get(itemId);
        })
        .filter(Boolean)
        .map(function (row) {
          return {
            id: row.id,
            slug: row.slug,
            title: row.title,
            item_kind: row.item_kind,
            publication_status: row.publication_status || null
          };
        });
    },

    // ---- Part 7 Step 9: learning pathways ------------------------------------

    _pathwayMap() {
      return this._pathways || (this._pathways = new Map());
    },

    _pathwayItemRows() {
      return this._pathwayItems || (this._pathwayItems = []);
    },

    async listPathwaysAdmin(opts) {
      return Array.from(this._pathwayMap().values())
        .filter(function (row) {
          return !(opts && opts.status) || row.publication_status === opts.status;
        })
        .sort(function (a, b) {
          return (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0);
        })
        .slice(0, (opts && opts.limit) || 500)
        .map(function (row) {
          return { ...row };
        });
    },

    async getPathwayById(pathwayId) {
      const row = this._pathwayMap().get(pathwayId);
      return row ? { ...row } : null;
    },

    async findPathwayBySlug(slug) {
      for (const row of this._pathwayMap().values()) {
        if (row.slug === slug) return { id: row.id, slug: row.slug };
      }
      return null;
    },

    async createPathway(row) {
      const map = this._pathwayMap();
      for (const existing of map.values()) {
        if (existing.slug === row.slug) throw uniqueViolation("learning_pathways_slug_unique");
      }
      const item = {
        id: id(),
        slug: row.slug,
        title: row.title,
        description: row.description != null ? row.description : null,
        publication_status: "draft",
        sort_order: 0,
        language: row.language,
        updated_at: nextStamp()
      };
      map.set(item.id, item);
      return { ...item };
    },

    async updatePathway(pathwayId, patch, opts) {
      const map = this._pathwayMap();
      const existing = map.get(pathwayId);
      if (!existing) return null;
      if (opts && opts.expected_status && existing.publication_status !== opts.expected_status) return null;
      if (opts && opts.expected_updated_at && String(existing.updated_at) !== String(opts.expected_updated_at)) return null;
      if (patch && patch.slug && patch.slug !== existing.slug) {
        for (const other of map.values()) {
          if (other.id !== pathwayId && other.slug === patch.slug) throw uniqueViolation("learning_pathways_slug_unique");
        }
      }
      const next = { ...existing };
      MEMORY_PATHWAY_UPDATABLE.forEach(function (key) {
        if (patch && Object.prototype.hasOwnProperty.call(patch, key)) next[key] = patch[key];
      });
      next.updated_at = nextStamp();
      map.set(pathwayId, next);
      return { ...next };
    },

    async listPathwayItems(pathwayIds) {
      const wanted = new Set((Array.isArray(pathwayIds) ? pathwayIds : []).map(String));
      return this._pathwayItemRows()
        .filter(function (row) {
          return wanted.has(String(row.pathway_id));
        })
        .sort(function (a, b) {
          return a.position - b.position;
        })
        .map(function (row) {
          return { ...row };
        });
    },

    async listPathwayIdsForItem(itemId) {
      return this._pathwayItemRows()
        .filter(function (row) {
          return String(row.learning_item_id) === String(itemId);
        })
        .map(function (row) {
          return row.pathway_id;
        });
    },

    async replacePathwayItems(pathwayId, ids) {
      const list = Array.isArray(ids) ? ids : [];
      if (new Set(list.map(String)).size !== list.length) throw uniqueViolation("learning_pathway_items_pkey");
      const kept = this._pathwayItemRows().filter(function (row) {
        return String(row.pathway_id) !== String(pathwayId);
      });
      list.forEach(function (itemId, index) {
        kept.push({ pathway_id: pathwayId, learning_item_id: itemId, position: index + 1 });
      });
      this._pathwayItems = kept;
    },

    async listModuleStatusByIds(ids) {
      const map = this._learningItems || (this._learningItems = new Map());
      return (Array.isArray(ids) ? ids : [])
        .map(function (itemId) {
          return map.get(itemId);
        })
        .filter(Boolean)
        .map(function (row) {
          return {
            id: row.id,
            slug: row.slug,
            title: row.title,
            module_code: row.module_code || null,
            item_kind: row.item_kind,
            publication_status: row.publication_status || null,
            is_published: row.is_published === true,
            access_level: row.access_level || null
          };
        });
    },

    async listPublishedPathways(limit) {
      return (await this.listPathwaysAdmin({ status: "published", limit: limit || 100 }));
    },

    async getPublishedPathwayBySlug(slug) {
      for (const row of this._pathwayMap().values()) {
        if (row.slug === slug && row.publication_status === "published") return { ...row };
      }
      return null;
    },

    // ---- Part 7 Step 9: IP register ----------------------------------------

    _ipAssetMap() {
      return this._ipAssets || (this._ipAssets = new Map());
    },

    _ipLinks() {
      return this._ipAssetLinks || (this._ipAssetLinks = { modules: new Map(), practices: new Map() });
    },

    async listIpAssets(opts) {
      const archived = (opts && opts.archived) || "exclude";
      return Array.from(this._ipAssetMap().values())
        .filter(function (row) {
          if (archived === "only") return !!row.archived_at;
          if (archived === "include") return true;
          return !row.archived_at;
        })
        .sort(function (a, b) {
          return String(a.asset_code).localeCompare(String(b.asset_code));
        })
        .slice(0, (opts && opts.limit) || 1000)
        .map(function (row) {
          return { ...row };
        });
    },

    async getIpAssetById(assetId) {
      const row = this._ipAssetMap().get(assetId);
      return row ? { ...row } : null;
    },

    async getMaxIpAssetNumber() {
      let max = 0;
      for (const row of this._ipAssetMap().values()) {
        const match = /^CSL-IP-(\d{3})$/.exec(String(row.asset_code || ""));
        if (match && Number(match[1]) > max) max = Number(match[1]);
      }
      return max;
    },

    async createIpAsset(row) {
      const map = this._ipAssetMap();
      for (const existing of map.values()) {
        if (existing.asset_code === row.asset_code) throw uniqueViolation("ip_assets_asset_code_unique");
      }
      const at = nextStamp();
      const item = {
        id: id(),
        asset_code: row.asset_code,
        title: row.title,
        asset_type: row.asset_type,
        status: row.status,
        legal_entity: row.legal_entity != null ? row.legal_entity : null,
        reference_number: row.reference_number != null ? row.reference_number : null,
        notes: row.notes != null ? row.notes : null,
        archived_at: null,
        created_by: row.created_by || null,
        created_at: at,
        updated_at: at
      };
      map.set(item.id, item);
      return { ...item };
    },

    async updateIpAsset(assetId, patch, opts) {
      const map = this._ipAssetMap();
      const existing = map.get(assetId);
      if (!existing) return null;
      if (opts && opts.expected_updated_at && String(existing.updated_at) !== String(opts.expected_updated_at)) return null;
      if (patch && Object.prototype.hasOwnProperty.call(patch, "asset_code") && patch.asset_code !== existing.asset_code) {
        const err = new Error("ip_assets_asset_code_locked: asset_code cannot change once set.");
        err.code = "23514";
        throw err;
      }
      const next = { ...existing };
      MEMORY_IP_ASSET_UPDATABLE.forEach(function (key) {
        if (patch && Object.prototype.hasOwnProperty.call(patch, key)) next[key] = patch[key];
      });
      next.updated_at = nextStamp();
      map.set(assetId, next);
      return { ...next };
    },

    async listIpAssetLinks(assetIds) {
      const links = this._ipLinks();
      const wanted = Array.isArray(assetIds) ? new Set(assetIds.map(String)) : null;
      const out = { modules: [], practices: [] };
      ["modules", "practices"].forEach(function (kind) {
        links[kind].forEach(function (targets, assetId) {
          if (wanted && !wanted.has(String(assetId))) return;
          targets.forEach(function (targetId) {
            out[kind].push({ ip_asset_id: assetId, target_id: targetId });
          });
        });
      });
      return out;
    },

    async replaceIpAssetLinkSet(assetId, kind, ids) {
      const links = this._ipLinks();
      if (!links[kind]) throw new Error("unknown_link_kind");
      links[kind].set(assetId, new Set(Array.isArray(ids) ? ids : []));
    },

    async listIpLinkOptions() {
      const modules = Array.from((this._learningItems || new Map()).values())
        .filter(function (row) {
          return row.item_kind === "module";
        })
        .sort(function (a, b) {
          return (a.sequence_number || 0) - (b.sequence_number || 0);
        })
        .slice(0, 1000)
        .map(function (row) {
          return {
            id: row.id,
            slug: row.slug,
            title: row.title,
            module_code: row.module_code || null,
            publication_status: row.publication_status || null
          };
        });
      const practices = Array.from((this._practices || new Map()).values())
        .sort(function (a, b) {
          return String(a.title || "").localeCompare(String(b.title || ""));
        })
        .slice(0, 1000)
        .map(function (row) {
          return { id: row.id, slug: row.slug, title: row.title, publication_status: row.publication_status || null };
        });
      return { modules: modules, practices: practices };
    },

    async listKnowledgeRevisions(moduleId, opts) {
      const rows = this._knowledgeRevisions || (this._knowledgeRevisions = []);
      return rows
        .filter(function (row) {
          return row.learning_item_id === moduleId;
        })
        .sort(function (a, b) {
          return b.version - a.version;
        })
        .slice(0, (opts && opts.limit) || 50)
        .map(function (row) {
          return {
            id: row.id,
            learning_item_id: row.learning_item_id,
            version: row.version,
            change_summary: row.change_summary,
            edited_by: row.edited_by,
            approved_by: row.approved_by,
            created_at: row.created_at
          };
        });
    },

    /** Append-only, like the table: there is no update or delete method. */
    async insertKnowledgeRevision(row) {
      const rows = this._knowledgeRevisions || (this._knowledgeRevisions = []);
      const clash = rows.some(function (existing) {
        return existing.learning_item_id === row.learning_item_id && existing.version === row.version;
      });
      if (clash) throw uniqueViolation("knowledge_revisions_item_version_unique");
      const entry = {
        id: id(),
        learning_item_id: row.learning_item_id,
        version: row.version,
        change_summary: row.change_summary || null,
        snapshot: JSON.parse(JSON.stringify(row.snapshot || {})),
        edited_by: row.edited_by || null,
        approved_by: row.approved_by || null,
        created_at: new Date().toISOString()
      };
      rows.push(entry);
      return { id: entry.id, learning_item_id: entry.learning_item_id, version: entry.version, created_at: entry.created_at };
    },

    async listRecommendationMapActive(opts) {
      const map = this._recommendationMap || (this._recommendationMap = new Map());
      const limit = (opts && opts.limit) || 80;
      return Array.from(map.values())
        .filter(function (row) {
          return row.is_active !== false;
        })
        .sort(function (a, b) {
          return (b.weight || 0) - (a.weight || 0);
        })
        .slice(0, limit)
        .map(function (row) {
          return { ...row };
        });
    },

    async listRecommendationTargets(opts) {
      const interests = ((opts && opts.interests) || []).map(function (v) {
        return String(v).toLowerCase();
      });
      const limit = (opts && opts.limit) || 4;
      const rows = await this.listRecommendationMapActive({
        limit: Math.max(limit * 3, 12)
      });
      const matched = [];
      const fallback = [];
      for (let i = 0; i < rows.length; i += 1) {
        const row = rows[i];
        if (
          row.source_kind === "interest" &&
          interests.indexOf(String(row.source_value || "").toLowerCase()) !== -1
        ) {
          matched.push({ ...row });
        } else fallback.push({ ...row });
      }
      return matched.concat(fallback).slice(0, limit);
    },

    async listNewestPublishedPractices(limit) {
      const map = this._practices || (this._practices = new Map());
      return Array.from(map.values())
        .filter(function (row) {
          return row.is_published !== false;
        })
        .sort(function (a, b) {
          return String(b.created_at || "").localeCompare(String(a.created_at || ""));
        })
        .slice(0, limit || 4)
        .map(function (row) {
          return { ...row };
        });
    },

    async listNewestPublishedLearningItems(limit) {
      const map = this._learningItems || (this._learningItems = new Map());
      return Array.from(map.values())
        .filter(function (row) {
          return (
            row.item_kind === "module" &&
            row.publication_status === "published" &&
            row.is_published === true &&
            row.access_level === "free_member"
          );
        })
        .sort(function (a, b) {
          return String(b.created_at || "").localeCompare(String(a.created_at || ""));
        })
        .slice(0, limit || 4)
        .map(function (row) {
          return { ...row };
        });
    },

    async getLatestAssessmentInsightsForSuggestions(userId) {
      const map = this._assessments || (this._assessments = new Map());
      const rows = Array.from(map.values())
        .filter(function (row) {
          return row.user_id === userId && row.status === "completed";
        })
        .sort(function (a, b) {
          return String(b.completed_at || "").localeCompare(String(a.completed_at || ""));
        });
      const data = rows[0];
      if (!data) return null;
      return {
        id: data.id,
        assessment_key: data.assessment_key,
        status: data.status,
        insights: data.insights || {},
        completed_at: data.completed_at || null
      };
    },

    async listContentProgressForUser(userId, opts) {
      const map = this._contentProgress || (this._contentProgress = new Map());
      const limit = (opts && opts.limit) || 5;
      return Array.from(map.values())
        .filter(function (row) {
          if (row.user_id !== userId) return false;
          if (opts && opts.incompleteOnly && row.completed) return false;
          return true;
        })
        .sort(function (a, b) {
          return String(b.updated_at || "").localeCompare(String(a.updated_at || ""));
        })
        .slice(0, limit)
        .map(function (row) {
          return { ...row };
        });
    },

    async listSavedItemsForUser(userId, opts) {
      const map = this._savedItems || (this._savedItems = new Map());
      const limit = (opts && opts.limit) || 5;
      return Array.from(map.values())
        .filter(function (row) {
          return row.user_id === userId;
        })
        .sort(function (a, b) {
          return String(b.saved_at || "").localeCompare(String(a.saved_at || ""));
        })
        .slice(0, limit)
        .map(function (row) {
          return { ...row };
        });
    },

    async listMemberActivitySince(userId, sinceIso, opts) {
      const map = this._activityEvents || (this._activityEvents = new Map());
      const limit = (opts && opts.limit) || 12;
      return Array.from(map.values())
        .filter(function (row) {
          return row.user_id === userId && String(row.occurred_at || "") >= String(sinceIso);
        })
        .sort(function (a, b) {
          return String(b.occurred_at || "").localeCompare(String(a.occurred_at || ""));
        })
        .slice(0, limit)
        .map(function (row) {
          return { ...row };
        });
    },

    async insertActivityEvent(row) {
      const map = this._activityEvents || (this._activityEvents = new Map());
      for (const existing of map.values()) {
        if (existing.user_id === row.user_id && existing.dedupe_key === row.dedupe_key) {
          return { duplicate: true, row: null };
        }
      }
      const saved = {
        id: id(),
        user_id: row.user_id,
        event_type: row.event_type,
        subject_kind: row.subject_kind || null,
        subject_id: row.subject_id || null,
        subject_key: row.subject_key || null,
        dedupe_key: row.dedupe_key,
        metadata: row.metadata || {},
        occurred_at: row.occurred_at || new Date().toISOString(),
        created_at: new Date().toISOString()
      };
      map.set(saved.id, saved);
      return { duplicate: false, row: { ...saved } };
    },

    async getContentProgress(userId, contentKind, contentKey) {
      const map = this._contentProgress || (this._contentProgress = new Map());
      const key = userId + "::" + contentKind + "::" + contentKey;
      const row = map.get(key);
      return row ? { ...row } : null;
    },

    async upsertContentProgress(userId, patch) {
      const map = this._contentProgress || (this._contentProgress = new Map());
      const key = userId + "::" + patch.content_kind + "::" + patch.content_key;
      const prev = map.get(key) || {};
      const saved = Object.assign({}, prev, patch, {
        id: prev.id || id(),
        user_id: userId,
        updated_at: new Date().toISOString()
      });
      map.set(key, saved);
      return { ...saved };
    },

    async upsertSavedItem(row) {
      const map = this._savedItems || (this._savedItems = new Map());
      const key = row.user_id + "::" + row.item_kind + "::" + row.item_id;
      const saved = Object.assign({}, map.get(key) || {}, row, {
        id: (map.get(key) && map.get(key).id) || id(),
        saved_at: row.saved_at || new Date().toISOString()
      });
      map.set(key, saved);
      return { ...saved };
    },

    async deleteSavedItem(userId, itemKind, itemId) {
      const map = this._savedItems || (this._savedItems = new Map());
      map.delete(userId + "::" + itemKind + "::" + itemId);
      return true;
    },

    async upsertRecentlyViewed(row) {
      const map = this._recentlyViewed || (this._recentlyViewed = new Map());
      const key = row.user_id + "::" + row.item_kind + "::" + row.item_id;
      const saved = Object.assign({}, map.get(key) || {}, row, {
        id: (map.get(key) && map.get(key).id) || id(),
        viewed_at: row.viewed_at || new Date().toISOString()
      });
      map.set(key, saved);
      return { ...saved };
    },

    async listRecentlyViewedForUser(userId, opts) {
      const map = this._recentlyViewed || (this._recentlyViewed = new Map());
      const limit = (opts && opts.limit) || 20;
      return Array.from(map.values())
        .filter(function (row) {
          return row.user_id === userId;
        })
        .sort(function (a, b) {
          return String(b.viewed_at || "").localeCompare(String(a.viewed_at || ""));
        })
        .slice(0, limit)
        .map(function (row) {
          return { ...row };
        });
    },

    async getModuleStatus(moduleKey) {
      const map = this._moduleStatus || (this._moduleStatus = new Map());
      const row = map.get(moduleKey);
      return row ? { ...row } : null;
    },

    async listModuleStatuses() {
      const map = this._moduleStatus || (this._moduleStatus = new Map());
      return Array.from(map.values()).map(function (row) {
        return { ...row };
      });
    },

    async upsertModuleStatus(row) {
      const map = this._moduleStatus || (this._moduleStatus = new Map());
      const key = row.module_key;
      const existing = map.get(key) || {};
      const next = {
        id: existing.id || "mod-" + key,
        module_key: key,
        status: row.status || existing.status || "coming_soon",
        label: row.label != null ? row.label : existing.label || null,
        metadata: Object.assign({}, existing.metadata || {}, row.metadata || {}),
        updated_at: new Date().toISOString()
      };
      map.set(key, next);
      return { ...next };
    },

    async listFeaturedSchedule(opts) {
      const map = this._featured || (this._featured = new Map());
      const from = (opts && opts.from_date) || null;
      const limit = (opts && opts.limit) || 30;
      return Array.from(map.values())
        .filter(function (row) {
          if (from && String(row.schedule_date) < String(from)) return false;
          return true;
        })
        .sort(function (a, b) {
          return String(a.schedule_date).localeCompare(String(b.schedule_date));
        })
        .slice(0, limit)
        .map(function (row) {
          return { ...row };
        });
    },

    async upsertFeaturedSchedule(row) {
      const map = this._featured || (this._featured = new Map());
      let existing = null;
      for (const value of map.values()) {
        if (
          value.schedule_date === row.schedule_date &&
          String(value.practice_id || "") === String(row.practice_id || "")
        ) {
          existing = value;
          break;
        }
      }
      const id = (existing && existing.id) || "feat-" + row.schedule_date + "-" + (row.practice_id || "x");
      const next = {
        id: id,
        schedule_date: row.schedule_date,
        practice_id: row.practice_id || null,
        learning_item_id: row.learning_item_id || null,
        headline: row.headline || null,
        sort_order: row.sort_order || 0,
        is_published: row.is_published !== false,
        metadata: Object.assign({}, (existing && existing.metadata) || {}, row.metadata || {}),
        created_at: (existing && existing.created_at) || new Date().toISOString(),
        updated_at: new Date().toISOString()
      };
      map.set(id, next);
      return { ...next };
    },

    async listAnnouncements(opts) {
      const map = this._announcements || (this._announcements = new Map());
      const limit = (opts && opts.limit) || 20;
      return Array.from(map.values())
        .sort(function (a, b) {
          return String(b.updated_at || b.created_at || "").localeCompare(
            String(a.updated_at || a.created_at || "")
          );
        })
        .slice(0, limit)
        .map(function (row) {
          return { ...row };
        });
    },

    async listActiveAnnouncements(opts) {
      const now = (opts && opts.nowIso) || new Date().toISOString();
      const audience = (opts && opts.audience) || null;
      const rows = await this.listAnnouncements({ limit: 40 });
      return rows.filter(function (row) {
        if (!row.is_published) return false;
        if (row.starts_at && String(row.starts_at) > now) return false;
        if (row.ends_at && String(row.ends_at) < now) return false;
        if (audience && row.audience && row.audience !== "all_members" && row.audience !== audience) {
          return false;
        }
        return true;
      });
    },

    async upsertAnnouncement(row) {
      const map = this._announcements || (this._announcements = new Map());
      let existing = null;
      for (const value of map.values()) {
        if (value.slug === row.slug) {
          existing = value;
          break;
        }
      }
      const id = (existing && existing.id) || "ann-" + row.slug;
      const next = {
        id: id,
        slug: row.slug,
        title: row.title,
        body: row.body || "",
        starts_at: row.starts_at || null,
        ends_at: row.ends_at || null,
        is_published: row.is_published !== false,
        audience: row.audience || "all_members",
        metadata: Object.assign({}, (existing && existing.metadata) || {}, row.metadata || {}),
        created_at: (existing && existing.created_at) || new Date().toISOString(),
        updated_at: new Date().toISOString()
      };
      map.set(id, next);
      return { ...next };
    },

    async listDashboardSections() {
      const map = this._dashboardSections || (this._dashboardSections = new Map());
      return Array.from(map.values())
        .sort(function (a, b) {
          return (a.sort_order || 0) - (b.sort_order || 0);
        })
        .map(function (row) {
          return { ...row };
        });
    },

    async upsertDashboardSection(row) {
      const map = this._dashboardSections || (this._dashboardSections = new Map());
      const existing = map.get(row.section_key) || {};
      const next = {
        id: existing.id || "sec-" + row.section_key,
        section_key: row.section_key,
        title: row.title || existing.title || row.section_key,
        sort_order:
          row.sort_order != null ? row.sort_order : existing.sort_order != null ? existing.sort_order : 0,
        is_enabled: row.is_enabled !== false,
        metadata: Object.assign({}, existing.metadata || {}, row.metadata || {}),
        updated_at: new Date().toISOString()
      };
      map.set(row.section_key, next);
      return { ...next };
    },

    async listRecommendationMapAll(opts) {
      const map = this._recommendationMap || (this._recommendationMap = new Map());
      const limit = (opts && opts.limit) || 100;
      return Array.from(map.values())
        .sort(function (a, b) {
          return (b.weight || 0) - (a.weight || 0);
        })
        .slice(0, limit)
        .map(function (row) {
          return { ...row };
        });
    },

    async upsertRecommendationMap(row) {
      const map = this._recommendationMap || (this._recommendationMap = new Map());
      const key = [row.map_key, row.source_kind, row.source_value, row.target_kind, row.target_ref].join(
        "|"
      );
      const existing = map.get(key) || {};
      const next = {
        id: existing.id || "rec-" + key,
        map_key: row.map_key,
        source_kind: row.source_kind,
        source_value: row.source_value,
        target_kind: row.target_kind,
        target_ref: row.target_ref,
        weight: row.weight != null ? row.weight : existing.weight || 0,
        is_active: row.is_active !== false,
        metadata: Object.assign({}, existing.metadata || {}, row.metadata || {}),
        updated_at: new Date().toISOString(),
        created_at: existing.created_at || new Date().toISOString()
      };
      map.set(key, next);
      return { ...next };
    },

    async listCheckinModuleTargets(sourceValues, limit) {
      const map = this._recommendationMap || (this._recommendationMap = new Map());
      if (!Array.isArray(sourceValues) || !sourceValues.length) return [];
      return Array.from(map.values())
        .filter(function (row) {
          return (
            row.is_active === true &&
            row.source_kind === "tag" &&
            row.target_kind === "learning_item" &&
            sourceValues.indexOf(row.source_value) !== -1
          );
        })
        .sort(function (a, b) {
          return (b.weight || 0) - (a.weight || 0);
        })
        .slice(0, limit || 60)
        .map(function (row) {
          return { ...row };
        });
    },

    async listCheckinAreaRowsForModule(slug, sourceValues) {
      const map = this._recommendationMap || (this._recommendationMap = new Map());
      if (!slug || !Array.isArray(sourceValues) || !sourceValues.length) return [];
      return Array.from(map.values())
        .filter(function (row) {
          return (
            row.source_kind === "tag" &&
            row.target_kind === "learning_item" &&
            row.target_ref === slug &&
            sourceValues.indexOf(row.source_value) !== -1
          );
        })
        .map(function (row) {
          return { ...row };
        });
    },

    async replaceCheckinAreaRowsForModule(slug, opts) {
      const map = this._recommendationMap || (this._recommendationMap = new Map());
      const wanted = opts.sourceValues;
      const current = await this.listCheckinAreaRowsForModule(slug, opts.allSourceValues);
      const now = new Date().toISOString();
      wanted.forEach(function (value) {
        const key = [opts.mapKey, "tag", value, "learning_item", slug].join("|");
        const existing = map.get(key) || {};
        map.set(key, {
          id: existing.id || "rec-" + key,
          map_key: opts.mapKey,
          source_kind: "tag",
          source_value: value,
          target_kind: "learning_item",
          target_ref: slug,
          weight: existing.weight || 0,
          is_active: true,
          metadata: existing.metadata || {},
          updated_at: now,
          created_at: existing.created_at || now
        });
      });
      const stale = current.filter(function (row) {
        return !(row.map_key === opts.mapKey && wanted.indexOf(row.source_value) !== -1);
      });
      Array.from(map.entries()).forEach(function (entry) {
        if (
          stale.some(function (row) {
            return row.id === entry[1].id;
          })
        ) {
          map.delete(entry[0]);
        }
      });
      const before = [];
      current.forEach(function (row) {
        if (row.is_active === true && before.indexOf(row.source_value) === -1) before.push(row.source_value);
      });
      return {
        added: wanted.filter(function (v) {
          return before.indexOf(v) === -1;
        }).length,
        removed: before.filter(function (v) {
          return wanted.indexOf(v) === -1;
        }).length
      };
    },

    async deactivateRecommendationMap(match) {
      const map = this._recommendationMap || (this._recommendationMap = new Map());
      const key = [
        match.map_key,
        match.source_kind,
        match.source_value,
        match.target_kind,
        match.target_ref
      ].join("|");
      const existing = map.get(key);
      if (!existing) return null;
      const next = Object.assign({}, existing, {
        is_active: false,
        updated_at: new Date().toISOString()
      });
      map.set(key, next);
      return { ...next };
    },

    async listProgramEnrollmentsForUser(userId, opts) {
      const map = this._programEnrollments || (this._programEnrollments = new Map());
      const limit = (opts && opts.limit) || 5;
      return Array.from(map.values())
        .filter(function (row) {
          if (row.user_id !== userId) return false;
          if (opts && opts.status && row.status !== opts.status) return false;
          return true;
        })
        .slice(0, limit)
        .map(function (row) {
          return { ...row };
        });
    },

    async listUpcomingAppointmentsForMember(userId, opts) {
      const map = this._appointments || (this._appointments = new Map());
      const limit = (opts && opts.limit) || 1;
      const nowIso = (opts && opts.nowIso) || new Date().toISOString();
      return Array.from(map.values())
        .filter(function (row) {
          return (
            row.member_user_id === userId &&
            (row.status === "scheduled" || row.status === "requested" || row.status === "confirmed") &&
            String(row.scheduled_start || "") >= String(nowIso)
          );
        })
        .sort(function (a, b) {
          return String(a.scheduled_start || "").localeCompare(String(b.scheduled_start || ""));
        })
        .slice(0, limit)
        .map(function (row) {
          return { ...row };
        });
    },

    async countAppointmentDataForMember(userId) {
      const map = this._appointments || (this._appointments = new Map());
      const appointments = Array.from(map.values()).filter(function (row) {
        return row.member_user_id === userId;
      }).length;
      return {
        appointments: appointments,
        consents: 0,
        pre_session_forms: 0,
        checkin_shares: 0,
        shared_resources: 0,
        feedback: 0,
        refunds: 0,
        extra_free_sessions: 0
      };
    },

    expertsAdmin() {
      return this._expertsAdmin || (this._expertsAdmin = createMemoryExpertsAdminStore(this));
    },

    memberBooking() {
      return this._memberBooking || (this._memberBooking = createMemoryMemberBookingStore(this));
    },

    async getAppointmentForMember(memberUserId, appointmentId) {
      const map = this._appointments || (this._appointments = new Map());
      const row = map.get(appointmentId);
      if (!row || row.member_user_id !== memberUserId) return null;
      const out = { ...row };
      if (!out.member_summary_shared_at) out.member_summary = null;
      return out;
    },

    async listAppointmentsForMember(memberUserId) {
      const map = this._appointments || (this._appointments = new Map());
      const nowMs = Date.now();
      return Array.from(map.values())
        .filter(function (row) {
          if (row.member_user_id !== memberUserId || row.status === "expired") return false;
          if (row.status === "held" && !(Date.parse(row.hold_expires_at) > nowMs)) return false;
          return true;
        })
        .sort(function (a, b) {
          return String(b.scheduled_start || "").localeCompare(String(a.scheduled_start || ""));
        })
        .map(function (row) {
          const out = { ...row };
          if (!out.member_summary_shared_at) out.member_summary = null;
          return out;
        });
    },

    async closeAppointmentsForAccount(userId) {
      const map = this._appointments || (this._appointments = new Map());
      const nowIso = new Date().toISOString();
      let count = 0;
      map.forEach(function (row) {
        if (row.member_user_id !== userId) return;
        const future = row.status === "confirmed" && String(row.scheduled_start || "") > nowIso;
        if (row.status !== "held" && !future) return;
        row.status = "cancelled";
        row.cancelled_at = nowIso;
        row.cancelled_by_kind = "system";
        row.cancel_reason_code = "account_closed";
        count += 1;
      });
      return count;
    },

    async listCourseEnrollmentsForUser(userId, opts) {
      const map = this._courseEnrollments || (this._courseEnrollments = new Map());
      const limit = (opts && opts.limit) || 5;
      return Array.from(map.values())
        .filter(function (row) {
          if (row.user_id !== userId) return false;
          if (opts && opts.status && row.status !== opts.status) return false;
          return true;
        })
        .slice(0, limit)
        .map(function (row) {
          return { ...row };
        });
    },

    async listPublishedProductsByKind(productKind, opts) {
      const map = this._products || (this._products = new Map());
      const limit = (opts && opts.limit) || 5;
      return Array.from(map.values())
        .filter(function (row) {
          return row.product_kind === productKind && row.is_published;
        })
        .slice(0, limit)
        .map(function (row) {
          return { ...row };
        });
    },

    async getProductById(productId) {
      const map = this._products || (this._products = new Map());
      const row = map.get(productId);
      return row ? { ...row } : null;
    },

    async getProductBySku(sku) {
      const map = this._products || (this._products = new Map());
      for (const row of map.values()) {
        if (row.sku === sku) return { ...row };
      }
      return null;
    },

    async upsertProduct(row) {
      const map = this._products || (this._products = new Map());
      if (row.is_published && !row.legal_entity_id) {
        const err = new Error("product_inactive_until_legal_entity");
        err.code = "product_inactive_until_legal_entity";
        throw err;
      }
      const idValue = row.id || id();
      const saved = Object.assign({ id: idValue }, row, { id: idValue });
      map.set(idValue, saved);
      return { ...saved };
    },

    async createLegalEntity(row) {
      const map = this._legalEntities || (this._legalEntities = new Map());
      const entry = {
        id: id(),
        code: row.code,
        legal_name: row.legal_name,
        country_code: row.country_code || null,
        is_active: row.is_active !== false,
        created_at: new Date().toISOString()
      };
      map.set(entry.id, entry);
      return { ...entry };
    },

    async findLegalEntityByCode(code) {
      const map = this._legalEntities || (this._legalEntities = new Map());
      for (const row of map.values()) {
        if (row.code === code) return { ...row };
      }
      return null;
    },

    async upsertServiceEntityMapping(row) {
      const map = this._serviceMaps || (this._serviceMaps = new Map());
      const key = row.service_code + ":" + row.legal_entity_id;
      const entry = {
        id: id(),
        service_code: row.service_code,
        legal_entity_id: row.legal_entity_id,
        effective_from: row.effective_from || new Date().toISOString().slice(0, 10),
        effective_to: row.effective_to || null
      };
      map.set(key, entry);
      return { ...entry };
    },

    async grantEntitlement(row) {
      const map = this._entitlements || (this._entitlements = new Map());
      if (
        (row.source === "order" || row.source === "subscription") &&
        !row.purchase_reference
      ) {
        const err = new Error("purchase_not_verified");
        err.code = "purchase_not_verified";
        throw err;
      }
      const entry = {
        id: id(),
        user_id: row.user_id,
        product_id: row.product_id,
        source: row.source || "manual",
        starts_at: row.starts_at || new Date().toISOString(),
        ends_at: row.ends_at || null,
        status: row.status || "active",
        purchase_reference: row.purchase_reference || null,
        usage_limit: row.usage_limit == null ? null : row.usage_limit,
        usage_count: row.usage_count || 0,
        created_at: new Date().toISOString()
      };
      map.set(entry.id, entry);
      return { ...entry };
    },

    async adminMemberTotals() {
      const self = this;
      let members = 0;
      let verified = 0;
      let active = 0;
      let paid = 0;
      for (const user of users.values()) {
        members += 1;
        if (user.status === "active") active += 1;
        const hasContact = Array.from(contacts.values()).some(function (c) {
          return c.user_id === user.id;
        });
        if (hasContact) verified += 1;
        if (await self._userIsPaid(user.id)) paid += 1;
      }
      return { members, verified, active, paid };
    },

    async _userIsPaid(userId) {
      const ents = this._entitlements || new Map();
      const products = this._products || new Map();
      const now = Date.now();
      for (const row of ents.values()) {
        if (row.user_id !== userId) continue;
        if (String(row.status || "") !== "active") continue;
        if (row.ends_at && Date.parse(row.ends_at) <= now) continue;
        if (row.starts_at && Date.parse(row.starts_at) > now) continue;
        if (
          (row.source === "order" || row.source === "subscription") &&
          row.purchase_reference
        ) {
          return true;
        }
        const product = products.get(row.product_id);
        if (product && product.product_kind === "membership" && row.source !== "manual") {
          return true;
        }
      }
      const orders = this._orders || new Map();
      for (const order of orders.values()) {
        if (order.user_id === userId && order.status === "paid") return true;
      }
      return false;
    },

    async _assembleAdminMemberRow(user) {
      const profile = profiles.get(user.id) || {};
      const userContacts = Array.from(contacts.values()).filter(function (c) {
        return c.user_id === user.id;
      });
      const primary =
        userContacts.find(function (c) {
          return c.is_primary;
        }) || userContacts[0] || null;
      const ents = this._entitlements || new Map();
      const products = this._products || new Map();
      const now = Date.now();
      const skus = [];
      for (const row of ents.values()) {
        if (row.user_id !== user.id) continue;
        if (String(row.status || "") !== "active") continue;
        if (row.ends_at && Date.parse(row.ends_at) <= now) continue;
        const product = products.get(row.product_id);
        if (product && product.sku) skus.push(product.sku);
      }
      return {
        id: user.id,
        display_id: user.display_id,
        display_name: profile.display_name || null,
        status: user.status,
        registration_source: user.registration_source || null,
        created_at: user.created_at,
        last_login_at: user.last_login_at || null,
        country_code: profile.country_code || null,
        locale: profile.locale || null,
        primary_contact_channel: primary ? primary.channel : null,
        primary_contact: primary ? primary.value_normalized : null,
        verified: userContacts.length > 0,
        paid: await this._userIsPaid(user.id),
        product_skus: skus
      };
    },

    async adminSearchMembers(filters) {
      const f = filters || {};
      const rows = [];
      for (const user of users.values()) {
        const row = await this._assembleAdminMemberRow(user);
        if (f.display_id && row.display_id !== f.display_id) continue;
        if (f.status && row.status !== f.status) continue;
        if (f.source && row.registration_source !== f.source) continue;
        if (f.country_code && row.country_code !== f.country_code) continue;
        if (f.q) {
          const q = f.q.toLowerCase();
          const name = String(row.display_name || "").toLowerCase();
          if (name.indexOf(q) === -1 && String(row.display_id).toLowerCase().indexOf(q) === -1) {
            continue;
          }
        }
        if (f.contact) {
          const match = Array.from(contacts.values()).some(function (c) {
            return (
              c.user_id === user.id &&
              String(c.value_normalized || "").indexOf(f.contact) !== -1
            );
          });
          if (!match) continue;
        }
        if (f.created_from && Date.parse(row.created_at) < Date.parse(f.created_from)) continue;
        if (f.created_to && Date.parse(row.created_at) > Date.parse(f.created_to)) continue;
        if (f.product) {
          const needle = f.product.toLowerCase();
          const ok = (row.product_skus || []).some(function (sku) {
            return String(sku).toLowerCase().indexOf(needle) !== -1;
          });
          if (!ok) continue;
        }
        rows.push(row);
      }
      rows.sort(function (a, b) {
        return a.created_at < b.created_at ? 1 : -1;
      });
      const total = rows.length;
      const slice = rows.slice(f.offset || 0, (f.offset || 0) + (f.limit || 25));
      return { total: total, rows: slice };
    },

    async adminMarketingExportRows(channel) {
      const out = [];
      const notif = this._notifPrefs || new Map();
      const consentMap = this._consentEvents || new Map();
      for (const user of users.values()) {
        if (user.status !== "active") continue;
        let consented = false;
        let consentedAt = null;
        if (channel === "marketing") {
          for (const ev of consentMap.values()) {
            if (
              ev.user_id === user.id &&
              ev.consent_type === "marketing" &&
              ev.action === "accepted"
            ) {
              consented = true;
              consentedAt = ev.occurred_at;
              break;
            }
          }
          // later withdrawn wins
          for (const ev of consentMap.values()) {
            if (
              ev.user_id === user.id &&
              ev.consent_type === "marketing" &&
              ev.action === "withdrawn" &&
              (!consentedAt || ev.occurred_at > consentedAt)
            ) {
              consented = false;
            }
          }
        } else {
          const prefs = notif.get(user.id);
          if (prefs && prefs[channel] === true) {
            consented = true;
            consentedAt = prefs.updated_at || null;
          }
          // Prefer latest consent_events for preference types
          const events = Array.from(consentMap.values())
            .filter(function (ev) {
              return ev.user_id === user.id && ev.consent_type === channel;
            })
            .sort(function (a, b) {
              return a.occurred_at < b.occurred_at ? 1 : -1;
            });
          if (events.length) {
            consented = events[0].action === "accepted";
            consentedAt = events[0].occurred_at;
          }
        }
        if (!consented) continue;

        const profile = profiles.get(user.id) || {};
        const wantMobile = channel === "whatsapp_updates";
        let contact = null;
        for (const c of contacts.values()) {
          if (c.user_id !== user.id) continue;
          if (wantMobile && c.channel === "mobile") {
            contact = c;
            break;
          }
          if (!wantMobile && c.channel === "email" && c.is_primary) contact = c;
          if (!wantMobile && c.channel === "email" && !contact) contact = c;
        }
        if (!contact) continue;
        out.push({
          display_id: user.display_id,
          locale: profile.locale || null,
          country_code: profile.country_code || null,
          contact_channel: contact.channel,
          contact: contact.value_normalized,
          consented_at: consentedAt
        });
      }
      return out;
    },

    async revokeSession(sessionId) {
      const row = sessions.get(sessionId);
      if (!row) return false;
      row.revoked_at = new Date().toISOString();
      return true;
    },

    async revokeAllSessionsForUser(userId) {
      let n = 0;
      const now = new Date().toISOString();
      for (const row of sessions.values()) {
        if (row.user_id === userId && !row.revoked_at) {
          row.revoked_at = now;
          n += 1;
        }
      }
      return n;
    },

    async writeAuditLog(row) {
      const logs = this._auditLogs || (this._auditLogs = new Map());
      const entry = {
        id: id(),
        actor_user_id: row.actor_user_id || null,
        subject_user_id: row.subject_user_id || null,
        action: row.action,
        resource_type: row.resource_type || null,
        resource_id: row.resource_id || null,
        created_at: new Date().toISOString(),
        details: row.details || {}
      };
      logs.set(entry.id, entry);
      return { ...entry };
    },

    async saveSignupAttribution(userId, attribution) {
      const map = this._signupAttribution || (this._signupAttribution = new Map());
      const row = Object.assign(
        {
          user_id: userId,
          created_at: new Date().toISOString()
        },
        attribution || {},
        { user_id: userId }
      );
      map.set(userId, row);
      return { ...row };
    },

    async getSignupAttribution(userId) {
      const map = this._signupAttribution || (this._signupAttribution = new Map());
      const row = map.get(userId);
      return row ? { ...row } : null;
    },

    async insertAnalyticsEvent(row) {
      const map = this._analyticsEvents || (this._analyticsEvents = new Map());
      const entry = {
        id: id(),
        user_id: row.user_id || null,
        event_name: row.event_name,
        event_group: row.event_group || "activity",
        path: row.path || null,
        channel_key: row.channel_key || null,
        properties: row.properties || {},
        created_at: new Date().toISOString()
      };
      map.set(entry.id, entry);
      return { ...entry };
    },

    async createEmailChangeRequest(row) {
      const map = this._emailChanges || (this._emailChanges = new Map());
      const entry = {
        id: id(),
        user_id: row.user_id,
        old_email_hash: row.old_email_hash,
        new_email_normalized: row.new_email_normalized,
        new_email_display: row.new_email_display || row.new_email_normalized,
        old_verified_at: null,
        new_verified_at: null,
        completed_at: null,
        cancelled_at: null,
        created_at: new Date().toISOString(),
        expires_at: row.expires_at
      };
      map.set(entry.id, entry);
      return { ...entry };
    },

    async getEmailChangeRequest(idValue) {
      const map = this._emailChanges || (this._emailChanges = new Map());
      const row = map.get(idValue);
      return row ? { ...row } : null;
    },

    async updateEmailChangeRequest(idValue, patch) {
      const map = this._emailChanges || (this._emailChanges = new Map());
      const row = map.get(idValue);
      if (!row) return null;
      Object.assign(row, patch);
      return { ...row };
    },

    async replacePrimaryEmail(userId, newEmail) {
      let primary = null;
      for (const row of contacts.values()) {
        if (row.user_id === userId && row.channel === "email" && row.is_primary) {
          primary = row;
          break;
        }
      }
      if (!primary) {
        for (const row of contacts.values()) {
          if (row.user_id === userId && row.channel === "email") {
            primary = row;
            break;
          }
        }
      }
      if (!primary) return null;
      for (const row of contacts.values()) {
        if (row.channel === "email" && row.value_normalized === newEmail && row.user_id !== userId) {
          const err = new Error("duplicate_contact");
          err.code = "duplicate_contact";
          throw err;
        }
      }
      primary.value_normalized = newEmail;
      primary.value_display = newEmail;
      primary.verified_at = new Date().toISOString();
      primary.is_primary = true;
      return { ...primary };
    },

    async upsertTestPassword(userId, passwordHash) {
      const map = this._testPasswords || (this._testPasswords = new Map());
      const row = {
        user_id: userId,
        password_hash: passwordHash,
        created_at: new Date().toISOString()
      };
      map.set(userId, row);
      return { ...row };
    },

    async getTestPassword(userId) {
      const map = this._testPasswords || (this._testPasswords = new Map());
      const row = map.get(userId);
      return row ? { ...row } : null;
    },

    async insertPracticeAnalyticsEvent(row) {
      const list = this._practiceAnalytics || (this._practiceAnalytics = []);
      const saved = {
        id: id(),
        event_name: row.event_name,
        practice_id: row.practice_id,
        anon_id: row.anon_id,
        created_at: new Date().toISOString()
      };
      list.push(saved);
      return { ...saved };
    },

    async listPracticeAnalyticsEvents() {
      const list = this._practiceAnalytics || (this._practiceAnalytics = []);
      return list.map(function (row) {
        return { ...row };
      });
    },

    async insertPracticeDiscomfortReport(row) {
      const input = row || {};
      const contactOk = !!input.contact_ok;
      const userId = contactOk ? input.user_id || null : null;
      if (contactOk && !userId) {
        const err = new Error("practice_discomfort_contact_requires_user");
        err.code = "practice_discomfort_contact_requires_user";
        throw err;
      }
      if (!contactOk && input.user_id) {
        const err = new Error("practice_discomfort_contact_requires_user");
        err.code = "practice_discomfort_contact_requires_user";
        throw err;
      }
      const status = input.status || "new";
      const reviewedAt = input.reviewed_at || null;
      if ((status === "new" && reviewedAt) || (status === "reviewed" && !reviewedAt)) {
        const err = new Error("practice_discomfort_reviewed_when_set");
        err.code = "practice_discomfort_reviewed_when_set";
        throw err;
      }
      const note = input.note == null || input.note === "" ? null : String(input.note);
      if (note && note.length > 280) {
        const err = new Error("practice_discomfort_note_too_long");
        err.code = "practice_discomfort_note_too_long";
        throw err;
      }
      const list = this._practiceDiscomfortReports || (this._practiceDiscomfortReports = []);
      const saved = {
        id: id(),
        practice_id: input.practice_id,
        content_version: Math.max(1, Math.floor(Number(input.content_version) || 1)),
        reason_code: String(input.reason_code || ""),
        note: note,
        contact_ok: contactOk,
        user_id: userId,
        status: status,
        reviewed_by: input.reviewed_by || null,
        reviewed_at: reviewedAt,
        created_at: input.created_at || new Date().toISOString()
      };
      list.push(saved);
      return { ...saved };
    },

    async listPracticeDiscomfortReports(opts) {
      const limit = Math.min(100, Math.max(1, Math.floor(Number((opts && opts.limit) || 100))));
      const list = this._practiceDiscomfortReports || (this._practiceDiscomfortReports = []);
      return list
        .slice()
        .sort(function (a, b) {
          return String(b.created_at).localeCompare(String(a.created_at));
        })
        .slice(0, limit)
        .map(function (row) {
          return { ...row };
        });
    },

    async countNewPracticeDiscomfortReports() {
      const list = this._practiceDiscomfortReports || (this._practiceDiscomfortReports = []);
      return list.filter(function (row) {
        return row.status === "new";
      }).length;
    },

    async getPracticeDiscomfortReport(reportId) {
      const list = this._practiceDiscomfortReports || (this._practiceDiscomfortReports = []);
      const row = list.find(function (item) {
        return item.id === reportId;
      });
      return row ? { ...row } : null;
    },

    async markPracticeDiscomfortReviewed(reportId, reviewerId, reviewedAt) {
      const list = this._practiceDiscomfortReports || (this._practiceDiscomfortReports = []);
      const row = list.find(function (item) {
        return item.id === reportId;
      });
      if (!row) return null;
      const at = reviewedAt || new Date().toISOString();
      row.status = "reviewed";
      row.reviewed_by = reviewerId || null;
      row.reviewed_at = at;
      return { ...row };
    },

    async practiceAnalyticsMonthly(pMonth) {
      return aggregateMonthlyAnalytics(this, pMonth).practices;
    },

    async practiceAnalyticsMonthlyTotals(pMonth) {
      return aggregateMonthlyAnalytics(this, pMonth).totals;
    },

    // ---- Part 7 Step 10: anonymous learning analytics (mirrors the SQL) -------

    async insertLearningAnalyticsEvent(row) {
      const list = this._learningAnalytics || (this._learningAnalytics = []);
      const names = ["module_start", "module_complete", "module_saved", "learning_resume", "related_practice_open"];
      if (names.indexOf(row.event_name) === -1 || !/^[a-f0-9]{32}$/.test(String(row.anon_id || ""))) {
        const err = new Error("learning_analytics_events_check");
        err.code = "23514";
        throw err;
      }
      const saved = {
        event_name: row.event_name,
        learning_item_id: row.learning_item_id,
        anon_id: row.anon_id,
        event_date: String(row.event_date || new Date().toISOString()).slice(0, 10)
      };
      const exists = list.some(function (r) {
        return (
          r.event_name === saved.event_name &&
          r.learning_item_id === saved.learning_item_id &&
          r.anon_id === saved.anon_id &&
          r.event_date === saved.event_date
        );
      });
      if (!exists) list.push(saved);
      return true;
    },

    async learningAnalyticsMonthly(pMonth) {
      return (await aggregateLearningAnalytics(this, pMonth)).modules;
    },

    async learningAnalyticsMonthlyTotals(pMonth) {
      return (await aggregateLearningAnalytics(this, pMonth)).totals;
    },

    /** test helpers */
    _dump() {
      return { users, contacts, profiles, challenges, sessions };
    }
  };
}

module.exports = { createMemoryAuthStore };
