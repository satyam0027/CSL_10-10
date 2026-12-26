/**
 * Browser → /api auth helpers. No tokens, passwords, or Supabase keys in localStorage.
 * Password auth surface: signUp, signIn, signOut, resetPassword (via /api).
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.CSLAuthApi = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  var csrfToken = "";
  var DEVICE_KEY = "csl_device_id";
  var MEMBER_CACHE_PREFIX = "csl_member_";
  var PRACTICE_RESUME_KEY = "csl-practice-resume";

  function readCookie(name) {
    if (typeof document === "undefined") return "";
    var parts = String(document.cookie || "").split(";");
    for (var i = 0; i < parts.length; i += 1) {
      var part = parts[i].trim();
      if (part.indexOf(name + "=") === 0) {
        try {
          return decodeURIComponent(part.slice(name.length + 1));
        } catch (e) {
          return part.slice(name.length + 1);
        }
      }
    }
    return "";
  }

  async function parseJson(response) {
    var data = {};
    try {
      data = await response.json();
    } catch (e) {
      data = {};
    }
    return { ok: response.ok, status: response.status, data: data };
  }

  function getOrCreateDeviceId() {
    if (typeof sessionStorage === "undefined") return "";
    try {
      var existing = sessionStorage.getItem(DEVICE_KEY);
      if (existing) return existing;
      var id =
        "d_" +
        Math.random().toString(36).slice(2) +
        Date.now().toString(36);
      sessionStorage.setItem(DEVICE_KEY, id);
      return id;
    } catch (e) {
      return "";
    }
  }

  function clearMemberClientState() {
    csrfToken = "";
    try {
      if (typeof sessionStorage !== "undefined") {
        var keys = [];
        for (var i = 0; i < sessionStorage.length; i += 1) {
          var k = sessionStorage.key(i);
          if (k && k.indexOf(MEMBER_CACHE_PREFIX) === 0) keys.push(k);
        }
        keys.forEach(function (k) {
          sessionStorage.removeItem(k);
        });
      }
    } catch (e) {
      /* ignore */
    }
    try {
      if (typeof localStorage !== "undefined") {
        localStorage.removeItem(PRACTICE_RESUME_KEY);
      }
    } catch (e) {
      /* ignore */
    }
  }

  function withDeviceHeaders(headers) {
    var out = Object.assign({}, headers || {});
    var deviceId = getOrCreateDeviceId();
    if (deviceId) out["x-csl-device-id"] = deviceId;
    return out;
  }

  var authFlags = { otp_login_enabled: false, loaded: false };

  async function ensureCsrf() {
    csrfToken = readCookie("csl_csrf") || csrfToken;
    if (csrfToken && authFlags.loaded) return csrfToken;
    var response = await fetch("/api/csrf", {
      method: "GET",
      credentials: "same-origin",
      headers: { Accept: "application/json" }
    });
    var parsed = await parseJson(response);
    csrfToken = (parsed.data && parsed.data.csrf_token) || readCookie("csl_csrf") || "";
    if (parsed.data) {
      authFlags.otp_login_enabled = !!parsed.data.otp_login_enabled;
      authFlags.loaded = true;
    }
    return csrfToken;
  }

  async function getAuthFlags() {
    await ensureCsrf();
    return { otp_login_enabled: !!authFlags.otp_login_enabled };
  }

  async function post(path, body) {
    var token = await ensureCsrf();
    var response = await fetch(path, {
      method: "POST",
      credentials: "same-origin",
      headers: withDeviceHeaders({
        Accept: "application/json",
        "Content-Type": "application/json",
        "x-csrf-token": token
      }),
      body: JSON.stringify(body || {})
    });
    if (response.status === 403) {
      csrfToken = "";
      token = await ensureCsrf();
      response = await fetch(path, {
        method: "POST",
        credentials: "same-origin",
        headers: withDeviceHeaders({
          Accept: "application/json",
          "Content-Type": "application/json",
          "x-csrf-token": token
        }),
        body: JSON.stringify(body || {})
      });
    }
    return parseJson(response);
  }

  async function getMe() {
    var response = await fetch("/api/auth/me", {
      method: "GET",
      credentials: "same-origin",
      headers: withDeviceHeaders({ Accept: "application/json" })
    });
    return parseJson(response);
  }

  function signUp(payload) {
    return post("/api/auth/sign-up", payload);
  }

  function signIn(payload) {
    return post("/api/auth/sign-in", payload);
  }

  function signInWithOtp(payload) {
    return post("/api/auth/sign-in-otp", payload);
  }

  function verifyOtp(payload) {
    return post("/api/auth/verify-otp", payload);
  }

  async function signOut() {
    var result = await post("/api/auth/logout", {});
    clearMemberClientState();
    return result;
  }

  function resetPassword(payload) {
    var action = payload && payload.action ? payload.action : "request";
    if (action === "request" || action === "forgot") {
      return post("/api/auth/forgot-password", { email: payload.email });
    }
    return post("/api/auth/reset-password", {
      password: payload.password,
      code: payload.code,
      token_hash: payload.token_hash || payload.token
    });
  }

  /** @deprecated OTP — kept for reauth helpers only */
  function requestCode(payload) {
    return post("/api/auth/request-code", payload);
  }

  function verifyCode(payload) {
    return post("/api/auth/verify-code", payload);
  }

  async function logout() {
    return signOut();
  }

  async function logoutAll() {
    var result = await post("/api/auth/logout-all", {});
    clearMemberClientState();
    return result;
  }

  async function getMemberMe() {
    var response = await fetch("/api/member/me", {
      method: "GET",
      credentials: "same-origin",
      headers: withDeviceHeaders({ Accept: "application/json" })
    });
    return parseJson(response);
  }

  /** First-screen Home dashboard only — no private notification bodies. */
  async function getMemberHome() {
    var response = await fetch("/api/member/home", {
      method: "GET",
      credentials: "same-origin",
      headers: withDeviceHeaders({ Accept: "application/json" })
    });
    return parseJson(response);
  }

  async function getMemberActivity(view, params) {
    var qs = new URLSearchParams();
    qs.set("view", view || "progress");
    if (params) {
      Object.keys(params).forEach(function (key) {
        if (params[key] != null && params[key] !== "") qs.set(key, String(params[key]));
      });
    }
    var response = await fetch("/api/member/activity?" + qs.toString(), {
      method: "GET",
      credentials: "same-origin",
      headers: withDeviceHeaders({ Accept: "application/json" })
    });
    return parseJson(response);
  }

  async function getNotifications(view) {
    var qs = new URLSearchParams();
    qs.set("view", view || "list");
    var response = await fetch("/api/member/notifications?" + qs.toString(), {
      method: "GET",
      credentials: "same-origin",
      headers: withDeviceHeaders({ Accept: "application/json" })
    });
    return parseJson(response);
  }

  async function postNotifications(payload) {
    var token = await ensureCsrf();
    var response = await fetch("/api/member/notifications", {
      method: "POST",
      credentials: "same-origin",
      headers: withDeviceHeaders({
        Accept: "application/json",
        "Content-Type": "application/json",
        "x-csrf-token": token
      }),
      body: JSON.stringify(payload || {})
    });
    if (response.status === 403) {
      csrfToken = "";
      token = await ensureCsrf();
      response = await fetch("/api/member/notifications", {
        method: "POST",
        credentials: "same-origin",
        headers: withDeviceHeaders({
          Accept: "application/json",
          "Content-Type": "application/json",
          "x-csrf-token": token
        }),
        body: JSON.stringify(payload || {})
      });
    }
    return parseJson(response);
  }

  async function patchReminderPreferences(payload) {
    var token = await ensureCsrf();
    var response = await fetch("/api/member/notifications", {
      method: "PATCH",
      credentials: "same-origin",
      headers: withDeviceHeaders({
        Accept: "application/json",
        "Content-Type": "application/json",
        "x-csrf-token": token
      }),
      body: JSON.stringify(payload || {})
    });
    if (response.status === 403) {
      csrfToken = "";
      token = await ensureCsrf();
      response = await fetch("/api/member/notifications", {
        method: "PATCH",
        credentials: "same-origin",
        headers: withDeviceHeaders({
          Accept: "application/json",
          "Content-Type": "application/json",
          "x-csrf-token": token
        }),
        body: JSON.stringify(payload || {})
      });
    }
    return parseJson(response);
  }

  async function getMemberPractices() {
    var response = await fetch("/api/member/practices", {
      method: "GET",
      credentials: "same-origin",
      headers: withDeviceHeaders({ Accept: "application/json" })
    });
    return parseJson(response);
  }

  /** Library cards only; search and filters stay in the browser. */
  async function getMemberLearningLibrary() {
    var response = await fetch("/api/member/learning?view=library", {
      method: "GET",
      credentials: "same-origin",
      headers: withDeviceHeaders({ Accept: "application/json" })
    });
    return parseJson(response);
  }

  /** One published module for the module page; 404 for anything else. */
  async function getMemberLearningModule(slug) {
    var qs = new URLSearchParams();
    qs.set("view", "module");
    qs.set("m", slug || "");
    var response = await fetch("/api/member/learning?" + qs.toString(), {
      method: "GET",
      credentials: "same-origin",
      headers: withDeviceHeaders({ Accept: "application/json" })
    });
    return parseJson(response);
  }

  /** Published pathways with this member's "X of N completed". */
  async function getMemberLearningPathways() {
    var response = await fetch("/api/member/learning?view=pathways", {
      method: "GET",
      credentials: "same-origin",
      headers: withDeviceHeaders({ Accept: "application/json" })
    });
    return parseJson(response);
  }

  /** One published pathway for the pathway page; 404 for anything else. */
  async function getMemberLearningPathway(slug) {
    var qs = new URLSearchParams();
    qs.set("view", "pathway");
    qs.set("p", slug || "");
    var response = await fetch("/api/member/learning?" + qs.toString(), {
      method: "GET",
      credentials: "same-origin",
      headers: withDeviceHeaders({ Accept: "application/json" })
    });
    return parseJson(response);
  }

  async function memberPracticePlayGet(slug) {
    var qs = new URLSearchParams();
    qs.set("slug", slug || "");
    var response = await fetch("/api/member/practice-play?" + qs.toString(), {
      method: "GET",
      credentials: "same-origin",
      headers: withDeviceHeaders({ Accept: "application/json" })
    });
    return parseJson(response);
  }

  async function memberPracticeCaptionsGet(slug) {
    var qs = new URLSearchParams();
    qs.set("slug", slug || "");
    qs.set("captions", "1");
    var response = await fetch("/api/member/practice-play?" + qs.toString(), {
      method: "GET",
      credentials: "same-origin",
      headers: withDeviceHeaders({ Accept: "text/vtt" })
    });
    var text = "";
    try {
      text = await response.text();
    } catch (e) {
      text = "";
    }
    return { ok: response.ok, status: response.status, text: text };
  }

  async function memberPracticeDiscomfortPost(payload) {
    return memberPracticePlayPost(
      Object.assign({}, payload || {}, { action: "discomfort" })
    );
  }

  async function memberPracticePlayPost(payload) {
    var token = await ensureCsrf();
    var response = await fetch("/api/member/practice-play", {
      method: "POST",
      credentials: "same-origin",
      headers: withDeviceHeaders({
        Accept: "application/json",
        "Content-Type": "application/json",
        "x-csrf-token": token
      }),
      body: JSON.stringify(payload || {})
    });
    if (response.status === 403) {
      csrfToken = "";
      token = await ensureCsrf();
      response = await fetch("/api/member/practice-play", {
        method: "POST",
        credentials: "same-origin",
        headers: withDeviceHeaders({
          Accept: "application/json",
          "Content-Type": "application/json",
          "x-csrf-token": token
        }),
        body: JSON.stringify(payload || {})
      });
    }
    return parseJson(response);
  }

  async function postMemberActivity(payload, opts) {
    var keepalive = !!(opts && opts.keepalive);
    var token = keepalive ? csrfToken || readCookie("csl_csrf") : await ensureCsrf();
    if (!token) token = await ensureCsrf();
    var response = await fetch("/api/member/activity", {
      method: "POST",
      credentials: "same-origin",
      keepalive: keepalive,
      headers: withDeviceHeaders({
        Accept: "application/json",
        "Content-Type": "application/json",
        "x-csrf-token": token
      }),
      body: JSON.stringify(payload || {})
    });
    if (response.status === 403 && !keepalive) {
      csrfToken = "";
      token = await ensureCsrf();
      response = await fetch("/api/member/activity", {
        method: "POST",
        credentials: "same-origin",
        headers: withDeviceHeaders({
          Accept: "application/json",
          "Content-Type": "application/json",
          "x-csrf-token": token
        }),
        body: JSON.stringify(payload || {})
      });
    }
    return parseJson(response);
  }

  async function patchMemberMe(payload) {
    var token = await ensureCsrf();
    var response = await fetch("/api/member/me", {
      method: "PATCH",
      credentials: "same-origin",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "x-csrf-token": token
      },
      body: JSON.stringify(payload || {})
    });
    if (response.status === 403) {
      csrfToken = "";
      token = await ensureCsrf();
      response = await fetch("/api/member/me", {
        method: "PATCH",
        credentials: "same-origin",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "x-csrf-token": token
        },
        body: JSON.stringify(payload || {})
      });
    }
    return parseJson(response);
  }

  async function getOnboarding() {
    var response = await fetch("/api/member/onboarding", {
      method: "GET",
      credentials: "same-origin",
      headers: { Accept: "application/json" }
    });
    return parseJson(response);
  }

  function postOnboarding(payload) {
    return post("/api/member/onboarding", payload);
  }

  async function getPreferences() {
    var response = await fetch("/api/member/preferences", {
      method: "GET",
      credentials: "same-origin",
      headers: { Accept: "application/json" }
    });
    return parseJson(response);
  }

  async function patchPreferences(payload) {
    var token = await ensureCsrf();
    var response = await fetch("/api/member/preferences", {
      method: "PATCH",
      credentials: "same-origin",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "x-csrf-token": token
      },
      body: JSON.stringify(payload || {})
    });
    return parseJson(response);
  }

  async function getConsents() {
    var response = await fetch("/api/member/consents", {
      method: "GET",
      credentials: "same-origin",
      headers: { Accept: "application/json" }
    });
    return parseJson(response);
  }

  function postConsent(payload) {
    return post("/api/member/consents", payload);
  }

  async function getPrivacy(view) {
    var q = view ? "?view=" + encodeURIComponent(view) : "";
    var response = await fetch("/api/member/privacy" + q, {
      method: "GET",
      credentials: "same-origin",
      headers: { Accept: "application/json" }
    });
    return parseJson(response);
  }

  function postPrivacy(payload) {
    return post("/api/member/privacy", payload);
  }

  function requestReauth() {
    return post("/api/auth/reauth", { action: "request" });
  }

  function verifyReauth(payload) {
    return post("/api/auth/reauth", Object.assign({ action: "verify" }, payload || {}));
  }

  function startEmailChange(payload) {
    return post("/api/member/email", Object.assign({ action: "start" }, payload || {}));
  }

  function verifyEmailChangeOld(payload) {
    return post("/api/member/email", Object.assign({ action: "verify_old" }, payload || {}));
  }

  function verifyEmailChangeNew(payload) {
    return post("/api/member/email", Object.assign({ action: "verify_new" }, payload || {}));
  }

  function mfaSessionPlain(error) {
    if (error === "missing") return "You are not signed in. Log in again in this tab.";
    if (error === "invalid") return "Your sign-in could not be verified. Log in again in this tab.";
    if (error === "revoked") return "This sign-in was ended. Log in again in this tab.";
    if (error === "expired") return "Your session has expired. Log in again in this tab.";
    if (error === "device_mismatch") {
      return "Your session does not match this browser. Log in again in this tab.";
    }
    if (error === "suspended") {
      return "This account is suspended. Contact support for help signing in again.";
    }
    if (error === "closed") return "This account is closed.";
    return "";
  }

  function withMfaResult(result, failPrefix) {
    var data = (result && result.data) || {};
    var error = data.error || "";
    var plain = mfaSessionPlain(error);
    var out = {
      ok: !!(result && result.ok && data.ok !== false),
      status: result && result.status,
      data: data,
      secret: data.secret,
      otpauth_url: data.otpauth_url,
      mfa_enrolled: data.mfa_enrolled,
      mfa_verified: data.mfa_verified
    };
    if (plain) {
      out.error = error;
      out.message = failPrefix + " " + plain;
    } else if (data.message) {
      out.message = data.message;
    }
    return out;
  }

  async function mfaStatus() {
    var response = await fetch("/api/auth/mfa", {
      method: "GET",
      credentials: "include",
      headers: { Accept: "application/json" }
    });
    return parseJson(response);
  }

  async function mfaEnrollStart() {
    var result = await post("/api/auth/mfa", { action: "enroll_start" });
    return withMfaResult(result, "Enrollment failed.");
  }

  async function mfaEnrollConfirm(payload) {
    var result = await post(
      "/api/auth/mfa",
      Object.assign({ action: "enroll_confirm" }, payload || {})
    );
    return withMfaResult(result, "Could not confirm enrollment.");
  }

  async function mfaVerify(payload) {
    var result = await post("/api/auth/mfa", Object.assign({ action: "verify" }, payload || {}));
    return withMfaResult(result, "Could not verify the code.");
  }

  async function listRoles() {
    var response = await fetch("/api/member/roles", {
      method: "GET",
      credentials: "include",
      headers: { Accept: "application/json" }
    });
    return parseJson(response);
  }

  async function listEntitlements() {
    var response = await fetch("/api/member/entitlements", {
      method: "GET",
      credentials: "include",
      headers: { Accept: "application/json" }
    });
    return parseJson(response);
  }

  function buildQuery(params) {
    var qs = new URLSearchParams();
    Object.keys(params || {}).forEach(function (key) {
      var value = params[key];
      if (value != null && String(value) !== "") qs.set(key, String(value));
    });
    var s = qs.toString();
    return s ? "?" + s : "";
  }

  async function adminMembers(filters) {
    var response = await fetch("/api/admin/members" + buildQuery(filters || {}), {
      method: "GET",
      credentials: "include",
      headers: { Accept: "application/json" }
    });
    return parseJson(response);
  }

  function adminSuspendMember(displayId) {
    return post("/api/admin/members", { action: "suspend", display_id: displayId });
  }

  function adminRestoreMember(displayId) {
    return post("/api/admin/members", { action: "restore", display_id: displayId });
  }

  function adminExportMembers(filters) {
    return post("/api/admin/members", { action: "export", filters: filters || {} });
  }

  function adminMarketingExport(channel) {
    return post("/api/admin/members", { action: "marketing_export", channel: channel });
  }

  async function adminSettingsOverview() {
    var response = await fetch("/api/admin/settings", {
      method: "GET",
      credentials: "include",
      headers: { Accept: "application/json" }
    });
    return parseJson(response);
  }

  function adminSettingsAction(action, payload) {
    var body = Object.assign({}, payload || {}, { action: action });
    return post("/api/admin/settings", body);
  }

  async function adminPracticesList(includeFeatured) {
    var url = "/api/admin/practices";
    if (includeFeatured) url += "?include=featured";
    var response = await fetch(url, {
      method: "GET",
      credentials: "same-origin",
      headers: withDeviceHeaders({ Accept: "application/json" })
    });
    return parseJson(response);
  }

  async function adminPracticeGet(practiceId) {
    var response = await fetch(
      "/api/admin/practices?id=" + encodeURIComponent(practiceId),
      {
        method: "GET",
        credentials: "same-origin",
        headers: withDeviceHeaders({ Accept: "application/json" })
      }
    );
    return parseJson(response);
  }

  function adminPracticesAction(action, payload) {
    var body = Object.assign({}, payload || {}, { action: action });
    return post("/api/admin/practices", body);
  }

  async function adminModulesGet(params) {
    var query = [];
    ["id", "status", "domain", "view", "exclude"].forEach(function (key) {
      if (params && params[key]) query.push(key + "=" + encodeURIComponent(params[key]));
    });
    var url = "/api/admin/modules" + (query.length ? "?" + query.join("&") : "");
    var response = await fetch(url, {
      method: "GET",
      credentials: "same-origin",
      headers: withDeviceHeaders({ Accept: "application/json" })
    });
    return parseJson(response);
  }

  function adminModulesPost(action, payload) {
    var body = Object.assign({}, payload || {}, { action: action });
    return post("/api/admin/modules", body);
  }

  async function adminIpGet(params) {
    var query = [];
    ["id", "view", "archived"].forEach(function (key) {
      if (params && params[key]) query.push(key + "=" + encodeURIComponent(params[key]));
    });
    var url = "/api/admin/ip" + (query.length ? "?" + query.join("&") : "");
    var response = await fetch(url, {
      method: "GET",
      credentials: "same-origin",
      headers: withDeviceHeaders({ Accept: "application/json" })
    });
    return parseJson(response);
  }

  function adminIpPost(action, payload) {
    var body = Object.assign({}, payload || {}, { action: action });
    return post("/api/admin/ip", body);
  }

  async function adminExpertsGet(params) {
    var query = [];
    ["id", "view"].forEach(function (key) {
      if (params && params[key]) query.push(key + "=" + encodeURIComponent(params[key]));
    });
    var url = "/api/admin/experts" + (query.length ? "?" + query.join("&") : "");
    var response = await fetch(url, {
      method: "GET",
      credentials: "same-origin",
      headers: withDeviceHeaders({ Accept: "application/json" })
    });
    return parseJson(response);
  }

  async function memberExpertsGet(params) {
    var query = [];
    ["view", "service", "from", "to", "tz"].forEach(function (key) {
      if (params && params[key]) query.push(key + "=" + encodeURIComponent(params[key]));
    });
    var url = "/api/member/experts" + (query.length ? "?" + query.join("&") : "");
    var response = await fetch(url, {
      method: "GET",
      credentials: "same-origin",
      headers: withDeviceHeaders({ Accept: "application/json" })
    });
    return parseJson(response);
  }

  async function memberAppointmentsGet(params) {
    var url = "/api/member/appointments";
    if (params && params.id) url += "?id=" + encodeURIComponent(params.id);
    var response = await fetch(url, {
      method: "GET",
      credentials: "same-origin",
      headers: withDeviceHeaders({ Accept: "application/json" })
    });
    return parseJson(response);
  }

  function memberAppointmentsBook(payload) {
    return post("/api/member/appointments", Object.assign({}, payload || {}, { action: "book" }));
  }

  function adminExpertsPost(action, payload) {
    var body = Object.assign({}, payload || {}, { action: action });
    return post("/api/admin/experts", body);
  }

  async function adminIpCsv(archived) {
    var url = "/api/admin/ip?view=export";
    if (archived) url += "&archived=" + encodeURIComponent(archived);
    var response = await fetch(url, {
      method: "GET",
      credentials: "same-origin",
      headers: withDeviceHeaders({ Accept: "text/csv" })
    });
    if (!response.ok) {
      var failed = await parseJson(response);
      return {
        ok: false,
        status: response.status,
        error: (failed.data && failed.data.error) || "csv_failed",
        message: (failed.data && failed.data.message) || "CSV download failed."
      };
    }
    var blob = await response.blob();
    var objectUrl = URL.createObjectURL(blob);
    var link = document.createElement("a");
    var filename = "ip-register.csv";
    var disposition = response.headers && response.headers.get ? response.headers.get("Content-Disposition") : "";
    var match = /filename="([^"]+)"/.exec(disposition || "");
    if (match) filename = match[1];
    link.href = objectUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(objectUrl);
    return { ok: true, status: response.status };
  }

  async function adminDiscomfortReportsGet() {
    var response = await fetch("/api/admin/practices?view=discomfort", {
      method: "GET",
      credentials: "same-origin",
      headers: withDeviceHeaders({ Accept: "application/json" })
    });
    return parseJson(response);
  }

  function adminDiscomfortReviewedPost(reportId) {
    return adminPracticesAction("discomfort_reviewed", { report_id: reportId });
  }

  async function adminPracticeAnalyticsGet(month) {
    var url = "/api/admin/practices?view=analytics";
    if (month) url += "&month=" + encodeURIComponent(month);
    var response = await fetch(url, {
      method: "GET",
      credentials: "same-origin",
      headers: withDeviceHeaders({ Accept: "application/json" })
    });
    return parseJson(response);
  }

  async function adminPracticeAnalyticsCsv(month) {
    var url = "/api/admin/practices?view=analytics&format=csv";
    if (month) url += "&month=" + encodeURIComponent(month);
    var response = await fetch(url, {
      method: "GET",
      credentials: "same-origin",
      headers: withDeviceHeaders({ Accept: "text/csv" })
    });
    if (!response.ok) {
      var failed = await parseJson(response);
      return {
        ok: false,
        status: response.status,
        error: (failed.data && failed.data.error) || "csv_failed",
        message: (failed.data && failed.data.message) || "CSV download failed."
      };
    }
    var blob = await response.blob();
    var objectUrl = URL.createObjectURL(blob);
    var link = document.createElement("a");
    var filename = "practice-analytics-" + (month || "month") + ".csv";
    var disposition = response.headers && response.headers.get ? response.headers.get("Content-Disposition") : "";
    var match = /filename="([^"]+)"/.exec(disposition || "");
    if (match) filename = match[1];
    link.href = objectUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(objectUrl);
    return { ok: true, status: response.status };
  }

  async function adminLearningReportGet(month) {
    var url = "/api/admin/modules?view=report";
    if (month) url += "&month=" + encodeURIComponent(month);
    var response = await fetch(url, {
      method: "GET",
      credentials: "same-origin",
      headers: withDeviceHeaders({ Accept: "application/json" })
    });
    return parseJson(response);
  }

  async function adminLearningReportCsv(month) {
    var url = "/api/admin/modules?view=report&format=csv";
    if (month) url += "&month=" + encodeURIComponent(month);
    var response = await fetch(url, {
      method: "GET",
      credentials: "same-origin",
      headers: withDeviceHeaders({ Accept: "text/csv" })
    });
    if (!response.ok) {
      var failed = await parseJson(response);
      return {
        ok: false,
        status: response.status,
        error: (failed.data && failed.data.error) || "csv_failed",
        message: (failed.data && failed.data.message) || "CSV download failed."
      };
    }
    var blob = await response.blob();
    var objectUrl = URL.createObjectURL(blob);
    var link = document.createElement("a");
    var filename = "learning-report-" + (month || "month") + ".csv";
    var disposition = response.headers && response.headers.get ? response.headers.get("Content-Disposition") : "";
    var match = /filename="([^"]+)"/.exec(disposition || "");
    if (match) filename = match[1];
    link.href = objectUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(objectUrl);
    return { ok: true, status: response.status };
  }

  return {
    ensureCsrf: ensureCsrf,
    getAuthFlags: getAuthFlags,
    getMe: getMe,
    signUp: signUp,
    signIn: signIn,
    signInWithOtp: signInWithOtp,
    verifyOtp: verifyOtp,
    signOut: signOut,
    resetPassword: resetPassword,
    getMemberMe: getMemberMe,
    getMemberHome: getMemberHome,
    getMemberActivity: getMemberActivity,
    postMemberActivity: postMemberActivity,
    getMemberPractices: getMemberPractices,
    getMemberLearningLibrary: getMemberLearningLibrary,
    getMemberLearningModule: getMemberLearningModule,
    getMemberLearningPathways: getMemberLearningPathways,
    getMemberLearningPathway: getMemberLearningPathway,
    memberPracticePlayGet: memberPracticePlayGet,
    memberPracticeCaptionsGet: memberPracticeCaptionsGet,
    memberPracticePlayPost: memberPracticePlayPost,
    memberPracticeDiscomfortPost: memberPracticeDiscomfortPost,
    getPracticePlay: memberPracticePlayGet,
    postPracticePlay: memberPracticePlayPost,
    getNotifications: getNotifications,
    postNotifications: postNotifications,
    patchReminderPreferences: patchReminderPreferences,
    patchMemberMe: patchMemberMe,
    getOnboarding: getOnboarding,
    postOnboarding: postOnboarding,
    getPreferences: getPreferences,
    patchPreferences: patchPreferences,
    getConsents: getConsents,
    postConsent: postConsent,
    getPrivacy: getPrivacy,
    postPrivacy: postPrivacy,
    requestCode: requestCode,
    verifyCode: verifyCode,
    logout: logout,
    logoutAll: logoutAll,
    requestReauth: requestReauth,
    verifyReauth: verifyReauth,
    startEmailChange: startEmailChange,
    verifyEmailChangeOld: verifyEmailChangeOld,
    verifyEmailChangeNew: verifyEmailChangeNew,
    mfaStatus: mfaStatus,
    mfaEnrollStart: mfaEnrollStart,
    mfaEnrollConfirm: mfaEnrollConfirm,
    mfaVerify: mfaVerify,
    listRoles: listRoles,
    listEntitlements: listEntitlements,
    adminMembers: adminMembers,
    adminSuspendMember: adminSuspendMember,
    adminRestoreMember: adminRestoreMember,
    adminExportMembers: adminExportMembers,
    adminMarketingExport: adminMarketingExport,
    adminSettingsOverview: adminSettingsOverview,
    adminSettingsAction: adminSettingsAction,
    adminPracticesList: adminPracticesList,
    adminPracticeGet: adminPracticeGet,
    adminPracticesAction: adminPracticesAction,
    adminModulesGet: adminModulesGet,
    adminModulesPost: adminModulesPost,
    adminIpGet: adminIpGet,
    adminIpPost: adminIpPost,
    adminIpCsv: adminIpCsv,
    memberExpertsGet: memberExpertsGet,
    memberAppointmentsGet: memberAppointmentsGet,
    memberAppointmentsBook: memberAppointmentsBook,
    adminExpertsGet: adminExpertsGet,
    adminExpertsPost: adminExpertsPost,
    adminDiscomfortReportsGet: adminDiscomfortReportsGet,
    adminDiscomfortReviewedPost: adminDiscomfortReviewedPost,
    adminPracticeAnalyticsGet: adminPracticeAnalyticsGet,
    adminPracticeAnalyticsCsv: adminPracticeAnalyticsCsv,
    adminLearningReportGet: adminLearningReportGet,
    adminLearningReportCsv: adminLearningReportCsv,
    getOrCreateDeviceId: getOrCreateDeviceId,
    clearMemberClientState: clearMemberClientState
  };
});
