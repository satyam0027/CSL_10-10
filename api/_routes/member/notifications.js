"use strict";

const {
  getRuntime,
  guardMutation,
  json,
  readJsonBody,
  sessionTokenFromReq,
  sessionOptsFromReq,
  maybeRenewSessionCookie
} = require("../../_lib/runtime");
const { noStore, methodNotAllowed } = require("../../_lib/http");
const { requireSignedIn } = require("../../_lib/authorize");
const { createEmailSender } = require("../../_lib/email-sender");
const { createNotificationService } = require("../../_lib/notification-service");

/**
 * Notification Centre + reminder preferences.
 * GET  ?view=list|unread|reminders
 * POST { action: mark_read|mark_all_read, id? }
 * PATCH { reminders: { channel, reminder_time, language, reminder_consent } }
 */
module.exports = async function handler(req, res) {
  noStore(res);
  const runtime = getRuntime();
  const { env, auth, store } = runtime;
  const sendEmail = createEmailSender(env);
  const notifications = createNotificationService({ store: store, sendEmail: sendEmail, env: env });

  const token = sessionTokenFromReq(req);
  const resolved = await auth.resolveSession(token, sessionOptsFromReq(req));
  maybeRenewSessionCookie(res, env, resolved, token);

  const denied = requireSignedIn(resolved);
  if (denied) return json(res, denied.status, denied.body);

  const userId = resolved.user.id;

  if (req.method === "GET") {
    const url = new URL(req.url || "/", "http://localhost");
    const view = String(url.searchParams.get("view") || "list");
    if (view === "unread") {
      const count = store.countUnreadNotifications
        ? await store.countUnreadNotifications(userId)
        : 0;
      return json(res, 200, { ok: true, unread_count: count });
    }
    if (view === "reminders") {
      return json(res, 200, await notifications.getReminderPreferences(userId));
    }
    if (view === "list") {
      return json(res, 200, await notifications.listNotifications(userId, { limit: 40 }));
    }
    return json(res, 422, {
      ok: false,
      error: "validation",
      fields: ["view"],
      allowed: ["list", "unread", "reminders"]
    });
  }

  if (req.method === "POST") {
    if (!guardMutation(req, res, env, ["POST"])) return;
    const body = readJsonBody(req) || {};
    const action = String(body.action || "").trim();
    if (action === "mark_read") {
      const result = await notifications.markRead(userId, body.id);
      return json(res, result.status, result.body);
    }
    if (action === "mark_all_read") {
      const result = await notifications.markAllRead(userId);
      return json(res, result.status, result.body);
    }
    return json(res, 422, {
      ok: false,
      error: "validation",
      fields: ["action"],
      allowed: ["mark_read", "mark_all_read"]
    });
  }

  if (req.method === "PATCH") {
    if (!guardMutation(req, res, env, ["PATCH"])) return;
    const body = readJsonBody(req) || {};
    const reminders =
      body.reminders && typeof body.reminders === "object" ? body.reminders : body;
    const result = await notifications.setReminderPreferences(userId, reminders);
    return json(res, result.status, result.body);
  }

  return methodNotAllowed(res, "GET, POST, PATCH");
};
