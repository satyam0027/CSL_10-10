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
const { actorFromResolved, requirePermission } = require("../../_lib/authorize");
const { mfaSessionFailure } = require("../../_lib/auth-service");
const { createAdminExpertsService } = require("../../_lib/admin-experts-service");
const { safeLog } = require("../../_lib/safe-log");

/**
 * Experts admin. Single segment /api/admin/experts (no rewrite).
 * Order: rate limit, session and two-step, then the permission check, then data.
 * Anyone holding the expert role is refused inside requirePermission.
 *
 * GET                       expert list            admin:expert_ops or admin:scheduling
 * GET ?id=                  one expert; sections by permission (credentials, services
 *                           and rules need admin:expert_ops; blocks need admin:scheduling)
 * GET ?view=legal_entities  legal entity picker    admin:expert_ops
 * GET ?view=settings        settings + retention   admin:owner (retention is read-only)
 * POST action               see ACTION_PERMISSIONS
 */

const EXPERTS_BODY_LIMIT = 16000;
const VIEW_PERMISSIONS = ["admin:expert_ops", "admin:scheduling"];
const ACTION_PERMISSIONS = {
  lookup_member: "admin:expert_ops",
  create_expert: "admin:expert_ops",
  update_expert: "admin:expert_ops",
  link_member: "admin:expert_ops",
  set_expert_status: "admin:expert_ops",
  add_credential: "admin:expert_ops",
  update_credential: "admin:expert_ops",
  verify_credential: "admin:expert_ops",
  reject_credential: "admin:expert_ops",
  add_service: "admin:expert_ops",
  update_service: "admin:expert_ops",
  set_service_active: "admin:expert_ops",
  add_rule: "admin:expert_ops",
  update_rule: "admin:expert_ops",
  remove_rule: "admin:expert_ops",
  add_block: "admin:scheduling",
  approve_block: "admin:scheduling",
  cancel_block: "admin:scheduling",
  approve_fee: "admin:owner",
  update_settings: "admin:owner"
};
const ACTIONS = Object.keys(ACTION_PERMISSIONS);
const VIEWS = { legal_entities: "admin:expert_ops", settings: "admin:owner" };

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

/** Passes with either view permission; otherwise returns the first refusal (two-step first). */
function viewGate(actor) {
  let first = null;
  for (let i = 0; i < VIEW_PERMISSIONS.length; i += 1) {
    const denied = requirePermission(actor, VIEW_PERMISSIONS[i]);
    if (!denied) return null;
    if (!first) first = denied;
  }
  return first;
}

async function runAction(service, actor, action, body) {
  const id = body.id;
  switch (action) {
    case "lookup_member":
      return service.lookupMember(actor, body);
    case "create_expert":
      return service.createExpert(actor, body);
    case "update_expert":
      return service.updateExpert(actor, id, body);
    case "link_member":
      return service.linkMember(actor, id, body);
    case "set_expert_status":
      return service.setExpertStatus(actor, id, body);
    case "add_credential":
      return service.addCredential(actor, body);
    case "update_credential":
      return service.updateCredential(actor, id, body);
    case "verify_credential":
      return service.verifyCredential(actor, id, body);
    case "reject_credential":
      return service.rejectCredential(actor, id, body);
    case "add_service":
      return service.addService(actor, body);
    case "update_service":
      return service.updateService(actor, id, body);
    case "set_service_active":
      return service.setServiceActive(actor, id, body);
    case "add_rule":
      return service.addRule(actor, body);
    case "update_rule":
      return service.updateRule(actor, id, body);
    case "remove_rule":
      return service.removeRule(actor, id, body);
    case "add_block":
      return service.addBlock(actor, body);
    case "approve_block":
      return service.approveBlock(actor, id, body);
    case "cancel_block":
      return service.cancelBlock(actor, id, body);
    case "approve_fee":
      return service.approveFee(actor, id, body);
    case "update_settings":
      return service.updateSettings(actor, body);
    default:
      throw new Error("unmapped_action");
  }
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
      await logDeviceMismatch(req, runtime, "admin/experts");
    }
    const denied = mfaSessionFailure(resolved);
    return json(res, denied.status, denied.body);
  }

  const roleRows = store.listRoleGrants ? await store.listRoleGrants(resolved.user.id) : [];
  const actor = actorFromResolved(resolved, roleRows);

  // Members, experts, staff without two-step and admins without an experts permission stop here.
  const forbidden = viewGate(actor);
  if (forbidden) return json(res, forbidden.status, forbidden.body);

  if (req.method !== "GET" && req.method !== "POST") {
    return methodNotAllowed(res, "GET, POST");
  }

  const caps = {
    expert_ops: !requirePermission(actor, "admin:expert_ops"),
    scheduling: !requirePermission(actor, "admin:scheduling"),
    owner: !requirePermission(actor, "admin:owner")
  };
  const service = createAdminExpertsService({ store: store, env: env });

  try {
    if (req.method === "GET") {
      const view = queryValue(req, "view");
      if (view) {
        if (!Object.prototype.hasOwnProperty.call(VIEWS, view)) {
          return json(res, 400, { ok: false, error: "unknown_view", message: "Unknown view." });
        }
        const viewDenied = requirePermission(actor, VIEWS[view]);
        if (viewDenied) return json(res, viewDenied.status, viewDenied.body);
        const result = view === "settings" ? await service.getSettings() : await service.legalEntities();
        return json(res, result.status, result.body);
      }
      const id = queryValue(req, "id");
      const result = id ? await service.getExpert(id, caps) : await service.listExperts();
      if (result.ok) result.body.capabilities = caps;
      return json(res, result.status, result.body);
    }

    if (!guardPost(req, res, env, { maxBody: EXPERTS_BODY_LIMIT })) return;
    const body = readJsonBody(req) || {};
    const action = String(body.action || "").trim();
    if (ACTIONS.indexOf(action) === -1) {
      return json(res, 400, { ok: false, error: "unknown_action", message: "Unknown action.", allowed: ACTIONS.slice() });
    }
    const actionDenied = requirePermission(actor, ACTION_PERMISSIONS[action]);
    if (actionDenied) return json(res, actionDenied.status, actionDenied.body);
    const result = await runAction(service, actor, action, body);
    return json(res, result.status || (result.ok ? 200 : 400), result.body);
  } catch (err) {
    safeLog("admin_experts:error", { error_code: errorCode(err) });
    return json(res, 500, {
      ok: false,
      error: "server_error",
      message: "Something went wrong. Nothing was changed unless the record shows otherwise. Reload and try again."
    });
  }
};

module.exports.ACTIONS = ACTIONS;
module.exports.ACTION_PERMISSIONS = ACTION_PERMISSIONS;
module.exports.VIEWS = VIEWS;
module.exports.EXPERTS_BODY_LIMIT = EXPERTS_BODY_LIMIT;
