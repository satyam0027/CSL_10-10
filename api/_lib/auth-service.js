"use strict";

const {
  normalizeEmail,
  isValidEmail,
  hashDestination,
  hashIp,
  hashSessionToken,
  createOtpHash,
  verifyOtpHash,
  randomDigits,
  randomToken
} = require("./crypto-hash");
const { deviceKey, deviceLabel } = require("./device");
const { writeAudit } = require("./audit");
const { requiresMfa } = require("./roles");
const {
  generateSecret,
  verifyTotp,
  otpauthUrl,
  encryptSecret,
  decryptSecret
} = require("./totp");
const { createAnalyticsService } = require("./analytics-service");
const { isTestAppEnv } = require("./env");
const { verifyPassword } = require("./test-password");
const { safeLog } = require("./safe-log");

const OTP_TTL_MS = 5 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;
const MAX_ATTEMPTS = 5;
const EMAIL_CHANGE_TTL_MS = 60 * 60 * 1000;
const MFA_SESSION_FAILURES = {
  missing: true,
  invalid: true,
  revoked: true,
  expired: true,
  device_mismatch: true,
  suspended: true,
  closed: true
};

/** Session failure JSON for MFA. Never includes tokens, cookies, or hashes. */
function mfaSessionFailure(resolved) {
  const reason = resolved && resolved.reason;
  const error = MFA_SESSION_FAILURES[reason] ? reason : "invalid";
  const body = { ok: false, error: error };
  if (resolved && resolved.message) body.message = resolved.message;
  if (error === "suspended" && resolved && resolved.support) body.support = resolved.support;
  return { ok: false, status: 401, body: body };
}

function supportPayload(env) {
  return {
    email: env.supportEmail,
    url: env.supportUrl,
    message:
      "This account is suspended. Contact CureSoulLife support for help signing in again."
  };
}

