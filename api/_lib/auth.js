"use strict";

/**
 * Primary email/password auth module.
 * Passwords and Auth recovery tokens live only in Supabase Auth.
 * App sessions (cookie + sessions table), Member ID, consents, and roles stay as built.
 *
 * Other login methods can be added beside signUp / signIn / signOut / resetPassword
 * without changing callers that use this surface.
 */

const {
  normalizeEmail,
  isValidEmail,
  hashIp,
  hashSessionToken,
  randomToken
} = require("./crypto-hash");
const { deviceKey, deviceLabel } = require("./device");
const { requiresMfa } = require("./roles");
const { DEFAULT_NOTICE_VERSION } = require("./consent-catalog");
const { createAnalyticsService } = require("./analytics-service");
const { createEmailSender } = require("./email-sender");
const { createNotificationService } = require("./notification-service");
const { safeLog } = require("./safe-log");

async function sendWelcomeQuietly(store, env, payload) {
  try {
    const sendEmail = createEmailSender(env);
    const notifications = createNotificationService({
      store: store,
      sendEmail: sendEmail,
      env: env
    });
    await notifications.sendWelcome(payload.userId, {
      email: payload.email,
      display_name: payload.display_name,
      locale: payload.locale
    });
  } catch (_err) {
    safeLog("welcome_send_failed", {});
  }
}

const INVALID_CREDENTIALS = {
  ok: false,
  status: 401,
  body: { ok: false, error: "invalid_credentials", message: "Email or password is incorrect." }
};

function createSupabaseClients(env) {
  const { createClient } = require("@supabase/supabase-js");
  const opts = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
  if (!env.supabaseUrl || !env.supabaseServiceRoleKey) {
    return { admin: null, anon: null };
  }
  const admin = createClient(env.supabaseUrl, env.supabaseServiceRoleKey, opts);
  const anon = env.supabaseAnonKey
    ? createClient(env.supabaseUrl, env.supabaseAnonKey, opts)
    : createClient(env.supabaseUrl, env.supabaseServiceRoleKey, opts);
  return { admin, anon };
}

