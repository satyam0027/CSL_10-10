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
const { noStore, methodNotAllowed, bodyTooLarge } = require("../../_lib/http");
const { actorFromResolved, requirePermission } = require("../../_lib/authorize");
const { mfaSessionFailure } = require("../../_lib/auth-service");
const { createAdminModulesService } = require("../../_lib/admin-modules-service");
const { createAdminPathwaysService } = require("../../_lib/admin-pathways-service");
const {
  createLearningReportService,
  buildLearningReportCsv
} = require("../../_lib/learning-analytics-service");
const { applySecurityHeaders } = require("../../_lib/security-headers");
const { writeAudit } = require("../../_lib/audit");
const { safeLog } = require("../../_lib/safe-log");

/**
 * Admin learning modules CMS — single segment /api/admin/modules (no rewrite).
 * GET  ?id=                     one module with links and revision list
 * GET  ?status=&domain=         list
 * GET  ?view=link_options       published practices + modules for the pickers
 * GET  ?view=pathways&status=   learning pathways list
 * GET  ?view=pathway&id=        one pathway with its ordered modules
 * GET  ?view=report&month=YYYY-MM[&format=csv]  monthly learning report,
 *                               aggregate counts only (module:review)
 * POST action — create | save | set_links | submit_for_review | publish |
 *               unpublish | archive | back_to_draft | preview (stores nothing) |
 *               import_check (dry run, writes nothing) | import_commit |
 *               get_checkin_areas | set_checkin_areas (check-in "Learn more" map) |
 *               pathway_create | pathway_save | pathway_set_modules |
 *               pathway_submit_for_review | pathway_publish | pathway_unpublish |
 *               pathway_archive | pathway_back_to_draft
 */

// Written content may be 20,000 characters; Hindi is 3 bytes a character in UTF-8.
const MODULE_BODY_LIMIT = 160000;
// CSV import only: 300,000 characters of Hindi is up to 900,000 bytes, plus the JSON wrapper.
const IMPORT_BODY_LIMIT = 920000;
const IMPORT_ACTIONS = ["import_check", "import_commit"];

const MODULE_PERMISSIONS = ["module:edit", "module:review", "module:publish"];

const ACTION_PERMISSIONS = {
  create: "module:edit",
  save: "module:edit",
  set_links: "module:edit",
  submit_for_review: "module:edit",
  preview: "module:edit",
  import_check: "module:edit",
  import_commit: "module:edit",
  get_checkin_areas: "module:edit",
  set_checkin_areas: "module:edit",
  back_to_draft: "module:review",
  publish: "module:publish",
  unpublish: "module:publish",
  archive: "module:publish",
  pathway_create: "module:edit",
  pathway_save: "module:edit",
  pathway_set_modules: "module:edit",
  pathway_submit_for_review: "module:edit",
  pathway_back_to_draft: "module:review",
  pathway_publish: "module:publish",
  pathway_unpublish: "module:publish",
  pathway_archive: "module:publish"
};

function permissionForAction(action) {
  return Object.prototype.hasOwnProperty.call(ACTION_PERMISSIONS, action)
    ? ACTION_PERMISSIONS[action]
    : null;
}

/** Staff MFA first (inside requirePermission), then at least one module permission. */
function requireAnyModulePermission(actor) {
  let firstDenied = null;
  for (let i = 0; i < MODULE_PERMISSIONS.length; i += 1) {
    const denied = requirePermission(actor, MODULE_PERMISSIONS[i]);
    if (!denied) return null;
    if (!firstDenied) firstDenied = denied;
  }
  return firstDenied;
}

/** Lets the screen disable buttons; the server still checks every action. */
function permissionsFor(actor) {
  return {
    edit: !requirePermission(actor, "module:edit"),
    review: !requirePermission(actor, "module:review"),
    publish: !requirePermission(actor, "module:publish")
  };
}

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

async function runPathwayAction(pathways, actor, action, body) {
  const pathwayId = body.id || body.pathway_id;
  if (action === "pathway_create") return pathways.createPathway(actor, body);
  if (action === "pathway_save") return pathways.savePathway(actor, pathwayId, body);
  if (action === "pathway_set_modules") return pathways.setModules(actor, pathwayId, body);
  if (action === "pathway_submit_for_review") return pathways.submitForReview(actor, pathwayId, body);
  if (action === "pathway_publish") return pathways.publish(actor, pathwayId, body);
  if (action === "pathway_unpublish") return pathways.unpublish(actor, pathwayId, body);
  if (action === "pathway_archive") return pathways.archive(actor, pathwayId, body);
  if (action === "pathway_back_to_draft") return pathways.backToDraft(actor, pathwayId, body);
  throw new Error("unmapped_action");
}

