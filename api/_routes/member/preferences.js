"use strict";

const {
  getRuntime,
  guardMutation,
  json,
  readJsonBody,
  sessionTokenFromReq
} = require("../../_lib/runtime");
const { noStore, methodNotAllowed } = require("../../_lib/http");
const { createConsentService } = require("../../_lib/consent-service");
const catalog = require("../../_lib/consent-catalog");

module.exports = async function handler(req, res) {
  noStore(res);
  const runtime = getRuntime();
  const { auth, store } = runtime;
  const consents = createConsentService({ store: store });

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
    const preferences = await consents.getPreferences(resolved.user.id);
    return json(res, 200, {
      ok: true,
      preferences: preferences,
      labels: catalog.PREFERENCE_LABELS,
      free_access_note: "Free access never depends on these preferences.",
      service_messages_note:
        "OTP, booking, receipt and service messages are separate from marketing and are not controlled here."
    });
  }

  if (req.method !== "PATCH") {
    return methodNotAllowed(res, "GET, PATCH");
  }
  if (!guardMutation(req, res, runtime.env, ["PATCH"])) return;

  const body = readJsonBody(req);
  const next = body.preferences && typeof body.preferences === "object" ? body.preferences : body;
  const result = await consents.setPreferences(
    resolved.user.id,
    next,
    String(body.source || "account_settings")
  );

  return json(res, 200, {
    ok: true,
    preferences: result.preferences,
    changes: result.changes,
    free_access_note: "Free access never depends on these preferences."
  });
};