function createAuthModule(deps) {
  const store = deps.store;
  const env = deps.env;
  const ipLimiter = deps.ipLimiter;
  const accountLimiter = deps.accountLimiter;
  const nowFn = deps.now || Date.now;
  const clients = deps.supabaseClients || createSupabaseClients(env);
  const analytics = createAnalyticsService({ store: store });
  const minLen = env.minPasswordLength || 8;

  function sessionTtlMs(kind) {
    if (kind === "staff") {
      return (env.staffSessionHours || 8) * 60 * 60 * 1000;
    }
    return (env.sessionDays || 60) * 24 * 60 * 60 * 1000;
  }

  function suspendedResult() {
    return {
      ok: false,
      status: 403,
      body: {
        ok: false,
        error: "suspended",
        support: {
          email: env.supportEmail,
          url: env.supportUrl,
          message: "This account is suspended."
        }
      }
    };
  }

  function redirectBase(input) {
    if (env.authRedirectBase) return env.authRedirectBase;
    if (input && input.origin) return String(input.origin).replace(/\/$/, "");
    return "";
  }

  async function issueAppSession(user, profile, input, purpose) {
    const roleRows = store.listRoleGrants ? await store.listRoleGrants(user.id) : [];
    const elevated = requiresMfa(roleRows);
    const sessionKind = elevated ? "staff" : "member";
    const ttlMs = sessionTtlMs(sessionKind);
    const nowIso = new Date(nowFn()).toISOString();
    const expiresAt = new Date(nowFn() + ttlMs).toISOString();
    const rawToken = randomToken(32);
    const tokenHash = hashSessionToken(env.sessionSecret, rawToken);
    const ip = String(input.ip || "unknown");
    const ua = input.userAgent || null;
    const dKey = deviceKey(env.otpPepper, ua, input.clientDeviceId);
    const mfaRow = elevated && store.getMfaSecret ? await store.getMfaSecret(user.id) : null;
    const mfaEnrolled = !!(mfaRow && mfaRow.secret_encrypted);
    const priorLoginAt = user.last_login_at || null;

    await store.createSession({
      user_id: user.id,
      token_hash: tokenHash,
      expires_at: expiresAt,
      user_agent: ua,
      ip_hash: hashIp(env.otpPepper, ip),
      device_key: dKey,
      device_label: deviceLabel(ua),
      last_used_at: nowIso,
      session_kind: sessionKind,
      reauth_at: nowIso,
      mfa_verified_at: elevated ? null : nowIso
    });

    if (store.updateUser) {
      user = (await store.updateUser(user.id, { last_login_at: nowIso })) || user;
    }

    if (purpose === "register") {
      await analytics.recordEvent({
        user_id: user.id,
        event_name: "member_activation",
        event_group: "activation",
        channel_key:
          input.attribution && input.attribution.channel_key
            ? input.attribution.channel_key
            : null,
        properties: { purpose: "register" }
      });
    } else if (purpose === "login") {
      await analytics.recordEvent({
        user_id: user.id,
        event_name: priorLoginAt ? "returning_member" : "login",
        event_group: priorLoginAt ? "retention" : "general",
        properties: { purpose: "login" }
      });
    }

    let memberType = "free_member";
    let membershipLabel = "Free member";
    try {
      const { membershipTier, ROLE_LABELS } = require("./roles");
      const { isEntitlementActive, isProductActive } = require("./entitlements");
      const rows = store.listEntitlementsForUser ? await store.listEntitlementsForUser(user.id) : [];
      const skus = [];
      for (let i = 0; i < rows.length; i += 1) {
        const row = rows[i];
        if (!isEntitlementActive(row, nowFn())) continue;
        const product = store.getProductById ? await store.getProductById(row.product_id) : null;
        if (!product || !isProductActive(product)) continue;
        skus.push(product.sku);
      }
      memberType = membershipTier(roleRows, skus);
      membershipLabel = ROLE_LABELS[memberType] || membershipLabel;
    } catch (_err) {
      /* keep free_member defaults */
    }

    return {
      ok: true,
      status: 200,
      sessionToken: rawToken,
      sessionExpiresAt: expiresAt,
      userId: user.id,
      body: {
        ok: true,
        purpose: purpose,
        session_kind: sessionKind,
        mfa_required: elevated && mfaEnrolled,
        mfa_enrollment_required: elevated && !mfaEnrolled,
        member: {
          display_id: user.display_id,
          display_name: (profile && profile.display_name) || null,
          locale: (profile && profile.locale) || null,
          status: user.status,
          member_type: memberType,
          membership_label: membershipLabel
        }
      }
    };
  }

  async function ensureMemberForAuthUser(authUser, opts) {
    let user = await store.findUserById(authUser.id);
    if (user) {
      const profile = await store.findProfileByUserId(user.id);
      return { user, profile, created: false };
    }

    const email =
      normalizeEmail((authUser.email || (opts && opts.email) || "").toString()) || null;
    const displayName =
      (opts && opts.display_name) ||
      (authUser.user_metadata &&
        (authUser.user_metadata.full_name || authUser.user_metadata.name)) ||
      null;

    const created = await store.createUserWithProfileAndContact({
      id: authUser.id,
      email: email,
      display_name: displayName,
      locale: (opts && opts.locale) || null,
      registration_source: (opts && opts.registration_source) || "web_login_upgrade"
    });
    return { user: created.user, profile: created.profile, created: true };
  }

  function registerConsentRows(consents) {
    const version = DEFAULT_NOTICE_VERSION;
    const rows = [
      { purpose: "age_18_declaration", policy_version: version, source: "register" },
      { purpose: "terms_of_use", policy_version: version, source: "register" },
      { purpose: "privacy_notice", policy_version: version, source: "register" }
    ];
    if (consents && consents.marketing) {
      rows.push({ purpose: "marketing", policy_version: version, source: "register" });
    }
    return rows;
  }

  /**
   * Create Auth user (password in Supabase Auth only) + member row, consents, optional session.
   */
  async function signUp(input) {
    const email = normalizeEmail(input.email);
    const password = String(input.password || "");
    const displayName = String(input.display_name || input.name || "").trim();
    const consents = input.consents && typeof input.consents === "object" ? input.consents : {};
    const ip = String(input.ip || "unknown");

    if (!isValidEmail(email)) {
      return { ok: false, status: 422, body: { ok: false, error: "validation", field: "email" } };
    }
    if (!displayName || displayName.length > 120) {
      return { ok: false, status: 422, body: { ok: false, error: "validation", field: "name" } };
    }
    if (password.length < minLen) {
      return {
        ok: false,
        status: 422,
        body: { ok: false, error: "validation", field: "password", message: "Password must be at least 8 characters." }
      };
    }
    if (!consents.age_18 || !consents.terms || !consents.privacy_notice) {
      return { ok: false, status: 422, body: { ok: false, error: "validation", field: "consent" } };
    }

    const ipCheck = ipLimiter.hit("signup-ip:" + ip);
    if (ipCheck.limited) {
      return {
        ok: false,
        status: 429,
        body: { ok: false, error: "rate_limited", retry_after_seconds: ipCheck.retryAfterSeconds }
      };
    }

    if (!clients.admin) {
      return { ok: false, status: 503, body: { ok: false, error: "auth_unavailable" } };
    }

    const existing = await store.findVerifiedContactByEmail(email);
    if (existing) {
      return {
        ok: false,
        status: 409,
        body: { ok: false, error: "existing_email", message: "This email already has an account.", next: "login" }
      };
    }

    const emailConfirmRequired = !!env.emailConfirmRequired;
    const { data: createdAuth, error: createErr } = await clients.admin.auth.admin.createUser({
      email: email,
      password: password,
      email_confirm: !emailConfirmRequired,
      user_metadata: { full_name: displayName }
    });

    if (createErr || !createdAuth || !createdAuth.user) {
      const msg = String((createErr && createErr.message) || "");
      if (/already|registered|exists/i.test(msg)) {
        return {
          ok: false,
          status: 409,
          body: { ok: false, error: "existing_email", message: "This email already has an account.", next: "login" }
        };
      }
      safeLog("sign_up_auth_failed", { reason: "create_user" });
      return { ok: false, status: 500, body: { ok: false, error: "sign_up_failed" } };
    }

    const authUser = createdAuth.user;
    let member;
    try {
      member = await store.createUserWithProfileAndContact({
        id: authUser.id,
        email: email,
        display_name: displayName,
        locale: input.locale || null,
        registration_source: "web_register"
      });
      if (store.createConsentRecords) {
        await store.createConsentRecords(member.user.id, registerConsentRows(consents));
      }
      if (input.attribution && store.saveSignupAttribution) {
        try {
          await store.saveSignupAttribution(member.user.id, input.attribution);
        } catch (_attrErr) {
          /* non-fatal */
        }
      }
    } catch (err) {
      try {
        await clients.admin.auth.admin.deleteUser(authUser.id);
      } catch (_del) {
        /* ignore */
      }
      if (err && err.code === "duplicate_contact") {
        return {
          ok: false,
          status: 409,
          body: { ok: false, error: "existing_email", message: "This email already has an account.", next: "login" }
        };
      }
      safeLog("sign_up_member_failed", {});
      return { ok: false, status: 500, body: { ok: false, error: "sign_up_failed" } };
    }

    // Transactional welcome (in-app + email). Not marketing. Safe copy only.
    await sendWelcomeQuietly(store, env, {
      userId: member.user.id,
      email: email,
      display_name: displayName,
      locale: input.locale || null
    });

    if (emailConfirmRequired) {
      safeLog("sign_up_pending_confirm", {});
      return {
        ok: true,
        status: 200,
        body: {
          ok: true,
          purpose: "register",
          email_confirmation_required: true,
          message: "Check your email to confirm your account before signing in.",
          member: {
            display_id: member.user.display_id,
            display_name: displayName,
            status: member.user.status
          }
        }
      };
    }

    const sessioned = await issueAppSession(member.user, member.profile, input, "register");
    safeLog("sign_up_ok", { session_kind: sessioned.body.session_kind });
    return sessioned;
  }

  /**
   * Verify password via Supabase Auth; issue app session. Never stores the password.
   */
  async function signIn(input) {
    const email = normalizeEmail(input.email);
    const password = String(input.password || "");
    const ip = String(input.ip || "unknown");

    if (!isValidEmail(email) || password.length < 1) {
      return INVALID_CREDENTIALS;
    }

    const failIpPre = ipLimiter.check("signin-fail-ip:" + ip);
    if (failIpPre.limited) {
      return {
        ok: false,
        status: 429,
        body: { ok: false, error: "rate_limited", retry_after_seconds: failIpPre.retryAfterSeconds }
      };
    }
    const failEmailPre = accountLimiter.check("signin-fail-email:" + email);
    if (failEmailPre.limited) {
      return {
        ok: false,
        status: 429,
        body: {
          ok: false,
          error: "rate_limited",
          retry_after_seconds: failEmailPre.retryAfterSeconds
        }
      };
    }
    const ipCheck = ipLimiter.hit("signin-ip:" + ip);
    if (ipCheck.limited) {
      return {
        ok: false,
        status: 429,
        body: { ok: false, error: "rate_limited", retry_after_seconds: ipCheck.retryAfterSeconds }
      };
    }

    if (!clients.anon) {
      return { ok: false, status: 503, body: { ok: false, error: "auth_unavailable" } };
    }

    const { data, error } = await clients.anon.auth.signInWithPassword({
      email: email,
      password: password
    });

    if (error || !data || !data.user) {
      const failIp = ipLimiter.hit("signin-fail-ip:" + ip);
      const failEmail = accountLimiter.hit("signin-fail-email:" + email);
      if (failIp.limited || failEmail.limited) {
        return {
          ok: false,
          status: 429,
          body: {
            ok: false,
            error: "rate_limited",
            retry_after_seconds: Math.max(
              failIp.retryAfterSeconds || 0,
              failEmail.retryAfterSeconds || 0
            )
          }
        };
      }
      return INVALID_CREDENTIALS;
    }

    // Discard Supabase session — passwords/tokens stay in Auth; we only keep our app session.
    try {
      await clients.anon.auth.signOut();
    } catch (_e) {
      /* ignore */
    }

    const authUser = data.user;
    if (env.emailConfirmRequired && !authUser.email_confirmed_at && !authUser.confirmed_at) {
      return {
        ok: false,
        status: 403,
        body: {
          ok: false,
          error: "email_unconfirmed",
          message: "Confirm your email before signing in."
        }
      };
    }

    let member;
    try {
      member = await ensureMemberForAuthUser(authUser, { email: email });
    } catch (_err) {
      safeLog("auth.sign_in_failed", { reason: "ensure_member" });
      return {
        ok: false,
        status: 500,
        body: {
          ok: false,
          error: "sign_in_failed",
          message: "Sign-in could not finish. Please try again or contact support."
        }
      };
    }

    if (member.user.status === "suspended") return suspendedResult();
    if (member.user.status === "closed") {
      return { ok: false, status: 403, body: { ok: false, error: "closed" } };
    }

    const sessioned = await issueAppSession(member.user, member.profile, input, "login");
    safeLog("sign_in_ok", { session_kind: sessioned.body.session_kind });
    return sessioned;
  }

  /** Revoke the current app session (sessions table + cookie cleared by handler). */
  async function signOut(sessionToken) {
    const raw = String(sessionToken || "");
    if (!raw) {
      return { ok: true, status: 200, body: { ok: true, signed_in: false } };
    }
    const tokenHash = hashSessionToken(env.sessionSecret, raw);
    const session = await store.findSessionByTokenHash(tokenHash);
    if (session) {
      await store.revokeSession(session.id);
    }
    return { ok: true, status: 200, body: { ok: true, signed_in: false } };
  }

  /**
   * Start recovery (Supabase Auth email). Always generic success to avoid account enumeration.
   * resetPassword({ password, code|token_hash }) completes the change — password only in Auth.
   */
  async function resetPassword(input) {
    const action = String(input.action || "request").toLowerCase();

    if (action === "request" || action === "forgot") {
      const email = normalizeEmail(input.email);
      const ip = String(input.ip || "unknown");
      const ipCheck = ipLimiter.hit("reset-ip:" + ip);
      if (ipCheck.limited) {
        return {
          ok: false,
          status: 429,
          body: { ok: false, error: "rate_limited", retry_after_seconds: ipCheck.retryAfterSeconds }
        };
      }
      if (isValidEmail(email) && clients.anon) {
        const base = redirectBase(input);
        const redirectTo = base ? base + "/reset-password/" : undefined;
        try {
          await clients.anon.auth.resetPasswordForEmail(email, redirectTo ? { redirectTo: redirectTo } : undefined);
        } catch (_err) {
          safeLog("reset_request_failed", {});
        }
      }
      return {
        ok: true,
        status: 200,
        body: {
          ok: true,
          message: "If an account exists for that email, you will receive reset instructions shortly."
        }
      };
    }

    // Complete reset
    const password = String(input.password || "");
    if (password.length < minLen) {
      return {
        ok: false,
        status: 422,
        body: { ok: false, error: "validation", field: "password", message: "Password must be at least 8 characters." }
      };
    }
    if (!clients.anon) {
      return { ok: false, status: 503, body: { ok: false, error: "auth_unavailable" } };
    }

    const code = String(input.code || "").trim();
    const tokenHash = String(input.token_hash || input.token || "").trim();
    let authUser = null;

    if (code) {
      const exchanged = await clients.anon.auth.exchangeCodeForSession(code);
      if (exchanged.error || !exchanged.data || !exchanged.data.user) {
        return {
          ok: false,
          status: 400,
          body: { ok: false, error: "invalid_reset", message: "This reset link is invalid or has expired." }
        };
      }
      authUser = exchanged.data.user;
    } else if (tokenHash) {
      const verified = await clients.anon.auth.verifyOtp({
        token_hash: tokenHash,
        type: "recovery"
      });
      if (verified.error || !verified.data || !verified.data.user) {
        return {
          ok: false,
          status: 400,
          body: { ok: false, error: "invalid_reset", message: "This reset link is invalid or has expired." }
        };
      }
      authUser = verified.data.user;
    } else {
      return { ok: false, status: 422, body: { ok: false, error: "validation", field: "token" } };
    }

    const updated = await clients.anon.auth.updateUser({ password: password });
    if (updated.error) {
      return {
        ok: false,
        status: 400,
        body: { ok: false, error: "reset_failed", message: "Could not update password. Request a new reset link." }
      };
    }

    try {
      await clients.anon.auth.signOut();
    } catch (_e) {
      /* ignore */
    }

    let member;
    try {
      member = await ensureMemberForAuthUser(authUser, {});
    } catch (_err) {
      return {
        ok: true,
        status: 200,
        body: { ok: true, purpose: "password_reset", signed_in: false, message: "Password updated. You can sign in." }
      };
    }

    if (member.user.status === "suspended") return suspendedResult();
    if (member.user.status === "closed") {
      return { ok: false, status: 403, body: { ok: false, error: "closed" } };
    }

    const sessioned = await issueAppSession(member.user, member.profile, input, "login");
    sessioned.body.purpose = "password_reset";
    sessioned.body.message = "Password updated.";
    safeLog("password_reset_ok", {});
    return sessioned;
  }

  function otpDisabled() {
    return {
      ok: false,
      status: 404,
      body: { ok: false, error: "otp_disabled", message: "Email code sign-in is not enabled." }
    };
  }

  /**
   * Send a Supabase Auth email OTP (delivered by project SMTP / Resend).
   * Does not create new Auth users — sign-up remains password (or explicit register).
   */
  async function signInWithOtp(input) {
    if (!env.otpLoginEnabled) return otpDisabled();

    const email = normalizeEmail(input.email);
    const ip = String(input.ip || "unknown");

    if (!isValidEmail(email)) {
      return { ok: false, status: 422, body: { ok: false, error: "validation", field: "email" } };
    }

    const ipCheck = ipLimiter.hit("otp-login-ip:" + ip);
    if (ipCheck.limited) {
      return {
        ok: false,
        status: 429,
        body: { ok: false, error: "rate_limited", retry_after_seconds: ipCheck.retryAfterSeconds }
      };
    }
    const emailCheck = accountLimiter.hit("otp-login-email:" + email);
    if (emailCheck.limited) {
      return {
        ok: false,
        status: 429,
        body: {
          ok: false,
          error: "rate_limited",
          retry_after_seconds: emailCheck.retryAfterSeconds
        }
      };
    }

    if (!clients.anon) {
      return { ok: false, status: 503, body: { ok: false, error: "auth_unavailable" } };
    }

    const { error } = await clients.anon.auth.signInWithOtp({
      email: email,
      options: { shouldCreateUser: false }
    });

    if (error) {
      const msg = String(error.message || "");
      // Non-revealing when the address is unknown; clear when rate-limited by Auth.
      if (/rate|too many|limit/i.test(msg)) {
        return {
          ok: false,
          status: 429,
          body: {
            ok: false,
            error: "rate_limited",
            message: "Too many code requests. Please wait and try again."
          }
        };
      }
      safeLog("sign_in_otp_send", { ok: false });
      // Same generic copy whether or not the email exists (avoid enumeration).
      return {
        ok: true,
        status: 200,
        body: {
          ok: true,
          purpose: "otp_login",
          message: "If an account exists for that email, a one-time code is on its way.",
          resend_after_seconds: 60
        }
      };
    }

    safeLog("sign_in_otp_send", { ok: true });
    return {
      ok: true,
      status: 200,
      body: {
        ok: true,
        purpose: "otp_login",
        message: "If an account exists for that email, a one-time code is on its way.",
        resend_after_seconds: 60
      }
    };
  }

  /**
   * Verify Supabase Auth email OTP and issue the app session.
   */
  async function verifyOtp(input) {
    if (!env.otpLoginEnabled) return otpDisabled();

    const email = normalizeEmail(input.email);
    const token = String(input.code || input.token || "").replace(/\s+/g, "");
    const ip = String(input.ip || "unknown");

    if (!isValidEmail(email)) {
      return { ok: false, status: 422, body: { ok: false, error: "validation", field: "email" } };
    }
    if (!/^\d{6,8}$/.test(token)) {
      return {
        ok: false,
        status: 422,
        body: {
          ok: false,
          error: "validation",
          field: "code",
          message: "Enter the code from your email."
        }
      };
    }

    const failIpPre = ipLimiter.check("otp-verify-fail-ip:" + ip);
    if (failIpPre.limited) {
      return {
        ok: false,
        status: 429,
        body: { ok: false, error: "rate_limited", retry_after_seconds: failIpPre.retryAfterSeconds }
      };
    }
    const failEmailPre = accountLimiter.check("otp-verify-fail-email:" + email);
    if (failEmailPre.limited) {
      return {
        ok: false,
        status: 429,
        body: {
          ok: false,
          error: "rate_limited",
          retry_after_seconds: failEmailPre.retryAfterSeconds
        }
      };
    }

    if (!clients.anon) {
      return { ok: false, status: 503, body: { ok: false, error: "auth_unavailable" } };
    }

    const { data, error } = await clients.anon.auth.verifyOtp({
      email: email,
      token: token,
      type: "email"
    });

    if (error || !data || !data.user) {
      ipLimiter.hit("otp-verify-fail-ip:" + ip);
      accountLimiter.hit("otp-verify-fail-email:" + email);
      const msg = String((error && error.message) || "");
      if (/expired/i.test(msg)) {
        return {
          ok: false,
          status: 401,
          body: {
            ok: false,
            error: "code_expired",
            message: "That code has expired. Request a new one."
          }
        };
      }
      return {
        ok: false,
        status: 401,
        body: {
          ok: false,
          error: "invalid_code",
          message: "That code is incorrect or no longer valid."
        }
      };
    }

    try {
      await clients.anon.auth.signOut();
    } catch (_e) {
      /* discard Auth session; keep app session only */
    }

    let member;
    try {
      member = await ensureMemberForAuthUser(data.user, { email: email });
    } catch (_err) {
      safeLog("auth.verify_otp_failed", { reason: "ensure_member" });
      return {
        ok: false,
        status: 500,
        body: {
          ok: false,
          error: "sign_in_failed",
          message: "Sign-in could not finish. Please try again or contact support."
        }
      };
    }

    if (member.user.status === "suspended") return suspendedResult();
    if (member.user.status === "closed") {
      return { ok: false, status: 403, body: { ok: false, error: "closed" } };
    }

    const sessioned = await issueAppSession(member.user, member.profile, input, "login");
    safeLog("sign_in_otp_ok", { session_kind: sessioned.body.session_kind });
    return sessioned;
  }

  return {
    signUp: signUp,
    signIn: signIn,
    signInWithOtp: signInWithOtp,
    verifyOtp: verifyOtp,
    signOut: signOut,
    resetPassword: resetPassword
  };
}

module.exports = {
  createAuthModule,
  createSupabaseClients,
  INVALID_CREDENTIALS
};
