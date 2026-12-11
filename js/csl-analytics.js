/**
 * CureSoulLife first-party attribution + analytics router.
 * - Captures UTM / landing / known channels (no device fingerprinting).
 * - GA4 receives only general label events when optional analytics is allowed.
 * - Activity, retention, completion, renewals stay first-party (API/DB).
 * - Never sends name, phone, email, OTP, answers, health data or notes.
 * - No ad audiences from health interests (ad_* consent stays denied).
 */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.CSLAnalytics = api;
    if (root.document) {
      if (root.document.readyState === "loading") {
        root.document.addEventListener("DOMContentLoaded", function () {
          api.boot();
        });
      } else {
        api.boot();
      }
    }
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (root) {
  var STORAGE_KEY = "csl_attribution_v1";
  var CONSENT_KEY = "csl_optional_analytics";

  var CHANNELS = {
    inner_wealth: {
      label: "The Inner Wealth",
      match: [/inner[_\s-]?wealth/i, /theinnerwealth/i]
    },
    urban_sanyasi: {
      label: "The Urban Sanyasi",
      match: [/urban[_\s-]?sanyasi/i, /urbansanyasi/i]
    },
    curesoullife_channel: {
      label: "CureSoulLife channel",
      match: [/curesoullife[_\s-]?channel/i, /csl[_\s-]?channel/i, /youtube\.com\/.*curesoullife/i]
    },
    sarvesh_mishra_show: {
      label: "The Sarvesh Mishra Show",
      match: [/sarvesh[_\s-]?mishra/i, /sarveshmishrashow/i]
    },
    google: {
      label: "Google",
      match: [/^google$/i, /googleads/i, /gclid/i]
    },
    whatsapp: {
      label: "WhatsApp",
      match: [/whatsapp/i, /^wa$/i]
    },
    referral: {
      label: "Referral",
      match: []
    }
  };

  /** General events allowed on GA4 (labels only). */
  var GA_GENERAL_EVENTS = {
    page_view: true,
    registration_start: true,
    verification_request: true,
    sign_up: true,
    login: true,
    purchase: true,
    // Legacy aliases mapped to general labels
    join_free: true,
    check_in: true,
    guidance_enquiry: true,
    notify_me: true
  };

  /** First-party DB event groups (never forwarded to GA). */
  var DB_EVENT_GROUPS = {
    member_activation: "activation",
    returning_member: "retention",
    activity: "activity",
    retention: "retention",
    completion: "completion",
    renewal: "renewal"
  };

  var FORBIDDEN_PROP_KEYS = {
    name: true,
    full_name: true,
    display_name: true,
    phone: true,
    mobile: true,
    email: true,
    otp: true,
    code: true,
    token: true,
    session: true,
    session_token: true,
    answers: true,
    answer: true,
    health: true,
    notes: true,
    note: true,
    assessment: true,
    consultation: true,
    member_id: true,
    display_id: true,
    user_id: true,
    userid: true
  };

  function safePath(pathname) {
    try {
      var p = String(pathname || "/").split("?")[0].split("#")[0];
      if (!p || p.charAt(0) !== "/") p = "/" + p;
      return p.slice(0, 240);
    } catch (e) {
      return "/";
    }
  }

  function hostOf(url) {
    try {
      if (!url) return null;
      return new URL(url, "https://curesoullife.org").hostname.toLowerCase();
    } catch (e) {
      return null;
    }
  }

  function readStorage() {
    try {
      var raw = root.sessionStorage && root.sessionStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function writeStorage(data) {
    try {
      if (root.sessionStorage) {
        root.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(data));
      }
    } catch (e) {
      /* private mode */
    }
  }

  function getOptionalAnalyticsAllowed() {
    if (isThirdPartyBlockedPage()) return false;
    try {
      var v = root.localStorage && root.localStorage.getItem(CONSENT_KEY);
      if (v === "1" || v === "true") return true;
      if (v === "0" || v === "false") return false;
    } catch (e) {
      /* ignore */
    }
    return false;
  }

  function setOptionalAnalyticsAllowed(allowed) {
    try {
      if (root.localStorage) {
        root.localStorage.setItem(CONSENT_KEY, allowed ? "1" : "0");
      }
    } catch (e) {
      /* ignore */
    }
    applyGtagConsent(!!allowed);
  }

  function applyGtagConsent(allowed) {
    root.dataLayer = root.dataLayer || [];
    if (typeof root.gtag !== "function") {
      root.gtag = function () {
        root.dataLayer.push(arguments);
      };
    }
    // Never enable ads / health-interest audiences.
    root.gtag("consent", "update", {
      analytics_storage: allowed ? "granted" : "denied",
      ad_storage: "denied",
      ad_user_data: "denied",
      ad_personalization: "denied"
    });
  }

  function isThirdPartyBlockedPage() {
    if (!root.document) return false;
    if (root.document.documentElement.getAttribute("data-csl-no-third-party-analytics") === "1") {
      return true;
    }
    if (root.document.body && root.document.body.getAttribute("data-csl-no-third-party-analytics") === "1") {
      return true;
    }
    var path = safePath(root.location && root.location.pathname);
    if (/\/programs\/life-reset-check-in\/?$/.test(path)) return true;
    if (/\/app\/assessment\/?/.test(path)) return true;
    if (/\/app\/experts\/?/.test(path)) return true;
    if (/\/guidance\/(free|yoga|ayurveda)-expert\/?/.test(path)) return true;
    if (/\/personal-guidance\/?/.test(path)) return true;
    if (/\/practices\/[^/]+\/?$/.test(path) && path.indexOf("/practices/") === 0) {
      // Practice detail screens omit third-party analytics.
      if (path !== "/practices/" && path !== "/practices") return true;
    }
    return false;
  }

  function matchChannelFromText(text) {
    var s = String(text || "");
    if (!s) return null;
    var keys = Object.keys(CHANNELS);
    for (var i = 0; i < keys.length; i += 1) {
      var key = keys[i];
      if (key === "referral") continue;
      var rules = CHANNELS[key].match || [];
      for (var j = 0; j < rules.length; j += 1) {
        if (rules[j].test(s)) return key;
      }
    }
    return null;
  }

  function resolveChannel(utm, referrerHost) {
    var blob = [utm.utm_source, utm.utm_medium, utm.utm_campaign, utm.utm_content, utm.utm_term]
      .filter(Boolean)
      .join(" ");
    var fromUtm = matchChannelFromText(blob);
    if (fromUtm) return fromUtm;
    if (utm.gclid) return "google";
    if (referrerHost) {
      if (/google\./i.test(referrerHost)) return "google";
      if (/whatsapp|wa\.me/i.test(referrerHost)) return "whatsapp";
      var fromRef = matchChannelFromText(referrerHost);
      if (fromRef) return fromRef;
      if (
        referrerHost.indexOf("curesoullife.org") === -1 &&
        referrerHost.indexOf("localhost") === -1
      ) {
        return "referral";
      }
    }
    return null;
  }

  function captureAttribution(force) {
    var existing = readStorage();
    if (existing && existing.landing_path && !force) {
      // Refresh UTM if a new campaign arrives on a later page in the session.
      try {
        var params = new URLSearchParams(root.location.search || "");
        var hasUtm =
          params.get("utm_source") ||
          params.get("utm_campaign") ||
          params.get("utm_medium") ||
          params.get("gclid");
        if (!hasUtm) return existing;
      } catch (e) {
        return existing;
      }
    }

    var params;
    try {
      params = new URLSearchParams(root.location.search || "");
    } catch (e) {
      params = new URLSearchParams();
    }

    var utm = {
      utm_source: (params.get("utm_source") || "").slice(0, 80) || null,
      utm_medium: (params.get("utm_medium") || "").slice(0, 80) || null,
      utm_campaign: (params.get("utm_campaign") || "").slice(0, 120) || null,
      utm_content: (params.get("utm_content") || "").slice(0, 120) || null,
      utm_term: (params.get("utm_term") || "").slice(0, 120) || null,
      gclid: (params.get("gclid") || "").slice(0, 100) || null
    };

    var referrer = root.document && root.document.referrer ? root.document.referrer : "";
    var referrerHost = hostOf(referrer);
    var channel = resolveChannel(utm, referrerHost);
    var landing =
      (existing && existing.landing_path) ||
      safePath(root.location && root.location.pathname);

    var data = {
      channel_key: channel,
      channel_label: channel && CHANNELS[channel] ? CHANNELS[channel].label : null,
      landing_path: landing,
      referrer_host: referrerHost,
      utm_source: utm.utm_source,
      utm_medium: utm.utm_medium,
      utm_campaign: utm.utm_campaign,
      utm_content: utm.utm_content,
      utm_term: utm.utm_term,
      captured_at: (existing && existing.captured_at) || new Date().toISOString()
    };
    writeStorage(data);
    return data;
  }

  function getAttribution() {
    return readStorage() || captureAttribution();
  }

  function sanitizeProps(props) {
    var out = {};
    if (!props || typeof props !== "object") return out;
    Object.keys(props).forEach(function (key) {
      var k = String(key).toLowerCase();
      if (FORBIDDEN_PROP_KEYS[k]) return;
      if (/email|phone|mobile|otp|token|session|health|answer|note|name|member[_-]?id|display[_-]?id|user[_-]?id/.test(k)) return;
      var val = props[key];
      if (val == null) return;
      if (typeof val === "string") out[key] = val.slice(0, 120);
      else if (typeof val === "number" || typeof val === "boolean") out[key] = val;
    });
    return out;
  }

  function mapLegacyEvent(name) {
    if (name === "join_free") return "registration_start";
    return name;
  }

  function pushGa(eventName, params) {
    if (!getOptionalAnalyticsAllowed()) return;
    if (isThirdPartyBlockedPage()) return;
    var safe = String(eventName || "").replace(/[^\w.-]/g, "").slice(0, 64);
    if (!safe || !GA_GENERAL_EVENTS[safe]) return;
    var mapped = mapLegacyEvent(safe);
    if (!GA_GENERAL_EVENTS[mapped] && mapped !== safe) return;

    root.dataLayer = root.dataLayer || [];
    var payload = { event: mapped };
    var clean = sanitizeProps(params);
    Object.keys(clean).forEach(function (k) {
      payload[k] = clean[k];
    });
    // Attribution labels only (no PII).
    var attr = getAttribution();
    if (attr.channel_key) payload.channel_key = attr.channel_key;
    if (attr.landing_path) payload.landing_path = attr.landing_path;

    root.dataLayer.push(payload);
    if (typeof root.gtag === "function") {
      root.gtag("event", mapped, sanitizeProps(payload));
    }
  }

  function postDbEvent(eventName, group, props) {
    var body = {
      event_name: String(eventName || "").slice(0, 64),
      event_group: String(group || "activity").slice(0, 32),
      path: safePath(root.location && root.location.pathname),
      channel_key: (getAttribution() && getAttribution().channel_key) || null,
      properties: sanitizeProps(props)
    };
    if (!body.event_name) return Promise.resolve(null);
    return fetch("/api/analytics/event", {
      method: "POST",
      credentials: "same-origin",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json"
      },
      body: JSON.stringify(body)
    }).catch(function () {
      return null;
    });
  }

  /**
   * Track an analytics event.
   * General funnel events may go to GA4 (if consented).
   * Activation / retention / activity / completion / renewal stay in DB.
   */
  function track(eventName, props) {
    var name = String(eventName || "").replace(/[^\w.-]/g, "").slice(0, 64);
    if (!name) return;

    if (DB_EVENT_GROUPS[name] || /^(activity|retention|completion|renewal)_/.test(name)) {
      var group = DB_EVENT_GROUPS[name] || name.split("_")[0];
      postDbEvent(name, group, props);
      return;
    }

    if (GA_GENERAL_EVENTS[name] || GA_GENERAL_EVENTS[mapLegacyEvent(name)]) {
      pushGa(name, props);
      // Mirror auth funnel milestones first-party without PII (signed-in later).
      if (
        name === "sign_up" ||
        name === "login" ||
        name === "member_activation" ||
        name === "returning_member"
      ) {
        /* sign_up/login are GA general; activation/returning are DB-only above */
      }
    }
  }

  function trackDb(eventName, props) {
    var name = String(eventName || "").replace(/[^\w.-]/g, "").slice(0, 64);
    var group = DB_EVENT_GROUPS[name] || "activity";
    return postDbEvent(name, group, props);
  }

  function boot() {
    if (isThirdPartyBlockedPage()) {
      applyGtagConsent(false);
      // Capture attribution without third-party tags.
      captureAttribution();
      return;
    }

    captureAttribution();
    applyGtagConsent(getOptionalAnalyticsAllowed());

    if (getOptionalAnalyticsAllowed()) {
      pushGa("page_view", { page_path: safePath(root.location && root.location.pathname) });
    }

    if (root.document) {
      root.document.addEventListener("click", function (event) {
        var el = event.target && event.target.closest && event.target.closest("[data-ga-event]");
        if (!el || el.closest("form")) return;
        track(el.getAttribute("data-ga-event"));
      });
    }
  }

  /** Sync member preference → local consent flag + gtag. */
  async function syncFromMemberPreferences(AuthApi) {
    if (!AuthApi || !AuthApi.getPreferences) return;
    try {
      var res = await AuthApi.getPreferences();
      var allowed = !!(
        res &&
        res.ok &&
        res.preferences &&
        res.preferences.optional_analytics === true
      );
      setOptionalAnalyticsAllowed(allowed);
    } catch (e) {
      /* stay default denied */
    }
  }

  return {
    CHANNELS: CHANNELS,
    GA_GENERAL_EVENTS: GA_GENERAL_EVENTS,
    boot: boot,
    captureAttribution: captureAttribution,
    getAttribution: getAttribution,
    track: track,
    trackDb: trackDb,
    pushGa: pushGa,
    setOptionalAnalyticsAllowed: setOptionalAnalyticsAllowed,
    getOptionalAnalyticsAllowed: getOptionalAnalyticsAllowed,
    isThirdPartyBlockedPage: isThirdPartyBlockedPage,
    syncFromMemberPreferences: syncFromMemberPreferences,
    sanitizeProps: sanitizeProps,
    resolveChannel: resolveChannel
  };
});
