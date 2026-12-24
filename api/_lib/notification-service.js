"use strict";

/**
 * In-app notifications + reminder preferences + welcome email.
 * Marketing only with marketing consent. No WhatsApp delivery yet.
 * Lock-screen / email copy must not include Member ID, email, health, or tokens.
 */

const SENSITIVE_PATTERN =
  /\b(member\s*id|csl-\d|otp|password|token|session|diagnos|disorder|disease|blood|prescription|@)\b/i;

const REMINDER_CHANNELS = ["email", "push", "none"]; // whatsapp reserved — not offered yet
const REMINDER_LANGS = ["en", "hi"];

function sanitizePublicCopy(text, fallback) {
  let out = String(text || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
  if (!out || SENSITIVE_PATTERN.test(out)) {
    return fallback;
  }
  // Strip bare emails / long digit runs that could be IDs
  out = out.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "");
  out = out.replace(/\b\d{6,}\b/g, "");
  out = out.replace(/\s+/g, " ").trim();
  if (!out || SENSITIVE_PATTERN.test(out)) return fallback;
  return out;
}

function isValidReminderTime(value) {
  if (value == null || value === "") return true;
  return /^([01]\d|2[0-3]):([0-5]\d)(:([0-5]\d))?$/.test(String(value));
}

function normalizeReminderTime(value) {
  if (value == null || value === "") return null;
  const s = String(value).trim();
  if (!isValidReminderTime(s)) return null;
  return s.length === 5 ? s + ":00" : s;
}

async function safe(fn, fallback) {
  try {
    return await fn();
  } catch (_err) {
    return fallback;
  }
}

