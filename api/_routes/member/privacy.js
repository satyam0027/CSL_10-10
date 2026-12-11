"use strict";

const {
  getRuntime,
  guardMutation,
  json,
  readJsonBody,
  sessionTokenFromReq
} = require("../../_lib/runtime");
const { noStore, methodNotAllowed } = require("../../_lib/http");
const { createPrivacyService } = require("../../_lib/privacy-service");

module.exports = async function handler(req, res) {
  noStore(res);
  const runtime = getRuntime();
  const { auth, store, env } = runtime;
  const privacy = createPrivacyService({ store: store, env: env });

  const resolved = await auth.resolveSession(sessionTokenFromReq(req));
  if (!resolved.signed_in) {
    return json(res, 401, {
      ok: false,
      signed_in: false,
      error: "unauthorized",
      message: "Please sign in again."
    });
  }

  if (req.method === "GET") {
    const url = new URL(req.url || "/", "https://curesoullife.org");
    const view = String(url.searchParams.get("view") || "summary");

    if (view === "data") {
      const data = await privacy.viewMyData(resolved.user, resolved.profile);
      return json(res, 200, { ok: true, view: "data", data: data });
    }
    if (view === "devices") {
      const devices = await privacy.listDevices(
        resolved.user.id,
        resolved.session && resolved.session.id
      );
      return json(res, 200, { ok: true, view: "devices", devices: devices });
    }
    if (view === "requests") {
      const requests = await privacy.listPrivacyRequests(resolved.user.id);
      return json(res, 200, { ok: true, view: "requests", requests: requests });
    }
    if (view === "deletion") {
      const open = store.getOpenDeletionRequest
        ? await store.getOpenDeletionRequest(resolved.user.id)
        : null;
      return json(res, 200, {
        ok: true,
        view: "deletion",
        deletion: open,
        effects: privacy.deletionEffects()
      });
    }

    return json(res, 200, {
      ok: true,
      controls: [
        "view_my_data",
        "request_copy",
        "request_correction",
        "withdraw_consent",
        "view_devices",
        "logout_all",
        "privacy_help",
        "delete_account"
      ],
      privacy_help_path: "/privacy-policy/",
      help_path: "/help/",
      effects: privacy.deletionEffects()
    });
  }

  if (req.method !== "POST") {
    return methodNotAllowed(res, "GET, POST");
  }
  if (!guardMutation(req, res, runtime.env, ["POST"])) return;

  const body = readJsonBody(req);
  const action = String(body.action || "").toLowerCase();

  if (action === "request_copy") {
    const result = await privacy.createPrivacyRequest(resolved.user.id, "export");
    return json(res, result.status, result.body);
  }
  if (action === "request_correction") {
    const result = await privacy.createPrivacyRequest(resolved.user.id, "rectify");
    return json(res, result.status, result.body);
  }
  if (action === "start_deletion") {
    const result = await privacy.startDeletion(resolved.user.id);
    return json(res, result.status, result.body);
  }
  if (action === "request_deletion_code") {
    const result = await privacy.requestDeletionCode(resolved.user.id);
    // Never send OTP in the HTTP body outside controlled test stubs.
    const bodyOut = Object.assign({}, result.body);
    if (result._testCode && (env.deliveryMode === "stub_ok" || process.env.NODE_ENV === "test")) {
      bodyOut.dev_code = result._testCode;
    }
    return json(res, result.status, bodyOut);
  }
  if (action === "verify_deletion_code") {
    const result = await privacy.verifyDeletionCode(resolved.user.id, body);
    return json(res, result.status, result.body);
  }
  if (action === "confirm_deletion") {
    const result = await privacy.confirmDeletion(resolved.user.id);
    return json(res, result.status, result.body);
  }

  return json(res, 422, {
    ok: false,
    error: "validation",
    fields: ["action"],
    allowed: [
      "request_copy",
      "request_correction",
      "start_deletion",
      "request_deletion_code",
      "verify_deletion_code",
      "confirm_deletion"
    ]
  });
};
