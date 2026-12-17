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
const { createActivityService } = require("../../_lib/activity-service");
const { createPracticeHistoryService } = require("../../_lib/practice-history-service");

/**
 * One member activity endpoint.
 * GET  ?view=progress|history|saved|recent|practice&key=
 * POST { action: event|position|save|unsave|restart|view, ... }
 * Private — Cache-Control: no-store. Dedupe keys prevent refresh double-counts.
 */
module.exports = async function handler(req, res) {
  noStore(res);
  const runtime = getRuntime();
  const { env, auth, store } = runtime;
  const activity = createActivityService({ store: store });
  const practiceHistory = createPracticeHistoryService(store);

  const token = sessionTokenFromReq(req);
  const resolved = await auth.resolveSession(token, sessionOptsFromReq(req));
  maybeRenewSessionCookie(res, env, resolved, token);

  const denied = requireSignedIn(resolved);
  if (denied) return json(res, denied.status, denied.body);

  const userId = resolved.user.id;

  if (req.method === "GET") {
    const url = new URL(req.url || "/", "http://localhost");
    const queryView =
      req.query && req.query.view != null
        ? Array.isArray(req.query.view)
          ? req.query.view[0]
          : req.query.view
        : "";
    const view = String(queryView || url.searchParams.get("view") || "progress");
    if (view === "progress") {
      return json(res, 200, await activity.getProgressSummary(userId));
    }
    if (view === "history") {
      return json(res, 200, await activity.getHistory(userId, 40));
    }
    if (view === "practice-history") {
      try {
        const result = await practiceHistory.listForMember(resolved.user);
        return json(res, result.status, result.body);
      } catch (err) {
        console.error("[csl-history] failed", err && err.code, err && err.message);
        return json(res, 500, { ok: false, error: "unavailable" });
      }
    }
    if (view === "saved") {
      return json(res, 200, await activity.getSaved(userId));
    }
    if (view === "recent") {
      return json(res, 200, await activity.getRecent(userId));
    }
    if (view === "practice") {
      const key = String(url.searchParams.get("key") || "").trim();
      if (!key) {
        return json(res, 422, { ok: false, error: "validation", fields: ["key"] });
      }
      return json(res, 200, await activity.getPracticeState(userId, key));
    }
    return json(res, 422, {
      ok: false,
      error: "validation",
      fields: ["view"],
      allowed: ["progress", "history", "practice-history", "saved", "recent", "practice"]
    });
  }

  if (req.method !== "POST") {
    return methodNotAllowed(res, "GET, POST");
  }
  if (!guardMutation(req, res, env, ["POST"])) return;

  const body = readJsonBody(req) || {};
  const action = String(body.action || "event").trim();

  let result;
  if (action === "event") {
    result = await activity.recordEvent(userId, body);
  } else if (action === "position") {
    result = await activity.savePosition(userId, body);
  } else if (action === "save") {
    result = await activity.recordEvent(userId, {
      event_type: "content_saved",
      subject_kind: body.item_kind || body.subject_kind || "practice",
      subject_key: body.item_key || body.subject_key,
      subject_id: body.item_id || body.subject_id,
      dedupe_key: body.dedupe_key
    });
  } else if (action === "unsave") {
    result = await activity.removeSaved(userId, body);
  } else if (action === "restart") {
    result = await activity.restartPractice(userId, body);
  } else if (action === "view") {
    result = await activity.touchRecentlyViewed(userId, body);
  } else {
    return json(res, 422, {
      ok: false,
      error: "validation",
      fields: ["action"],
      allowed: ["event", "position", "save", "unsave", "restart", "view"]
    });
  }

  return json(res, result.status, result.body);
};