function createAuthService(deps) {
  const store = deps.store;
  const env = deps.env;
  const deliverOtp = deps.deliverOtp;
  const ipLimiter = deps.ipLimiter;
  const accountLimiter = deps.accountLimiter;
  const nowFn = deps.now || Date.now;
  const digitsFn = deps.randomDigits || randomDigits;
  const analytics = createAnalyticsService({ store: store });

  function suspendedResult() {
    return {
      ok: false,
      status: 403,
      body: {
        ok: false,
        error: "suspended",
        support: supportPayload(env)
      }
    };
  }

  async function requestCode(input) {
    const email = normalizeEmail(input.email);
    const intent = String(input.intent || "").toLowerCase();
    const ip = String(input.ip || "unknown");

    if (!isValidEmail(email)) {
      return { ok: false, status: 422, body: { ok: false, error: "validation", fields: ["email"] } };
    }
    if (intent !== "login" && intent !== "register") {
      return { ok: false, status: 422, body: { ok: false, error: "validation", fields: ["intent"] } };
    }

    const ipCheck = ipLimiter.hit("ip:" + ip);
    if (ipCheck.limited) {
      return {
        ok: false,
        status: 429,
        body: { ok: false, error: "rate_limited", scope: "ip", retry_after_seconds: ipCheck.retryAfterSeconds }
      };
    }

    const accountKey = hashDestination(env.otpPepper, "email", email);
    const accountCheck = accountLimiter.hit("acct:" + accountKey);
    if (accountCheck.limited) {
      return {
        ok: false,
        status: 429,
        body: {
          ok: false,
          error: "rate_limited",
          scope: "account",
          retry_after_seconds: accountCheck.retryAfterSeconds
        }
      };
    }

    const contact = await store.findVerifiedContactByEmail(email);

    if (intent === "login") {
      if (!contact) {
        return {
          ok: false,
          status: 404,
          body: {
            ok: false,
            error: "unknown_email",
            next: "register",
            message: "No member account uses this email. Continue with registration."
          }
        };
      }
      const user = await store.findUserById(contact.user_id);
      if (!user) {
        return { ok: false, status: 404, body: { ok: false, error: "unknown_email", next: "register" } };
      }
      if (user.status === "suspended") return suspendedResult();
      if (user.status === "closed") {
        return {
          ok: false,
          status: 403,
          body: { ok: false, error: "closed", message: "This account is closed." }
        };
      }
    }

    if (intent === "register") {
      if (contact) {
        const user = await store.findUserById(contact.user_id);
        if (user && user.status === "suspended") return suspendedResult();
        return {
          ok: false,
          status: 409,
          body: {
            ok: false,
            error: "existing_email",
            next: "login",
            message: "This email already belongs to a member account. Continue with login."
          }
        };
      }
    }

    const purpose = intent === "login" ? "login" : "register";
    const destinationHash = hashDestination(env.otpPepper, "email", email);

    const existing = await store.findLatestOpenChallenge(destinationHash, purpose);
    if (existing) {
      const createdMs = Date.parse(existing.created_at);
      const elapsed = nowFn() - createdMs;
      if (Number.isFinite(createdMs) && elapsed < RESEND_COOLDOWN_MS) {
        const wait = Math.ceil((RESEND_COOLDOWN_MS - elapsed) / 1000);
        return {
          ok: false,
          status: 429,
          body: {
            ok: false,
            error: "resend_cooldown",
            retry_after_seconds: wait,
            challenge_id: existing.id
          }
        };
      }
    }

    await store.cancelOpenChallenges(destinationHash, purpose);

    const code = digitsFn(6);
    const codeHash = createOtpHash(env.otpPepper, code);
    const expiresAt = new Date(nowFn() + OTP_TTL_MS).toISOString();
    const challenge = await store.createChallenge({
      user_id: contact ? contact.user_id : null,
      channel: "email",
      destination_hash: destinationHash,
      purpose,
      code_hash: codeHash,
      expires_at: expiresAt,
      max_attempts: MAX_ATTEMPTS
    });

    const delivered = await deliverOtp({
      email,
      code,
      purpose,
      challengeId: challenge.id
    });

    if (!delivered || !delivered.ok) {
      await store.updateChallenge(challenge.id, { cancelled_at: new Date(nowFn()).toISOString() });
      safeLog("request_code_delivery_failed", { purpose });
      return {
        ok: false,
        status: 502,
        body: {
          ok: false,
          error: "delivery_failed",
          retry: true,
          message: "We could not send the code. Please try again."
        }
      };
    }

    safeLog("request_code_ok", { purpose });
    return {
      ok: true,
      status: 200,
      body: {
        ok: true,
        challenge_id: challenge.id,
        purpose,
        expires_in_seconds: Math.floor(OTP_TTL_MS / 1000),
        resend_after_seconds: Math.floor(RESEND_COOLDOWN_MS / 1000)
      }
    };
  }

  async function verifyCode(input) {
    const email = normalizeEmail(input.email);
    const intent = String(input.intent || "").toLowerCase();
    const code = String(input.code || "").trim();
    const challengeId = String(input.challenge_id || "").trim();
    const ip = String(input.ip || "unknown");

    if (!isValidEmail(email)) {
      return { ok: false, status: 422, body: { ok: false, error: "validation", fields: ["email"] } };
    }
    if (intent !== "login" && intent !== "register") {
      return { ok: false, status: 422, body: { ok: false, error: "validation", fields: ["intent"] } };
    }
    if (!/^\d{6}$/.test(code)) {
      return { ok: false, status: 422, body: { ok: false, error: "validation", fields: ["code"] } };
    }
    if (!challengeId) {
      return { ok: false, status: 422, body: { ok: false, error: "validation", fields: ["challenge_id"] } };
    }

    const ipCheck = ipLimiter.hit("verify-ip:" + ip);
    if (ipCheck.limited) {
      return {
        ok: false,
        status: 429,
        body: { ok: false, error: "rate_limited", scope: "ip", retry_after_seconds: ipCheck.retryAfterSeconds }
      };
    }
    const verifyAccountKey = hashDestination(env.otpPepper, "email", email);
    const verifyAcct = accountLimiter.hit("verify-acct:" + verifyAccountKey);
    if (verifyAcct.limited) {
      return {
        ok: false,
        status: 429,
        body: {
          ok: false,
          error: "rate_limited",
          scope: "account",
          retry_after_seconds: verifyAcct.retryAfterSeconds
        }
      };
    }

    const challenge = await store.getChallenge(challengeId);
    if (!challenge) {
      return { ok: false, status: 404, body: { ok: false, error: "challenge_not_found" } };
    }

    const purpose = intent === "login" ? "login" : "register";
    const destinationHash = hashDestination(env.otpPepper, "email", email);
    if (
      challenge.purpose !== purpose ||
      challenge.destination_hash !== destinationHash ||
      challenge.channel !== "email"
    ) {
      return { ok: false, status: 400, body: { ok: false, error: "challenge_mismatch" } };
    }

    if (challenge.cancelled_at) {
      return { ok: false, status: 410, body: { ok: false, error: "challenge_cancelled", message: "Request a new code." } };
    }
    if (challenge.consumed_at) {
      return { ok: false, status: 410, body: { ok: false, error: "code_already_used", message: "Request a new code." } };
    }
    if (Date.parse(challenge.expires_at) <= nowFn()) {
      return { ok: false, status: 410, body: { ok: false, error: "code_expired", message: "Request a new code." } };
    }
    if (challenge.attempt_count >= (challenge.max_attempts || MAX_ATTEMPTS)) {
      await store.updateChallenge(challenge.id, { cancelled_at: new Date(nowFn()).toISOString() });
      return {
        ok: false,
        status: 429,
        body: { ok: false, error: "too_many_attempts", message: "Request a new code." }
      };
    }

    const match = verifyOtpHash(env.otpPepper, code, challenge.code_hash);
    if (!match) {
      const attempts = challenge.attempt_count + 1;
      const patch = { attempt_count: attempts };
      if (attempts >= (challenge.max_attempts || MAX_ATTEMPTS)) {
        patch.cancelled_at = new Date(nowFn()).toISOString();
      }
      await store.updateChallenge(challenge.id, patch);
      safeLog("verify_code_mismatch", { attempts });
      return {
        ok: false,
        status: 401,
        body: {
          ok: false,
          error: "invalid_code",
          attempts_remaining: Math.max(0, (challenge.max_attempts || MAX_ATTEMPTS) - attempts)
        }
      };
    }

    await store.updateChallenge(challenge.id, {
      consumed_at: new Date(nowFn()).toISOString(),
      attempt_count: challenge.attempt_count + 1
    });

    let user;
    let profile;

    if (purpose === "register") {
      const existing = await store.findVerifiedContactByEmail(email);
      if (existing) {
        return {
          ok: false,
          status: 409,
          body: {
            ok: false,
            error: "existing_email",
            next: "login",
            message: "This email already belongs to a member account. Continue with login."
          }
        };
      }
      try {
        const created = await store.createUserWithProfileAndContact({
          email,
          display_name: input.display_name ? String(input.display_name).trim().slice(0, 120) : null,
          registration_source: "web_register"
        });
        user = created.user;
        profile = created.profile;

        if (input.attribution) {
          await analytics.attachSignupAttribution(user.id, input.attribution);
        }

        const consents = input.consents && typeof input.consents === "object" ? input.consents : {};
        if (consents.age_18 && consents.terms && consents.privacy_notice && store.createConsentRecords) {
          const rows = [
            { purpose: "age_18_declaration", policy_version: "v1", source: "register" },
            { purpose: "terms_of_use", policy_version: "v1", source: "register" },
            { purpose: "privacy_notice", policy_version: "v1", source: "register" }
          ];
          if (consents.marketing) {
            rows.push({ purpose: "marketing", policy_version: "v1", source: "register" });
          }
          await store.createConsentRecords(user.id, rows);
        }

        try {
          const { createEmailSender } = require("./email-sender");
          const { createNotificationService } = require("./notification-service");
          const notifications = createNotificationService({
            store: store,
            sendEmail: createEmailSender(env),
            env: env
          });
          await notifications.sendWelcome(user.id, {
            email: email,
            display_name: (profile && profile.display_name) || input.display_name || null,
            locale: input.locale || null
          });
        } catch (_welcomeErr) {
          /* non-fatal — registration already succeeded */
        }
      } catch (err) {
        if (err && err.code === "duplicate_contact") {
          return {
            ok: false,
            status: 409,
            body: { ok: false, error: "existing_email", next: "login" }
          };
        }
        throw err;
      }
    } else {
      const contact = await store.findVerifiedContactByEmail(email);
      if (!contact) {
        return { ok: false, status: 404, body: { ok: false, error: "unknown_email", next: "register" } };
      }
      user = await store.findUserById(contact.user_id);
      if (!user) {
        return { ok: false, status: 404, body: { ok: false, error: "unknown_email", next: "register" } };
      }
      if (user.status === "suspended") return suspendedResult();
      if (user.status === "closed") {
        return { ok: false, status: 403, body: { ok: false, error: "closed" } };
      }
      profile = await store.findProfileByUserId(user.id);
    }

    const roleRows = store.listRoleGrants ? await store.listRoleGrants(user.id) : [];
    const elevated = requiresMfa(roleRows);
    const sessionKind = elevated ? "staff" : "member";
    const ttlMs = sessionTtlMs(sessionKind);
    const nowIso = new Date(nowFn()).toISOString();
    const expiresAt = new Date(nowFn() + ttlMs).toISOString();
    const rawToken = randomToken(32);
    const tokenHash = hashSessionToken(env.sessionSecret, rawToken);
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
      // Fresh OTP login counts as re-auth for the immediate window.
      reauth_at: nowIso,
      // Staff/experts must complete TOTP before elevated APIs.
      mfa_verified_at: elevated ? null : nowIso
    });

    if (store.updateUser) {
      user = (await store.updateUser(user.id, { last_login_at: nowIso })) || user;
    }

    // First-party milestones (no PII). GA labels are client-side only when consented.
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

    safeLog("verify_code_ok", { purpose, session_kind: sessionKind, mfa: elevated });
    return {
      ok: true,
      status: 200,
      sessionToken: rawToken,
      sessionExpiresAt: expiresAt,
      userId: user.id,
      body: {
        ok: true,
        purpose,
        session_kind: sessionKind,
        mfa_required: elevated && mfaEnrolled,
        mfa_enrollment_required: elevated && !mfaEnrolled,
        member: {
          display_id: user.display_id,
          display_name: (profile && profile.display_name) || null,
          locale: (profile && profile.locale) || null,
          status: user.status,
          member_type: "free_member"
        }
      }
    };
  }

  function sessionTtlMs(kind) {
    if (kind === "staff") {
      const hours = env.staffSessionHours || 8;
      return hours * 60 * 60 * 1000;
    }
    const days = env.sessionDays || 60;
    return days * 24 * 60 * 60 * 1000;
  }

  function reauthWindowMs() {
    return (env.reauthMinutes || 15) * 60 * 1000;
  }

  function hasRecentReauth(session) {
    if (!session || !session.reauth_at) return false;
    const at = Date.parse(session.reauth_at);
    return Number.isFinite(at) && nowFn() - at <= reauthWindowMs();
  }

  /**
   * Resolve a persistent session. Members stay signed in until expiry with sliding renewal.
   * OTP is required again on a new device (device_key mismatch), after expiry, or when revoked.
   */
  async function resolveSession(rawToken, opts) {
    const options = opts || {};
    if (!rawToken) {
      return { signed_in: false, reason: "missing" };
    }
    const tokenHash = hashSessionToken(env.sessionSecret, rawToken);
    let session = await store.findSessionByTokenHash(tokenHash);
    if (!session) {
      return { signed_in: false, reason: "invalid" };
    }
    if (session.revoked_at) {
      return { signed_in: false, reason: "revoked" };
    }
    if (Date.parse(session.expires_at) <= nowFn()) {
      return { signed_in: false, reason: "expired", message: "Please sign in again." };
    }

    if (options.checkDevice !== false && session.device_key) {
      const incoming = deviceKey(env.otpPepper, options.userAgent, options.clientDeviceId);
      if (incoming && session.device_key !== incoming) {
        return {
          signed_in: false,
          reason: "device_mismatch",
          message: "Please sign in again on this device."
        };
      }
    }

    const user = await store.findUserById(session.user_id);
    if (!user) {
      return { signed_in: false, reason: "invalid" };
    }
    if (user.status === "suspended") {
      return {
        signed_in: false,
        reason: "suspended",
        support: supportPayload(env)
      };
    }
    if (user.status === "closed") {
      return { signed_in: false, reason: "closed" };
    }

    let renewedExpiresAt = null;
    if (options.renew !== false && store.touchSession) {
      const kind = session.session_kind || "member";
      const ttlMs = sessionTtlMs(kind);
      const nextExpiry = new Date(nowFn() + ttlMs).toISOString();
      const touched = await store.touchSession(session.id, {
        last_used_at: new Date(nowFn()).toISOString(),
        expires_at: nextExpiry
      });
      if (touched) {
        session = touched;
        renewedExpiresAt = nextExpiry;
      }
    }

    const profile = await store.findProfileByUserId(user.id);
    return {
      signed_in: true,
      session,
      user,
      profile,
      renewedExpiresAt,
      recent_reauth: hasRecentReauth(session)
    };
  }

  /** Revoke immediately — even if the token was already past expires_at. */
  async function logout(rawToken) {
    if (!rawToken) {
      return { ok: true, status: 200, body: { ok: true, signed_in: false } };
    }
    const tokenHash = hashSessionToken(env.sessionSecret, rawToken);
    const session = await store.findSessionByTokenHash(tokenHash);
    if (session) {
      await store.revokeSession(session.id);
    }
    return { ok: true, status: 200, body: { ok: true, signed_in: false } };
  }

  /** Revoke every session for the member identified by this token, even if expired. */
  async function logoutAll(rawToken) {
    if (!rawToken) {
      return {
        ok: false,
        status: 401,
        body: { ok: false, error: "unauthorized", message: "Please sign in again." }
      };
    }
    const tokenHash = hashSessionToken(env.sessionSecret, rawToken);
    const session = await store.findSessionByTokenHash(tokenHash);
    if (!session) {
      return {
        ok: false,
        status: 401,
        body: { ok: false, error: "unauthorized", message: "Please sign in again." }
      };
    }
    const count = await store.revokeAllSessionsForUser(session.user_id);
    return {
      ok: true,
      status: 200,
      body: { ok: true, signed_in: false, revoked_sessions: count }
    };
  }

  async function issuePurposeOtp(userId, email, purpose) {
    const destinationHash = hashDestination(env.otpPepper, "email", email);
    const existing = await store.findLatestOpenChallenge(destinationHash, purpose);
    if (existing) {
      const createdMs = Date.parse(existing.created_at);
      const elapsed = nowFn() - createdMs;
      if (Number.isFinite(createdMs) && elapsed < RESEND_COOLDOWN_MS) {
        return {
          ok: false,
          status: 429,
          body: {
            ok: false,
            error: "resend_cooldown",
            retry_after_seconds: Math.ceil((RESEND_COOLDOWN_MS - elapsed) / 1000),
            challenge_id: existing.id
          }
        };
      }
      await store.cancelOpenChallenges(destinationHash, purpose);
    }
    const code = digitsFn(6);
    const challenge = await store.createChallenge({
      user_id: userId,
      channel: "email",
      destination_hash: destinationHash,
      purpose: purpose,
      code_hash: createOtpHash(env.otpPepper, code),
      expires_at: new Date(nowFn() + OTP_TTL_MS).toISOString(),
      max_attempts: MAX_ATTEMPTS
    });
    const delivered = await deliverOtp({
      email: email,
      code: code,
      purpose: purpose,
      challengeId: challenge.id
    });
    if (!delivered || !delivered.ok) {
      await store.updateChallenge(challenge.id, { cancelled_at: new Date(nowFn()).toISOString() });
      return {
        ok: false,
        status: 502,
        body: { ok: false, error: "delivery_failed", retry: true, challenge_id: challenge.id }
      };
    }
    return {
      ok: true,
      status: 200,
      body: {
        ok: true,
        challenge_id: challenge.id,
        expires_in_seconds: Math.floor(OTP_TTL_MS / 1000)
      },
      _testCode: env.deliveryMode === "stub_ok" ? code : undefined
    };
  }

  async function consumePurposeOtp(userId, email, purpose, challengeId, code) {
    const challenge = await store.getChallenge(String(challengeId || ""));
    if (!challenge || challenge.user_id !== userId || challenge.purpose !== purpose) {
      return { ok: false, status: 404, body: { ok: false, error: "challenge_not_found" } };
    }
    if (challenge.consumed_at || challenge.cancelled_at) {
      return { ok: false, status: 410, body: { ok: false, error: "challenge_used" } };
    }
    if (Date.parse(challenge.expires_at) <= nowFn()) {
      return { ok: false, status: 410, body: { ok: false, error: "challenge_expired" } };
    }
    if ((challenge.attempt_count || 0) >= (challenge.max_attempts || MAX_ATTEMPTS)) {
      return { ok: false, status: 429, body: { ok: false, error: "too_many_attempts" } };
    }
    if (!verifyOtpHash(env.otpPepper, String(code || "").trim(), challenge.code_hash)) {
      await store.updateChallenge(challenge.id, {
        attempt_count: (challenge.attempt_count || 0) + 1
      });
      return { ok: false, status: 401, body: { ok: false, error: "invalid_code" } };
    }
    await store.updateChallenge(challenge.id, {
      consumed_at: new Date(nowFn()).toISOString(),
      attempt_count: (challenge.attempt_count || 0) + 1
    });
    return { ok: true };
  }

  async function requestReauth(rawToken, opts) {
    const resolved = await resolveSession(rawToken, opts);
    if (!resolved.signed_in) {
      return {
        ok: false,
        status: 401,
        body: { ok: false, error: "unauthorized", message: "Please sign in again." }
      };
    }
    const email = store.getPrimaryEmail ? await store.getPrimaryEmail(resolved.user.id) : null;
    if (!email) {
      return { ok: false, status: 422, body: { ok: false, error: "no_email" } };
    }
    return issuePurposeOtp(resolved.user.id, email, "reauth");
  }

  async function verifyReauth(rawToken, input, opts) {
    const resolved = await resolveSession(rawToken, opts);
    if (!resolved.signed_in) {
      return {
        ok: false,
        status: 401,
        body: { ok: false, error: "unauthorized", message: "Please sign in again." }
      };
    }
    const email = store.getPrimaryEmail ? await store.getPrimaryEmail(resolved.user.id) : null;
    const consumed = await consumePurposeOtp(
      resolved.user.id,
      email,
      "reauth",
      input.challenge_id,
      input.code
    );
    if (!consumed.ok) return consumed;
    const reauthAt = new Date(nowFn()).toISOString();
    await store.touchSession(resolved.session.id, { reauth_at: reauthAt });
    await writeAudit(store, {
      actor_user_id: resolved.user.id,
      subject_user_id: resolved.user.id,
      action: "reauth_ok",
      resource_type: "session",
      resource_id: resolved.session.id
    });
    return {
      ok: true,
      status: 200,
      body: { ok: true, reauth_at: reauthAt, recent_reauth: true }
    };
  }

  async function startEmailChange(rawToken, input, opts) {
    const resolved = await resolveSession(rawToken, opts);
    if (!resolved.signed_in) {
      return {
        ok: false,
        status: 401,
        body: { ok: false, error: "unauthorized", message: "Please sign in again." }
      };
    }
    if (!hasRecentReauth(resolved.session)) {
      return {
        ok: false,
        status: 403,
        body: {
          ok: false,
          error: "reauth_required",
          message: "Verify with a one-time code again before changing email."
        }
      };
    }
    const newEmail = normalizeEmail(input.new_email);
    if (!isValidEmail(newEmail)) {
      return { ok: false, status: 422, body: { ok: false, error: "validation", fields: ["new_email"] } };
    }
    const oldEmail = store.getPrimaryEmail ? await store.getPrimaryEmail(resolved.user.id) : null;
    if (!oldEmail) {
      return { ok: false, status: 422, body: { ok: false, error: "no_email" } };
    }
    if (oldEmail === newEmail) {
      return { ok: false, status: 422, body: { ok: false, error: "same_email" } };
    }
    const taken = await store.findVerifiedContactByEmail(newEmail);
    if (taken) {
      return { ok: false, status: 409, body: { ok: false, error: "email_in_use" } };
    }
    const request = await store.createEmailChangeRequest({
      user_id: resolved.user.id,
      old_email_hash: hashDestination(env.otpPepper, "email", oldEmail),
      new_email_normalized: newEmail,
      new_email_display: newEmail,
      expires_at: new Date(nowFn() + EMAIL_CHANGE_TTL_MS).toISOString()
    });
    const otp = await issuePurposeOtp(resolved.user.id, oldEmail, "email_change_old");
    if (!otp.ok) return otp;
    await writeAudit(store, {
      actor_user_id: resolved.user.id,
      subject_user_id: resolved.user.id,
      action: "email_change_started",
      resource_type: "email_change_request",
      resource_id: request.id
    });
    return {
      ok: true,
      status: 200,
      body: {
        ok: true,
        email_change_id: request.id,
        challenge_id: otp.body.challenge_id,
        next: "verify_old"
      },
      _testCode: otp._testCode
    };
  }

  async function verifyEmailChangeOld(rawToken, input, opts) {
    const resolved = await resolveSession(rawToken, opts);
    if (!resolved.signed_in) {
      return { ok: false, status: 401, body: { ok: false, error: "unauthorized" } };
    }
    const request = await store.getEmailChangeRequest(String(input.email_change_id || ""));
    if (!request || request.user_id !== resolved.user.id || request.cancelled_at || request.completed_at) {
      return { ok: false, status: 404, body: { ok: false, error: "request_not_found" } };
    }
    if (Date.parse(request.expires_at) <= nowFn()) {
      return { ok: false, status: 410, body: { ok: false, error: "request_expired" } };
    }
    const oldEmail = store.getPrimaryEmail ? await store.getPrimaryEmail(resolved.user.id) : null;
    const consumed = await consumePurposeOtp(
      resolved.user.id,
      oldEmail,
      "email_change_old",
      input.challenge_id,
      input.code
    );
    if (!consumed.ok) return consumed;
    await store.updateEmailChangeRequest(request.id, {
      old_verified_at: new Date(nowFn()).toISOString()
    });
    const otp = await issuePurposeOtp(resolved.user.id, request.new_email_normalized, "email_change_new");
    if (!otp.ok) return otp;
    return {
      ok: true,
      status: 200,
      body: {
        ok: true,
        email_change_id: request.id,
        challenge_id: otp.body.challenge_id,
        next: "verify_new"
      },
      _testCode: otp._testCode
    };
  }

  async function verifyEmailChangeNew(rawToken, input, opts) {
    const resolved = await resolveSession(rawToken, opts);
    if (!resolved.signed_in) {
      return { ok: false, status: 401, body: { ok: false, error: "unauthorized" } };
    }
    const request = await store.getEmailChangeRequest(String(input.email_change_id || ""));
    if (!request || request.user_id !== resolved.user.id || request.cancelled_at || request.completed_at) {
      return { ok: false, status: 404, body: { ok: false, error: "request_not_found" } };
    }
    if (!request.old_verified_at) {
      return { ok: false, status: 409, body: { ok: false, error: "old_not_verified" } };
    }
    if (Date.parse(request.expires_at) <= nowFn()) {
      return { ok: false, status: 410, body: { ok: false, error: "request_expired" } };
    }
    const consumed = await consumePurposeOtp(
      resolved.user.id,
      request.new_email_normalized,
      "email_change_new",
      input.challenge_id,
      input.code
    );
    if (!consumed.ok) return consumed;
    try {
      await store.replacePrimaryEmail(resolved.user.id, request.new_email_normalized);
    } catch (err) {
      if (err && err.code === "duplicate_contact") {
        return { ok: false, status: 409, body: { ok: false, error: "email_in_use" } };
      }
      throw err;
    }
    await store.updateEmailChangeRequest(request.id, {
      new_verified_at: new Date(nowFn()).toISOString(),
      completed_at: new Date(nowFn()).toISOString()
    });
    await writeAudit(store, {
      actor_user_id: resolved.user.id,
      subject_user_id: resolved.user.id,
      action: "email_change_completed",
      resource_type: "email_change_request",
      resource_id: request.id
    });
    return {
      ok: true,
      status: 200,
      body: { ok: true, completed: true, next: "done" }
    };
  }

  async function me(rawToken) {
    const resolved = await resolveSession(rawToken);
    if (!resolved.signed_in) {
      if (resolved.reason === "suspended") {
        return {
          ok: false,
          status: 403,
          body: { ok: false, signed_in: false, error: "suspended", support: resolved.support }
        };
      }
      if (resolved.reason === "expired") {
        return {
          ok: false,
          status: 401,
          body: {
            ok: false,
            signed_in: false,
            error: "session_expired",
            message: "Please sign in again."
          }
        };
      }
      return {
        ok: false,
        status: 401,
        body: {
          ok: false,
          signed_in: false,
          error: "unauthorized",
          message: "Please sign in again."
        }
      };
    }

    return {
      ok: true,
      status: 200,
      body: {
        ok: true,
        signed_in: true,
        member: {
          display_id: resolved.user.display_id,
          display_name: (resolved.profile && resolved.profile.display_name) || null,
          locale: (resolved.profile && resolved.profile.locale) || null,
          status: resolved.user.status
        }
      }
    };
  }

  async function startMfaEnrollment(rawToken, opts) {
    const resolved = await resolveSession(rawToken, opts);
    if (!resolved.signed_in) {
      return mfaSessionFailure(resolved);
    }
    const roleRows = store.listRoleGrants ? await store.listRoleGrants(resolved.user.id) : [];
    if (!requiresMfa(roleRows)) {
      return {
        ok: false,
        status: 403,
        body: { ok: false, error: "mfa_not_applicable", message: "MFA is required only for staff and experts." }
      };
    }
    const secret = generateSecret(20);
    const email = store.getPrimaryEmail ? await store.getPrimaryEmail(resolved.user.id) : "member";
    // Pending secret kept only until confirm; not persisted until verified.
    return {
      ok: true,
      status: 200,
      pendingSecret: secret,
      body: {
        ok: true,
        secret: secret,
        otpauth_url: otpauthUrl(secret, email || resolved.user.display_id, "CureSoulLife"),
        message: "Scan with an authenticator app, then confirm with a 6-digit code."
      }
    };
  }

  async function confirmMfaEnrollment(rawToken, input, opts) {
    const resolved = await resolveSession(rawToken, opts);
    if (!resolved.signed_in) {
      return mfaSessionFailure(resolved);
    }
    const roleRows = store.listRoleGrants ? await store.listRoleGrants(resolved.user.id) : [];
    if (!requiresMfa(roleRows)) {
      return { ok: false, status: 403, body: { ok: false, error: "mfa_not_applicable" } };
    }
    const secret = String(input.secret || "");
    if (!secret || !verifyTotp(secret, input.code, { now: nowFn() })) {
      return { ok: false, status: 401, body: { ok: false, error: "invalid_totp" } };
    }
    await store.upsertMfaSecret(resolved.user.id, encryptSecret(env.sessionSecret, secret));
    await store.touchSession(resolved.session.id, {
      mfa_verified_at: new Date(nowFn()).toISOString()
    });
    await writeAudit(store, {
      actor_user_id: resolved.user.id,
      subject_user_id: resolved.user.id,
      action: "mfa_enrolled",
      resource_type: "mfa_totp"
    });
    return { ok: true, status: 200, body: { ok: true, mfa_enrolled: true, mfa_verified: true } };
  }

  async function verifyMfaTotp(rawToken, input, opts) {
    const resolved = await resolveSession(rawToken, opts);
    if (!resolved.signed_in) {
      return mfaSessionFailure(resolved);
    }
    const row = store.getMfaSecret ? await store.getMfaSecret(resolved.user.id) : null;
    if (!row) {
      return {
        ok: false,
        status: 409,
        body: { ok: false, error: "mfa_enrollment_required" }
      };
    }
    let secret;
    try {
      secret = decryptSecret(env.sessionSecret, row.secret_encrypted);
    } catch (_err) {
      return { ok: false, status: 500, body: { ok: false, error: "mfa_misconfigured" } };
    }
    if (!verifyTotp(secret, input.code, { now: nowFn() })) {
      return { ok: false, status: 401, body: { ok: false, error: "invalid_totp" } };
    }
    const at = new Date(nowFn()).toISOString();
    await store.touchSession(resolved.session.id, { mfa_verified_at: at });
    if (store.touchMfaVerified) await store.touchMfaVerified(resolved.user.id);
    await writeAudit(store, {
      actor_user_id: resolved.user.id,
      subject_user_id: resolved.user.id,
      action: "mfa_verified",
      resource_type: "session",
      resource_id: resolved.session.id
    });
    return { ok: true, status: 200, body: { ok: true, mfa_verified: true, mfa_verified_at: at } };
  }

  /**
   * APP_ENV=test only. Verifies seeded password hash and issues a session.
   * Production / non-test always 404 — not a public password login product.
   */
  async function testPasswordLogin(input) {
    if (!isTestAppEnv(env)) {
      return { ok: false, status: 404, body: { ok: false, error: "not_found" } };
    }
    const email = normalizeEmail(input.email);
    const password = String(input.password || "");
    if (!isValidEmail(email) || password.length < 8) {
      return { ok: false, status: 422, body: { ok: false, error: "validation" } };
    }
    const ip = String(input.ip || "unknown");
    const ipCheck = ipLimiter.hit("test-login-ip:" + ip);
    if (ipCheck.limited) {
      return {
        ok: false,
        status: 429,
        body: { ok: false, error: "rate_limited", retry_after_seconds: ipCheck.retryAfterSeconds }
      };
    }

    const contact = await store.findVerifiedContactByEmail(email);
    if (!contact) {
      return { ok: false, status: 401, body: { ok: false, error: "invalid_credentials" } };
    }
    const user = await store.findUserById(contact.user_id);
    if (!user || user.status !== "active") {
      return { ok: false, status: 401, body: { ok: false, error: "invalid_credentials" } };
    }
    const row = store.getTestPassword ? await store.getTestPassword(user.id) : null;
    if (!row || !(await verifyPassword(password, row.password_hash))) {
      return { ok: false, status: 401, body: { ok: false, error: "invalid_credentials" } };
    }

    const profile = await store.findProfileByUserId(user.id);
    const roleRows = store.listRoleGrants ? await store.listRoleGrants(user.id) : [];
    const elevated = requiresMfa(roleRows);
    const sessionKind = elevated ? "staff" : "member";
    const ttlMs = sessionTtlMs(sessionKind);
    const nowIso = new Date(nowFn()).toISOString();
    const expiresAt = new Date(nowFn() + ttlMs).toISOString();
    const rawToken = randomToken(32);
    const tokenHash = hashSessionToken(env.sessionSecret, rawToken);
    const ua = input.userAgent || null;
    const dKey = deviceKey(env.otpPepper, ua, input.clientDeviceId);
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
      await store.updateUser(user.id, { last_login_at: nowIso });
    }
    safeLog("test_password_login_ok", { session_kind: sessionKind });
    return {
      ok: true,
      status: 200,
      sessionToken: rawToken,
      sessionExpiresAt: expiresAt,
      userId: user.id,
      body: {
        ok: true,
        purpose: "login",
        session_kind: sessionKind,
        mfa_required: elevated,
        member: {
          display_id: user.display_id,
          display_name: (profile && profile.display_name) || null,
          status: user.status
        }
      }
    };
  }

  return {
    requestCode,
    verifyCode,
    logout,
    logoutAll,
    me,
    resolveSession,
    requestReauth,
    verifyReauth,
    startEmailChange,
    verifyEmailChangeOld,
    verifyEmailChangeNew,
    startMfaEnrollment,
    confirmMfaEnrollment,
    verifyMfaTotp,
    mfaSessionFailure,
    testPasswordLogin,
    hasRecentReauth,
    sessionTtlMs,
    OTP_TTL_MS,
    RESEND_COOLDOWN_MS,
    MAX_ATTEMPTS
  };
}

module.exports = {
  createAuthService,
  mfaSessionFailure,
  OTP_TTL_MS,
  RESEND_COOLDOWN_MS,
  MAX_ATTEMPTS
};
