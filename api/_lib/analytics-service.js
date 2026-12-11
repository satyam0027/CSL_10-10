"use strict";

const ALLOWED_CHANNELS = [
  "inner_wealth",
  "urban_sanyasi",
  "curesoullife_channel",
  "sarvesh_mishra_show",
  "google",
  "whatsapp",
  "referral"
];

const CHANNEL_LABELS = {
  inner_wealth: "The Inner Wealth",
  urban_sanyasi: "The Urban Sanyasi",
  curesoullife_channel: "CureSoulLife channel",
  sarvesh_mishra_show: "The Sarvesh Mishra Show",
  google: "Google",
  whatsapp: "WhatsApp",
  referral: "Referral"
};

const DB_GROUPS = ["general", "activation", "activity", "retention", "completion", "renewal"];

const FORBIDDEN_KEYS = [
  "email",
  "phone",
  "mobile",
  "otp",
  "code",
  "token",
  "session",
  "session_token",
  "answers",
  "health",
  "notes",
  "name",
  "full_name",
  "display_name",
  "member_id",
  "display_id",
  "user_id",
  "userid"
];

function sanitizeProperties(input) {
  const out = {};
  if (!input || typeof input !== "object") return out;
  Object.keys(input).forEach(function (key) {
    const lower = String(key).toLowerCase();
    if (FORBIDDEN_KEYS.indexOf(lower) !== -1) return;
    if (
      /email|phone|mobile|otp|token|session|health|answer|note|name|member[_-]?id|display[_-]?id|user[_-]?id/.test(
        lower
      )
    ) {
      return;
    }
    const val = input[key];
    if (val == null) return;
    if (typeof val === "string") out[key] = val.slice(0, 120);
    else if (typeof val === "number" || typeof val === "boolean") out[key] = val;
  });
  return out;
}

function sanitizeAttribution(input) {
  const raw = input && typeof input === "object" ? input : {};
  let channel = raw.channel_key ? String(raw.channel_key).trim() : null;
  if (channel && ALLOWED_CHANNELS.indexOf(channel) === -1) channel = null;
  return {
    channel_key: channel,
    channel_label:
      (channel && CHANNEL_LABELS[channel]) ||
      (raw.channel_label ? String(raw.channel_label).slice(0, 80) : null),
    landing_path: raw.landing_path
      ? String(raw.landing_path).split("?")[0].split("#")[0].slice(0, 240)
      : null,
    referrer_host: raw.referrer_host
      ? String(raw.referrer_host).toLowerCase().slice(0, 120)
      : null,
    utm_source: raw.utm_source ? String(raw.utm_source).slice(0, 80) : null,
    utm_medium: raw.utm_medium ? String(raw.utm_medium).slice(0, 80) : null,
    utm_campaign: raw.utm_campaign ? String(raw.utm_campaign).slice(0, 120) : null,
    utm_content: raw.utm_content ? String(raw.utm_content).slice(0, 120) : null,
    utm_term: raw.utm_term ? String(raw.utm_term).slice(0, 120) : null,
    captured_at: raw.captured_at || null
  };
}

function createAnalyticsService(deps) {
  const store = deps.store;

  async function attachSignupAttribution(userId, attribution) {
    if (!store.saveSignupAttribution) return null;
    const clean = sanitizeAttribution(attribution);
    return store.saveSignupAttribution(userId, clean);
  }

  async function recordEvent(input) {
    const eventName = String(input.event_name || "")
      .replace(/[^\w.-]/g, "")
      .slice(0, 64);
    let group = String(input.event_group || "activity");
    if (DB_GROUPS.indexOf(group) === -1) group = "activity";
    if (!eventName) {
      return { ok: false, status: 422, body: { ok: false, error: "validation", fields: ["event_name"] } };
    }

    // purchase reserved for later — accept but mark not implemented for GA side
    if (eventName === "purchase" && group === "general") {
      group = "general";
    }

    if (!store.insertAnalyticsEvent) {
      return { ok: true, status: 202, body: { ok: true, stored: false } };
    }

    const row = await store.insertAnalyticsEvent({
      user_id: input.user_id || null,
      event_name: eventName,
      event_group: group,
      path: input.path ? String(input.path).slice(0, 240) : null,
      channel_key:
        input.channel_key && ALLOWED_CHANNELS.indexOf(input.channel_key) !== -1
          ? input.channel_key
          : null,
      properties: sanitizeProperties(input.properties)
    });

    return {
      ok: true,
      status: 200,
      body: { ok: true, stored: true, id: row && row.id ? row.id : null }
    };
  }

  return {
    attachSignupAttribution,
    recordEvent,
    sanitizeAttribution,
    sanitizeProperties,
    ALLOWED_CHANNELS,
    CHANNEL_LABELS
  };
}

module.exports = {
  createAnalyticsService,
  sanitizeAttribution,
  sanitizeProperties,
  ALLOWED_CHANNELS,
  CHANNEL_LABELS
};
