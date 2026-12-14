"use strict";

const { json, bodyTooLarge } = require("../../_lib/http");
const { getRuntime, resolveRequestSession } = require("../../_lib/runtime");
const { createCheckinService } = require("../../_lib/checkin-service");
const { createCheckinHistoryService } = require("../../_lib/checkin-history");
const { createClient } = require("@supabase/supabase-js");
const { safeLog } = require("../../_lib/safe-log");

let cachedDb = null;
let cachedDbKey = "";

function serviceDb(env) {
  if (!env.supabaseUrl || !env.supabaseServiceRoleKey) return null;
  const key = env.supabaseUrl + "|" + env.supabaseServiceRoleKey;
  if (cachedDb && cachedDbKey === key) return cachedDb;
  cachedDb = createClient(env.supabaseUrl, env.supabaseServiceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  cachedDbKey = key;
  return cachedDb;
}

/**
 * Shared guard for the two read-only history routes.
 * Identity comes only from the session. Guests get 401 (they have no history).
 */
async function withMember(req, res, run) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return json(res, 405, { ok: false, error: "method_not_allowed" });
  }
  if (bodyTooLarge(req)) {
    return json(res, 413, { ok: false, error: "body_too_large" });
  }
  let runtime;
  try {
    runtime = getRuntime();
  } catch (_err) {
    return json(res, 500, { ok: false, error: "server_error" });
  }
  const db = serviceDb(runtime.env);
  if (!db) return json(res, 503, { ok: false, error: "service_unavailable" });

  let userId = null;
  try {
    const resolved = await resolveRequestSession(req, runtime.auth);
    if (resolved && resolved.signed_in && resolved.user && resolved.user.id) {
      userId = resolved.user.id;
    }
  } catch (_err) {
    userId = null;
  }
  if (!userId) return json(res, 401, { ok: false, error: "auth_required" });

  try {
    const checkin = createCheckinService({ db: db, env: runtime.env });
    const history = createCheckinHistoryService({ db: db, checkin: checkin });
    const result = await run(history, userId);
    if (!result.ok) {
      return json(res, result.status || 400, { ok: false, error: result.error });
    }
    const body = Object.assign({}, result);
    delete body.status;
    return json(res, 200, body);
  } catch (err) {
    safeLog("checkin_history_error", {
      error_code: err && err.code ? String(err.code).slice(0, 60) : "server_error"
    });
    return json(res, 500, { ok: false, error: "server_error" });
  }
}

function queryValue(req, name) {
  const q = (req && req.query) || {};
  if (q[name] != null) return String(Array.isArray(q[name]) ? q[name][0] : q[name]);
  try {
    const url = new URL(String(req.url || ""), "http://local");
    return url.searchParams.get(name) || "";
  } catch (_err) {
    return "";
  }
}

async function handler(req, res) {
  return withMember(req, res, function (history, userId) {
    return history.listHistory({ userId: userId });
  });
}

async function compareHandler(req, res) {
  return withMember(req, res, function (history, userId) {
    return history.compareAttempts({
      userId: userId,
      a: queryValue(req, "a"),
      b: queryValue(req, "b")
    });
  });
}

module.exports = handler;
module.exports.compare = compareHandler;
