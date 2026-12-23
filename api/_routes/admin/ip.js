"use strict";

const {
  getRuntime,
  guardPost,
  json,
  readJsonBody,
  sessionTokenFromReq,
  sessionOptsFromReq,
  maybeRenewSessionCookie,
  hitApiRateLimit,
  logDeviceMismatch
} = require("../../_lib/runtime");
const { noStore, methodNotAllowed } = require("../../_lib/http");
const { applySecurityHeaders } = require("../../_lib/security-headers");
const { actorFromResolved, requirePermission } = require("../../_lib/authorize");
const { mfaSessionFailure } = require("../../_lib/auth-service");
const { createAdminIpService } = require("../../_lib/admin-ip-service");
const { safeLog } = require("../../_lib/safe-log");

/**
 * IP register — single segment /api/admin/ip (no rewrite). Everything needs
 * ip:manage (staff MFA is checked inside requirePermission) before any IP data
 * is read.
 * GET  ?id=                          one asset with its links
 * GET  ?archived=exclude|include|only list (archived hidden by default)
 * GET  ?view=link_options            every module and practice for the pickers
 * GET  ?view=export&archived=        CSV download
 * POST action — create | save | set_links | archive | restore
 */

const IP_BODY_LIMIT = 32000;
const ACTIONS = ["create", "save", "set_links", "archive", "restore"];

function queryValue(req, key) {
  if (req.query && req.query[key] != null && req.query[key] !== "") {
    const raw = req.query[key];
    return String(Array.isArray(raw) ? raw[0] : raw);
  }
  try {
    const url = new URL(req.url || "/", "http://localhost");
    return String(url.searchParams.get(key) || "");
  } catch (_err) {
    return "";
  }
}

function errorCode(err) {
  const code = err && err.code ? String(err.code) : "";
  return /^[A-Za-z0-9_]{1,16}$/.test(code) ? code : "unknown";
}

async function runAction(service, actor, action, body) {
  const assetId = body.id || body.asset_id;
  if (action === "create") return service.createAsset(actor, body);
  if (action === "save") return service.saveAsset(actor, assetId, body);
  if (action === "set_links") return service.setLinks(actor, assetId, body);
  if (action === "archive") return service.archiveAsset(actor, assetId, body);
  if (action === "restore") return service.restoreAsset(actor, assetId, body);
  throw new Error("unmapped_action");
}

module.exports = async function handler(req, res) {
  noStore(res);
  const runtime = getRuntime();
  const { env, auth, store } = runtime;
  if (!hitApiRateLimit(req, res, runtime)) return;

  const token = sessionTokenFromReq(req);
  const resolved = await auth.resolveSession(token, sessionOptsFromReq(req));
  maybeRenewSessionCookie(res, env, resolved, token);

  if (!resolved.signed_in) {
    if (resolved.reason === "device_mismatch") {
      await logDeviceMismatch(req, runtime, "admin/ip");
    }
    const denied = mfaSessionFailure(resolved);
    return json(res, denied.status, denied.body);
  }

  const roleRows = store.listRoleGrants ? await store.listRoleGrants(resolved.user.id) : [];
  const actor = actorFromResolved(resolved, roleRows);

  // Members, experts, staff without MFA and staff without ip:manage stop here, before any IP data is read.
  const forbidden = requirePermission(actor, "ip:manage");
  if (forbidden) return json(res, forbidden.status, forbidden.body);

  if (req.method !== "GET" && req.method !== "POST") {
    return methodNotAllowed(res, "GET, POST");
  }

  const service = createAdminIpService({ store: store });

  try {
    if (req.method === "GET") {
      const view = queryValue(req, "view");
      if (view === "link_options") {
        const options = await service.linkOptions();
        return json(res, options.status, options.body);
      }
      if (view === "export") {
        const exported = await service.exportCsv(actor, { archived: queryValue(req, "archived") });
        if (!exported.ok) return json(res, exported.status, exported.body);
        applySecurityHeaders(res);
        noStore(res);
        res.statusCode = 200;
        res.setHeader("Content-Type", "text/csv; charset=utf-8");
        res.setHeader("Content-Disposition", 'attachment; filename="' + exported.filename + '"');
        return res.end(exported.csv);
      }
      if (view) {
        return json(res, 400, { ok: false, error: "unknown_view", message: "Unknown view." });
      }
      const id = queryValue(req, "id");
      const result = id
        ? await service.getAsset(id)
        : await service.listAssets({ archived: queryValue(req, "archived") });
      return json(res, result.status, result.body);
    }

    if (!guardPost(req, res, env, { maxBody: IP_BODY_LIMIT })) return;
    const body = readJsonBody(req) || {};
    const action = String(body.action || "").trim();
    if (ACTIONS.indexOf(action) === -1) {
      return json(res, 400, { ok: false, error: "unknown_action", message: "Unknown action.", allowed: ACTIONS.slice() });
    }
    const result = await runAction(service, actor, action, body);
    return json(res, result.status || (result.ok ? 200 : 400), result.body);
  } catch (err) {
    safeLog("admin_ip:error", { error_code: errorCode(err) });
    return json(res, 500, {
      ok: false,
      error: "server_error",
      message: "Something went wrong. Nothing was changed unless the asset shows otherwise. Reload and try again."
    });
  }
};

module.exports.ACTIONS = ACTIONS;
module.exports.IP_BODY_LIMIT = IP_BODY_LIMIT;