function createNotificationService(deps) {
  const store = deps.store;
  const sendEmail = deps.sendEmail;
  const env = deps.env || {};

  async function hasMarketingConsent(userId) {
    const events = store.listConsentEvents
      ? await safe(function () {
          return store.listConsentEvents(userId);
        }, [])
      : [];
    let latest = null;
    (events || []).forEach(function (ev) {
      if (ev.consent_type !== "marketing") return;
      if (!latest || String(ev.occurred_at) > String(latest.occurred_at)) latest = ev;
    });
    if (latest) return latest.action === "accepted";

    // Fallback: optional marketing-ish prefs (still not WhatsApp delivery)
    const prefs = store.getNotificationPreferences
      ? await safe(function () {
          return store.getNotificationPreferences(userId);
        }, null)
      : null;
    if (!prefs) return false;
    return !!(prefs.wellness_emails || prefs.course_program_offers);
  }

  /** A closed account receives nothing (in-app, email or later WhatsApp). */
  async function accountMayReceive(userId) {
    if (!userId) return false;
    if (!store.findUserById) return true;
    const user = await safe(function () {
      return store.findUserById(userId);
    }, null);
    return !(user && user.status === "closed");
  }

  async function createInApp(userId, input) {
    if (!(await accountMayReceive(userId))) {
      return { ok: false, error: "account_closed", skipped: true };
    }
    const title = sanitizePublicCopy(
      input.title,
      "CureSoulLife update"
    );
    const body = sanitizePublicCopy(
      input.body,
      "Open the app for details."
    );
    if (!store.createNotification) {
      return { ok: false, error: "unavailable" };
    }
    const row = await store.createNotification({
      user_id: userId,
      channel: "in_app",
      title: title,
      body: body,
      status: "unread",
      related_kind: input.related_kind || null,
      related_id: input.related_id || null,
      metadata: Object.assign({}, input.metadata || {}, {
        safe_copy: true,
        purpose: input.purpose || "in_app"
      })
    });
    if (!row) {
      return { ok: false, error: "account_closed", skipped: true };
    }
    return { ok: true, notification: row };
  }

  async function listNotifications(userId, opts) {
    const limit = Math.min(50, Math.max(1, Number((opts && opts.limit) || 30) || 30));
    const rows = store.listNotificationsForUser
      ? await store.listNotificationsForUser(userId, { limit: limit })
      : [];
    const unread = store.countUnreadNotifications
      ? await store.countUnreadNotifications(userId)
      : (rows || []).filter(function (r) {
          return r.status === "unread";
        }).length;
    return {
      ok: true,
      unread_count: unread,
      notifications: (rows || []).map(function (row) {
        return {
          id: row.id,
          title: sanitizePublicCopy(row.title, "CureSoulLife update"),
          body: sanitizePublicCopy(row.body, "Open the app for details."),
          status: row.status,
          created_at: row.created_at,
          read_at: row.read_at || null,
          related_kind: row.related_kind || null
        };
      })
    };
  }

  async function markRead(userId, notificationId) {
    if (!notificationId) {
      return { ok: false, status: 422, body: { ok: false, error: "validation", fields: ["id"] } };
    }
    const row = await store.markNotificationRead(userId, notificationId);
    if (!row) {
      return { ok: false, status: 404, body: { ok: false, error: "not_found" } };
    }
    const unread = store.countUnreadNotifications
      ? await store.countUnreadNotifications(userId)
      : 0;
    return {
      ok: true,
      status: 200,
      body: { ok: true, notification: row, unread_count: unread }
    };
  }

  async function markAllRead(userId) {
    const count = store.markAllNotificationsRead
      ? await store.markAllNotificationsRead(userId)
      : 0;
    return {
      ok: true,
      status: 200,
      body: { ok: true, marked: count, unread_count: 0 }
    };
  }

  function serializeReminders(row) {
    const channel = row && row.channel ? String(row.channel) : "none";
    return {
      channel: REMINDER_CHANNELS.indexOf(channel) !== -1 ? channel : "none",
      reminder_time: row && row.reminder_time ? String(row.reminder_time).slice(0, 8) : null,
      language: row && row.language && REMINDER_LANGS.indexOf(row.language) !== -1 ? row.language : "en",
      reminder_consent: !!(row && row.reminder_consent),
      whatsapp_available: false,
      note: "WhatsApp reminders are not available yet. Email and optional lock-screen copy never include Member ID, health details or codes."
    };
  }

  async function getReminderPreferences(userId) {
    const row = store.getNotificationPreferences
      ? await safe(function () {
          return store.getNotificationPreferences(userId);
        }, null)
      : null;
    return { ok: true, reminders: serializeReminders(row) };
  }

  async function setReminderPreferences(userId, input) {
    const channelRaw = String((input && input.channel) || "none").toLowerCase();
    if (channelRaw === "whatsapp") {
      return {
        ok: false,
        status: 422,
        body: {
          ok: false,
          error: "whatsapp_unavailable",
          message: "WhatsApp is not available yet. Choose email, push or none."
        }
      };
    }
    if (REMINDER_CHANNELS.indexOf(channelRaw) === -1) {
      return {
        ok: false,
        status: 422,
        body: { ok: false, error: "validation", fields: ["channel"] }
      };
    }
    const language = String((input && input.language) || "en").toLowerCase();
    if (REMINDER_LANGS.indexOf(language) === -1) {
      return {
        ok: false,
        status: 422,
        body: { ok: false, error: "validation", fields: ["language"] }
      };
    }
    if (input && input.reminder_time != null && input.reminder_time !== "" && !isValidReminderTime(input.reminder_time)) {
      return {
        ok: false,
        status: 422,
        body: { ok: false, error: "validation", fields: ["reminder_time"] }
      };
    }

    const reminderConsent = !!(input && input.reminder_consent);
    const patch = {
      channel: channelRaw,
      reminder_time: normalizeReminderTime(input && input.reminder_time),
      language: language,
      reminder_consent: reminderConsent,
      // Keep legacy toggle in sync when consenting to reminders
      daily_practice_reminders: reminderConsent && channelRaw !== "none"
    };

    const existing = store.getNotificationPreferences
      ? await safe(function () {
          return store.getNotificationPreferences(userId);
        }, null)
      : null;
    const merged = Object.assign({}, existing || {}, patch, { user_id: userId });
    const row = await store.upsertNotificationPreferences(userId, merged);

    if (store.appendConsentEvent) {
      await safe(function () {
        return store.appendConsentEvent({
          user_id: userId,
          consent_type: "daily_practice_reminders",
          action: reminderConsent ? "accepted" : "withdrawn",
          notice_version: "v1",
          source: "reminder_preferences"
        });
      }, null);
    }

    return {
      ok: true,
      status: 200,
      body: { ok: true, reminders: serializeReminders(row) }
    };
  }

  /**
   * Welcome is transactional (service), not marketing.
   * Copy stays generic — no Member ID, no health claims.
   */
  async function sendWelcome(userId, opts) {
    const email = opts && opts.email ? String(opts.email).trim() : "";
    const displayName = String((opts && opts.display_name) || "").trim();
    const locale = (opts && opts.locale) === "hi" ? "hi" : "en";

    const title =
      locale === "hi" ? "CureSoulLife में आपका स्वागत है" : "Welcome to CureSoulLife";
    const body =
      locale === "hi"
        ? "आपका सदस्य स्थान तैयार है। अपनी गति से शुरू करें।"
        : "Your member space is ready. Begin at your own pace.";

    const inApp = await createInApp(userId, {
      title: title,
      body: body,
      purpose: "welcome",
      related_kind: "welcome"
    });

    let emailResult = { ok: false, skipped: true };
    if (email && typeof sendEmail === "function" && (await accountMayReceive(userId))) {
      const subject =
        locale === "hi" ? "CureSoulLife में आपका स्वागत है" : "Welcome to CureSoulLife";
      const first = displayName ? displayName.split(/\s+/)[0] : "";
      const greeting =
        locale === "hi"
          ? first
            ? "नमस्ते " + first + ","
            : "नमस्ते,"
          : first
            ? "Hello " + first + ","
            : "Hello,";
      const text = [
        greeting,
        "",
        locale === "hi"
          ? "CureSoulLife में आपका स्वागत है। आपका सदस्य स्थान तैयार है।"
          : "Welcome to CureSoulLife. Your member space is ready.",
        "",
        locale === "hi"
          ? "अपनी गति से अभ्यास और अधिगम से शुरू करें। यह ईमेल कोई चिकित्सकीय सलाह नहीं है।"
          : "Start with practice and learning at your own pace. This email is not medical advice.",
        "",
        locale === "hi"
          ? "सहायता के लिए ऐप में साइन इन करें।"
          : "Sign in to the app when you are ready.",
        "",
        "— CureSoulLife"
      ].join("\n");

      emailResult = await sendEmail({
        to: email,
        subject: subject,
        text: text,
        purpose: "welcome"
      });
    }

    return {
      ok: true,
      in_app: !!(inApp && inApp.ok),
      email_sent: !!(emailResult && emailResult.ok),
      email_error: emailResult && !emailResult.ok ? emailResult.error : null
    };
  }

  /**
   * Marketing email/in-app — only if marketing consent (or related opt-in prefs).
   * Never WhatsApp. Safe copy only.
   */
  async function sendMarketing(userId, input) {
    if (!(await accountMayReceive(userId))) {
      return { ok: false, error: "account_closed", sent: false };
    }
    const allowed = await hasMarketingConsent(userId);
    if (!allowed) {
      return { ok: false, error: "marketing_consent_required", sent: false };
    }
    if (input && input.channel === "whatsapp") {
      return { ok: false, error: "whatsapp_unavailable", sent: false };
    }

    const title = sanitizePublicCopy(input && input.title, "CureSoulLife");
    const body = sanitizePublicCopy(input && input.body, "Open the app for details.");

    const inApp = await createInApp(userId, {
      title: title,
      body: body,
      purpose: "marketing",
      related_kind: "marketing"
    });

    let emailResult = { ok: false, skipped: true };
    if (input && input.channel === "email" && input.email && sendEmail) {
      emailResult = await sendEmail({
        to: input.email,
        subject: title,
        text: body + "\n\n— CureSoulLife\nYou received this because you opted in to marketing messages.",
        purpose: "marketing"
      });
    }

    return {
      ok: true,
      sent: true,
      in_app: !!(inApp && inApp.ok),
      email_sent: !!(emailResult && emailResult.ok)
    };
  }

  return {
    sanitizePublicCopy: sanitizePublicCopy,
    hasMarketingConsent: hasMarketingConsent,
    accountMayReceive: accountMayReceive,
    createInApp: createInApp,
    listNotifications: listNotifications,
    markRead: markRead,
    markAllRead: markAllRead,
    getReminderPreferences: getReminderPreferences,
    setReminderPreferences: setReminderPreferences,
    sendWelcome: sendWelcome,
    sendMarketing: sendMarketing,
    REMINDER_CHANNELS: REMINDER_CHANNELS,
    REMINDER_LANGS: REMINDER_LANGS
  };
}

module.exports = {
  createNotificationService,
  sanitizePublicCopy,
  SENSITIVE_PATTERN,
  REMINDER_CHANNELS,
  REMINDER_LANGS
};
