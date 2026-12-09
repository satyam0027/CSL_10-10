"use strict";

/** Optional communication / analytics preferences — all default unchecked. */
const PREFERENCE_TYPES = [
  "wellness_emails",
  "whatsapp_updates",
  "daily_practice_reminders",
  "course_program_offers",
  "optional_analytics"
];

/**
 * Reserved separate consent types (room kept; dedicated flows arrive later).
 * Not marketing prefs. Not OTP / booking / receipt / service messages.
 */
const RESERVED_CONSENT_TYPES = [
  "assessment_processing",
  "consultation_data",
  "web_push",
  "call_recording",
  "testimonials",
  "identifiable_research"
];

const REGISTER_NOTICE_TYPES = [
  "age_18_declaration",
  "terms_of_use",
  "privacy_notice",
  "marketing"
];

const ALL_CONSENT_TYPES = PREFERENCE_TYPES.concat(RESERVED_CONSENT_TYPES, REGISTER_NOTICE_TYPES);

const DEFAULT_NOTICE_VERSION = "v1";

const PREFERENCE_LABELS = {
  wellness_emails: "Wellness emails",
  whatsapp_updates: "WhatsApp updates",
  daily_practice_reminders: "Daily practice reminders",
  course_program_offers: "Course and program offers",
  optional_analytics: "Optional analytics"
};

const RESERVED_LABELS = {
  assessment_processing: "Assessment processing",
  consultation_data: "Consultation data",
  web_push: "Web push notifications",
  call_recording: "Call recording",
  testimonials: "Testimonials",
  identifiable_research: "Identifiable research"
};

function defaultPreferences() {
  const out = {};
  PREFERENCE_TYPES.forEach(function (key) {
    out[key] = false;
  });
  return out;
}

function isPreferenceType(type) {
  return PREFERENCE_TYPES.indexOf(String(type || "")) !== -1;
}

function isKnownConsentType(type) {
  return ALL_CONSENT_TYPES.indexOf(String(type || "")) !== -1;
}

function isMemberToggleable(type) {
  return isPreferenceType(type) || RESERVED_CONSENT_TYPES.indexOf(String(type || "")) !== -1;
}

module.exports = {
  PREFERENCE_TYPES,
  RESERVED_CONSENT_TYPES,
  REGISTER_NOTICE_TYPES,
  ALL_CONSENT_TYPES,
  DEFAULT_NOTICE_VERSION,
  PREFERENCE_LABELS,
  RESERVED_LABELS,
  defaultPreferences,
  isPreferenceType,
  isKnownConsentType,
  isMemberToggleable
};
