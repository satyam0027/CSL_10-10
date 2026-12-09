"use strict";

const path = require("path");
const suggestions = require("../../js/onboarding-suggestions.js");

let listsCache = null;

function loadLists() {
  if (listsCache) return listsCache;
  // eslint-disable-next-line import/no-dynamic-require, global-require
  listsCache = require(path.join(__dirname, "../../js/onboarding-lists.json"));
  return listsCache;
}

function isValidLocale(value) {
  return value === "en" || value === "hi";
}

function isValidCountry(code) {
  if (!code) return false;
  const lists = loadLists();
  return lists.countries.some(function (c) {
    return c.code === code;
  });
}

function isValidTimezone(tz) {
  if (!tz) return false;
  const lists = loadLists();
  if (lists.timezones.indexOf(tz) !== -1) return true;
  try {
    Intl.DateTimeFormat(undefined, { timeZone: String(tz) });
    return true;
  } catch (_err) {
    return false;
  }
}

function createOnboardingService(deps) {
  const store = deps.store;

  async function getStatus(userId) {
    const pref = await store.getPreference(userId, "onboarding");
    const value = (pref && pref.preference_value) || {};
    const status = value.status || "pending";
    const interests = suggestions.normalizeInterestIds(value.interests || []);
    return {
      status: status,
      needs_onboarding: status !== "completed" && status !== "skipped",
      interests: interests,
      suggestions: suggestions.suggestForInterests(interests),
      disclaimer: suggestions.DISCLAIMER
    };
  }

  async function skip(userId) {
    await store.upsertPreference(userId, "onboarding", {
      status: "skipped",
      skipped_at: new Date().toISOString()
    });
    return {
      ok: true,
      status: 200,
      body: { ok: true, onboarding: { status: "skipped", needs_onboarding: false } }
    };
  }

  async function complete(userId, input) {
    const interestIds = suggestions.normalizeInterestIds(input.interests || []);
    const prefs = input.preferences && typeof input.preferences === "object" ? input.preferences : {};
    const profilePatch = {};

    // Save only confirmed fields present on the payload.
    if (Object.prototype.hasOwnProperty.call(prefs, "locale")) {
      if (!isValidLocale(prefs.locale)) {
        return {
          ok: false,
          status: 422,
          body: { ok: false, error: "validation", fields: ["locale"] }
        };
      }
      profilePatch.locale = prefs.locale;
    }
    if (Object.prototype.hasOwnProperty.call(prefs, "country_code")) {
      if (!isValidCountry(prefs.country_code)) {
        return {
          ok: false,
          status: 422,
          body: { ok: false, error: "validation", fields: ["country_code"] }
        };
      }
      profilePatch.country_code = prefs.country_code;
    }
    if (Object.prototype.hasOwnProperty.call(prefs, "timezone")) {
      if (!isValidTimezone(prefs.timezone)) {
        return {
          ok: false,
          status: 422,
          body: { ok: false, error: "validation", fields: ["timezone"] }
        };
      }
      profilePatch.timezone = prefs.timezone;
    }
    if (Object.prototype.hasOwnProperty.call(prefs, "city")) {
      const city = String(prefs.city || "").trim().slice(0, 80);
      profilePatch.city = city || null;
    }

    if (Object.keys(profilePatch).length && store.updateProfile) {
      await store.updateProfile(userId, profilePatch);
    }

    await store.upsertPreference(userId, "onboarding", {
      status: "completed",
      completed_at: new Date().toISOString(),
      interests: interestIds
    });

    if (interestIds.length) {
      await store.upsertPreference(userId, "interests", { ids: interestIds });
    }

    return {
      ok: true,
      status: 200,
      body: {
        ok: true,
        onboarding: {
          status: "completed",
          needs_onboarding: false,
          interests: interestIds,
          suggestions: suggestions.suggestForInterests(interestIds),
          disclaimer: suggestions.DISCLAIMER
        }
      }
    };
  }

  return {
    getStatus: getStatus,
    skip: skip,
    complete: complete,
    loadLists: loadLists,
    suggestions: suggestions
  };
}

module.exports = {
  createOnboardingService,
  loadLists,
  isValidLocale,
  isValidCountry,
  isValidTimezone
};
