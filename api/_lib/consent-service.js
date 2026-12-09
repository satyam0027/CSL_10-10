"use strict";

const catalog = require("./consent-catalog");

function createConsentService({ store }) {
  async function ensurePreferenceRow(userId) {
    if (store.getNotificationPreferences && store.upsertNotificationPreferences) {
      let row = await store.getNotificationPreferences(userId);
      if (!row) {
        row = await store.upsertNotificationPreferences(userId, catalog.defaultPreferences());
      }
      return row;
    }
    return catalog.defaultPreferences();
  }

  function prefsFromRow(row) {
    const base = catalog.defaultPreferences();
    if (!row) return base;
    catalog.PREFERENCE_TYPES.forEach(function (key) {
      if (Object.prototype.hasOwnProperty.call(row, key)) {
        base[key] = !!row[key];
      }
    });
    return base;
  }

  async function getPreferences(userId) {
    const row = await ensurePreferenceRow(userId);
    return prefsFromRow(row);
  }

  async function latestConsentState(userId) {
    const events = store.listConsentEvents
      ? await store.listConsentEvents(userId)
      : [];
    const latest = {};
    events.forEach(function (ev) {
      if (!latest[ev.consent_type]) latest[ev.consent_type] = ev;
    });
    return { events: events, latest: latest };
  }

  /**
   * Append-only consent change. Never updates prior rows.
   * Withdrawal stops that communication / optional processing via preference snapshot.
   */
  async function recordConsentChange(userId, input) {
    const consentType = String(input.consent_type || "");
    const action = String(input.action || "");
    if (!catalog.isKnownConsentType(consentType)) {
      return { ok: false, status: 422, body: { ok: false, error: "validation", fields: ["consent_type"] } };
    }
    if (action !== "accepted" && action !== "withdrawn") {
      return { ok: false, status: 422, body: { ok: false, error: "validation", fields: ["action"] } };
    }
    if (!catalog.isMemberToggleable(consentType) && action === "accepted") {
      // Members may withdraw reserved types; accepting reserved types only via dedicated flows later.
      if (catalog.RESERVED_CONSENT_TYPES.indexOf(consentType) !== -1) {
        return {
          ok: false,
          status: 422,
          body: {
            ok: false,
            error: "reserved_consent",
            message: "This consent type has a dedicated flow that is not open yet."
          }
        };
      }
    }

    const noticeVersion = String(input.notice_version || catalog.DEFAULT_NOTICE_VERSION).slice(0, 40);
    const source = String(input.source || "account_settings").slice(0, 80);
    const event = await store.appendConsentEvent({
      user_id: userId,
      consent_type: consentType,
      action: action,
      notice_version: noticeVersion,
      source: source
    });

    if (catalog.isPreferenceType(consentType)) {
      const prefs = await getPreferences(userId);
      prefs[consentType] = action === "accepted";
      await store.upsertNotificationPreferences(userId, prefs);
    }

    return {
      ok: true,
      status: 200,
      body: {
        ok: true,
        event: event,
        preferences: catalog.isPreferenceType(consentType) ? await getPreferences(userId) : undefined
      }
    };
  }

  async function setPreferences(userId, nextPrefs, source) {
    const current = await getPreferences(userId);
    const patch = {};
    const changes = [];

    catalog.PREFERENCE_TYPES.forEach(function (key) {
      if (!Object.prototype.hasOwnProperty.call(nextPrefs, key)) return;
      const wanted = !!nextPrefs[key];
      patch[key] = wanted;
      if (wanted !== current[key]) {
        changes.push({
          consent_type: key,
          action: wanted ? "accepted" : "withdrawn"
        });
      }
    });

    for (let i = 0; i < changes.length; i += 1) {
      const change = changes[i];
      await store.appendConsentEvent({
        user_id: userId,
        consent_type: change.consent_type,
        action: change.action,
        notice_version: catalog.DEFAULT_NOTICE_VERSION,
        source: source || "account_settings"
      });
    }

    const merged = Object.assign({}, current, patch);
    await store.upsertNotificationPreferences(userId, merged);

    return {
      ok: true,
      preferences: merged,
      changes: changes
    };
  }

  /** On deletion confirm: withdraw all optional prefs (append-only). */
  async function withdrawAllOptional(userId, source) {
    const current = await getPreferences(userId);
    const next = catalog.defaultPreferences();
    await setPreferences(userId, next, source || "account_deletion");
    return { previous: current, preferences: next };
  }

  return {
    getPreferences,
    setPreferences,
    recordConsentChange,
    latestConsentState,
    withdrawAllOptional,
    prefsFromRow,
    catalog
  };
}

module.exports = { createConsentService };
