"use strict";

const crypto = require("crypto");

function id() {
  return crypto.randomUUID();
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

    /** test helpers */
    _dump() {
      return { users, contacts, profiles, challenges, sessions };
    }
  };
}

module.exports = { createMemoryAuthStore };