async function runAction(service, actor, action, body) {
  const moduleId = body.id || body.module_id;
  if (action === "create") return service.createModule(actor, body);
  if (action === "save") return service.saveModule(actor, moduleId, body);
  if (action === "set_links") return service.setLinks(actor, moduleId, body);
  if (action === "submit_for_review") return service.submitForReview(actor, moduleId, body);
  if (action === "publish") return service.publish(actor, moduleId, body);
  if (action === "unpublish") return service.unpublish(actor, moduleId, body);
  if (action === "archive") return service.archive(actor, moduleId, body);
  if (action === "back_to_draft") return service.backToDraft(actor, moduleId, body);
  if (action === "preview") return service.preview(body);
  if (action === "import_check") return service.importCheck(body);
  if (action === "import_commit") return service.importCommit(actor, body);
  if (action === "get_checkin_areas") return service.getCheckinAreas(moduleId);
  if (action === "set_checkin_areas") return service.setCheckinAreas(actor, moduleId, body);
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
      await logDeviceMismatch(req, runtime, "admin/modules");
    }
    const denied = mfaSessionFailure(resolved);
    return json(res, denied.status, denied.body);
  }

  const roleRows = store.listRoleGrants ? await store.listRoleGrants(resolved.user.id) : [];
  const actor = actorFromResolved(resolved, roleRows);

  // Members, visitors, experts and staff without MFA stop here, before any module data is read.
  const baseDenied = requireAnyModulePermission(actor);
  if (baseDenied) return json(res, baseDenied.status, baseDenied.body);

  if (req.method !== "GET" && req.method !== "POST") {
    return methodNotAllowed(res, "GET, POST");
  }

  const service = createAdminModulesService({ store: store });
  const pathways = createAdminPathwaysService({ store: store });

  try {
    if (req.method === "GET") {
      const view = queryValue(req, "view");
      if (view === "link_options") {
        const options = await service.linkOptions({ exclude: queryValue(req, "exclude") });
        return json(res, options.status || 200, options.body);
      }
      if (view === "pathways" || view === "pathway") {
        const found =
          view === "pathway"
            ? await pathways.getPathway(queryValue(req, "id"))
            : await pathways.listPathways({ status: queryValue(req, "status") });
        const pathwayBody = found.ok
          ? Object.assign({}, found.body, { permissions: permissionsFor(actor) })
          : found.body;
        return json(res, found.status || 200, pathwayBody);
      }
      if (view === "report") {
        // Same pattern as the Part 6 practice report: the review permission, before any data is read.
        const canReview = requirePermission(actor, "module:review");
        if (canReview) return json(res, canReview.status, canReview.body);
        const report = await createLearningReportService(store).monthlyReport(queryValue(req, "month"));
        if (!report.ok) return json(res, report.status, report.body);
        if (queryValue(req, "format") === "csv") {
          const csv = buildLearningReportCsv(report.body);
          const tiles = report.body.tiles;
          await writeAudit(store, {
            actor_user_id: actor && actor.user && actor.user.id,
            action: "learning_report_export",
            resource_type: "learning_report",
            resource_id: null,
            details: {
              month: report.month,
              module_rows: report.body.modules.length,
              active_learners: tiles.active_learners,
              modules_started: tiles.modules_started,
              modules_completed: tiles.modules_completed
            }
          });
          applySecurityHeaders(res);
          noStore(res);
          res.statusCode = 200;
          res.setHeader("Content-Type", "text/csv; charset=utf-8");
          res.setHeader("Content-Disposition", 'attachment; filename="learning-report-' + report.month + '.csv"');
          return res.end(csv);
        }
        return json(res, 200, report.body);
      }
      if (view) {
        return json(res, 400, { ok: false, error: "unknown_view", message: "Unknown view." });
      }
      const id = queryValue(req, "id");
      const result = id
        ? await service.getModule(id)
        : await service.listModules({
            status: queryValue(req, "status"),
            domain: queryValue(req, "domain")
          });
      const body = result.ok
        ? Object.assign({}, result.body, { permissions: permissionsFor(actor) })
        : result.body;
      return json(res, result.status || 200, body);
    }

    // The action name comes from the already-parsed body; only the two import
    // actions get the larger limit, every other action keeps MODULE_BODY_LIMIT.
    const isImport = IMPORT_ACTIONS.indexOf(String(readJsonBody(req).action || "")) !== -1;
    if (isImport && bodyTooLarge(req, IMPORT_BODY_LIMIT)) {
      return json(res, 413, {
        ok: false,
        error: "too_large",
        message: "The file is too big. A CSV import can have at most 300,000 characters and 500 rows."
      });
    }
    if (!guardPost(req, res, env, { maxBody: isImport ? IMPORT_BODY_LIMIT : MODULE_BODY_LIMIT })) return;
    const body = readJsonBody(req) || {};
    const action = String(body.action || "").trim();
    const needed = permissionForAction(action);
    if (!needed) {
      return json(res, 400, {
        ok: false,
        error: "unknown_action",
        message: "Unknown action.",
        allowed: Object.keys(ACTION_PERMISSIONS)
      });
    }
    const forbidden = requirePermission(actor, needed);
    if (forbidden) return json(res, forbidden.status, forbidden.body);

    const result =
      action.indexOf("pathway_") === 0
        ? await runPathwayAction(pathways, actor, action, body)
        : await runAction(service, actor, action, body);
    return json(res, result.status || (result.ok ? 200 : 400), result.body);
  } catch (err) {
    safeLog("admin_modules:error", { error_code: errorCode(err) });
    return json(res, 500, {
      ok: false,
      error: "server_error",
      message: "Something went wrong. Nothing was changed unless the module shows otherwise. Reload and try again."
    });
  }
};

module.exports.permissionForAction = permissionForAction;
module.exports.ACTION_PERMISSIONS = ACTION_PERMISSIONS;
module.exports.MODULE_BODY_LIMIT = MODULE_BODY_LIMIT;
module.exports.IMPORT_BODY_LIMIT = IMPORT_BODY_LIMIT;
