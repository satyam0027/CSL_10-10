"use strict";

const {
  hashDestination,
  createOtpHash,
  verifyOtpHash,
  randomDigits
} = require("./crypto-hash");
const { createConsentService } = require("./consent-service");
const { safeLog } = require("./safe-log");

const OTP_TTL_MS = 5 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;
const MAX_ATTEMPTS = 5;
const NOTICE_VERSION = "v1";

const PRIVACY_KINDS = ["export", "erase", "rectify", "restrict", "other"];

function createPrivacyService({ store, env, nowFn, digitsFn }) {
  const now = nowFn || Date.now;
  const digits = digitsFn || randomDigits;
  const consents = createConsentService({ store: store });

  function deletionEffects() {
    return {
      purchases:
        "Paid purchases and invoices are retained as required for tax, accounting and legal duties. Instant erasure of invoices is never promised.",
      appointments:
        "Any appointments on record are cancelled or marked closed where the booking system allows. Scheduling history may be retained where legally required.",
      membership:
        "Membership access ends when deletion completes. Free membership does not create a paid obligation.",
      recurring:
        "Future recurring charges, if any subscription exists, are marked to stop. Processor settlement timing may still apply.",
      messages:
        "Optional marketing and analytics preferences are withdrawn. OTP, booking, receipt and other service messages are separate from marketing and may still be required while the request is processed.",
      retention:
        "Invoices, tax, legal and medical records are erased or restricted only according to retention duties — never promised as instant erasure. Backups expire on their normal cycle."
    };
  }

  /** Part 8: counts only. Notes, intake answers and check-in shares are never listed here. */
  async function appointmentDataSummary(userId) {
    if (!store.countAppointmentDataForMember) return null;
    try {
      return await store.countAppointmentDataForMember(userId);
    } catch (_err) {
      return null;
    }
  }

  async function viewMyData(user, profile) {
    const preferences = await consents.getPreferences(user.id);
    const { events } = await consents.latestConsentState(user.id);
    const appointments = await appointmentDataSummary(user.id);
    return {
      display_id: user.display_id,
      display_name: (profile && profile.display_name) || null,
      status: user.status,
      created_at: user.created_at || null,
      last_login_at: user.last_login_at || null,
      registration_source: user.registration_source || null,
      locale: (profile && profile.locale) || null,
      country_code: (profile && profile.country_code) || null,
      timezone: (profile && profile.timezone) || null,
      city: (profile && profile.city) || null,
      age_group: (profile && profile.age_group) || null,
      gender: (profile && profile.gender) || null,
      preferences: preferences,
      consent_event_count: events.length,
      appointments: appointments,
      note: "This summary is your account view. It is not a full legal archive export."
    };
  }

  async function listDevices(userId, currentSessionId) {
    const sessions = store.listSessionsForUser
      ? await store.listSessionsForUser(userId)
      : [];
    return sessions.map(function (s) {
      return {
        id: s.id,
        created_at: s.created_at,
        expires_at: s.expires_at,
        revoked_at: s.revoked_at || null,
        user_agent: s.user_agent || null,
        device_label: s.device_label || null,
        last_used_at: s.last_used_at || s.created_at || null,
        session_kind: s.session_kind || "member",
        current: !!(currentSessionId && s.id === currentSessionId),
        active: !s.revoked_at && Date.parse(s.expires_at) > now()
      };
    });
  }

  async function createPrivacyRequest(userId, kind) {
    if (PRIVACY_KINDS.indexOf(kind) === -1) {
      return { ok: false, status: 422, body: { ok: false, error: "validation", fields: ["request_kind"] } };
    }
    const row = await store.createPrivacyRequest(userId, kind);
    return {
      ok: true,
      status: 200,
      body: {
        ok: true,
        request: {
          id: row.id,
          request_kind: row.request_kind,
          status: row.status,
          created_at: row.created_at
        },
        message:
          kind === "export"
            ? "Copy request received. Delivery of a full copy is handled according to retention and identity checks."
            : kind === "rectify"
              ? "Correction request received. We will review the fields you ask to correct."
              : "Privacy request received."
      }
    };
  }

  async function startDeletion(userId) {
    let open = await store.getOpenDeletionRequest(userId);
    if (!open) {
      open = await store.createDeletionRequest(userId);
    }
    const acknowledged = await store.updateDeletionRequest(open.id, {
      status: "awaiting_identity",
      effects_acknowledged_at: new Date(now()).toISOString()
    });
    return {
      ok: true,
      status: 200,
      body: {
        ok: true,
        deletion: acknowledged,
        effects: deletionEffects(),
        next: "verify_identity"
      }
    };
  }

  async function requestDeletionCode(userId) {
    const email = store.getPrimaryEmail ? await store.getPrimaryEmail(userId) : null;
    if (!email) {
      return { ok: false, status: 422, body: { ok: false, error: "no_email" } };
    }
    let open = await store.getOpenDeletionRequest(userId);
    if (!open) {
      return { ok: false, status: 409, body: { ok: false, error: "deletion_not_started" } };
    }

    const purpose = "delete_account";
    const destinationHash = hashDestination(env.otpPepper, "email", email);
    const existing = await store.findLatestOpenChallenge(destinationHash, purpose);
    if (existing) {
      const createdMs = Date.parse(existing.created_at);
      const elapsed = now() - createdMs;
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

    const code = digits(6);
    const challenge = await store.createChallenge({
      user_id: userId,
      channel: "email",
      destination_hash: destinationHash,
      purpose: purpose,
      code_hash: createOtpHash(env.otpPepper, code),
      expires_at: new Date(now() + OTP_TTL_MS).toISOString(),
      max_attempts: MAX_ATTEMPTS
    });

    // Delivery uses the same OTP channel; do not log the code.
    safeLog("delete_account_otp_created", { challenge_id: challenge.id });
    const stub = env.deliveryMode === "stub_ok" || process.env.NODE_ENV === "test";
    return {
      ok: true,
      status: 200,
      body: {
        ok: true,
        challenge_id: challenge.id,
        expires_in_seconds: Math.floor(OTP_TTL_MS / 1000),
        delivery: stub ? "stub" : "queued"
      },
      _testCode: stub ? code : undefined
    };
  }

  async function verifyDeletionCode(userId, input) {
    const email = store.getPrimaryEmail ? await store.getPrimaryEmail(userId) : null;
    if (!email) {
      return { ok: false, status: 422, body: { ok: false, error: "no_email" } };
    }
    const challengeId = String(input.challenge_id || "");
    const code = String(input.code || "").trim();
    if (!challengeId || !/^\d{6}$/.test(code)) {
      return { ok: false, status: 422, body: { ok: false, error: "validation", fields: ["code"] } };
    }
    const challenge = await store.getChallenge(challengeId);
    if (!challenge || challenge.user_id !== userId || challenge.purpose !== "delete_account") {
      return { ok: false, status: 404, body: { ok: false, error: "challenge_not_found" } };
    }
    if (challenge.consumed_at || challenge.cancelled_at) {
      return { ok: false, status: 410, body: { ok: false, error: "challenge_used" } };
    }
    if (Date.parse(challenge.expires_at) <= now()) {
      return { ok: false, status: 410, body: { ok: false, error: "challenge_expired" } };
    }
    if ((challenge.attempt_count || 0) >= (challenge.max_attempts || MAX_ATTEMPTS)) {
      return { ok: false, status: 429, body: { ok: false, error: "too_many_attempts" } };
    }
    if (!verifyOtpHash(env.otpPepper, code, challenge.code_hash)) {
      await store.updateChallenge(challenge.id, {
        attempt_count: (challenge.attempt_count || 0) + 1
      });
      return {
        ok: false,
        status: 401,
        body: {
          ok: false,
          error: "invalid_code",
          attempts_remaining: Math.max(
            0,
            (challenge.max_attempts || MAX_ATTEMPTS) - ((challenge.attempt_count || 0) + 1)
          )
        }
      };
    }
    await store.updateChallenge(challenge.id, {
      consumed_at: new Date(now()).toISOString(),
      attempt_count: (challenge.attempt_count || 0) + 1
    });

    let open = await store.getOpenDeletionRequest(userId);
    if (!open) {
      return { ok: false, status: 409, body: { ok: false, error: "deletion_not_started" } };
    }
    open = await store.updateDeletionRequest(open.id, {
      status: "identity_verified",
      identity_verified_at: new Date(now()).toISOString()
    });
    return {
      ok: true,
      status: 200,
      body: { ok: true, deletion: open, next: "confirm" }
    };
  }

  async function confirmDeletion(userId) {
    let open = await store.getOpenDeletionRequest(userId);
    if (!open || open.status !== "identity_verified") {
      return {
        ok: false,
        status: 409,
        body: {
          ok: false,
          error: "identity_required",
          message: "Verify your identity again before confirming deletion."
        }
      };
    }

    const ts = new Date(now()).toISOString();
    open = await store.updateDeletionRequest(open.id, {
      status: "processing",
      confirmed_at: ts
    });

    await consents.withdrawAllOptional(userId, "account_deletion");
    const revoked = await store.revokeAllSessionsForUser(userId);
    await store.updateUser(userId, { status: "closed", closed_at: ts });

    // After the account is closed, so the cancellations create no notification.
    let cancelledAppointments = 0;
    if (store.closeAppointmentsForAccount) {
      try {
        cancelledAppointments = Number(await store.closeAppointmentsForAccount(userId)) || 0;
      } catch (_err) {
        safeLog("account_deletion_appointments_failed", {});
      }
    }

    open = await store.updateDeletionRequest(open.id, {
      status: "completed",
      sessions_revoked_at: ts,
      optional_messages_stopped_at: ts,
      recurring_charges_stop_marked_at: ts,
      completed_at: ts
    });

    await store.createPrivacyRequest(userId, "erase");

    safeLog("account_deletion_completed", {
      revoked_sessions: revoked,
      cancelled_appointments: cancelledAppointments
    });

    return {
      ok: true,
      status: 200,
      body: {
        ok: true,
        deletion: open,
        effects: deletionEffects(),
        status_message:
          "Deletion confirmed. Sessions revoked. Optional messages stopped. Future recurring charges marked to stop. Account status is closed. Erasure or restriction continues according to retention duties — invoices, tax, legal and medical records are not promised as instantly erased. Backups expire on their cycle."
      }
    };
  }

  return {
    viewMyData,
    listDevices,
    createPrivacyRequest,
    listPrivacyRequests: function (userId) {
      return store.listPrivacyRequests(userId);
    },
    startDeletion,
    requestDeletionCode,
    verifyDeletionCode,
    confirmDeletion,
    deletionEffects,
    consents,
    PRIVACY_KINDS,
    NOTICE_VERSION
  };
}

module.exports = { createPrivacyService };
