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
    const state = await consents.latestConsentState(resolved.user.id);
    const preferences = await consents.getPreferences(resolved.user.id);
    return json(res, 200, {
      ok: true,
      preferences: preferences,
      events: state.events.map(function (e) {
        return {
          id: e.id,
          consent_type: e.consent_type,
          action: e.action,
          occurred_at: e.occurred_at,
          notice_version: e.notice_version,
          source: e.source,
          display_id: resolved.user.display_id
        };
      }),
      reserved_consent_types: catalog.RESERVED_CONSENT_TYPES.map(function (type) {
        return { type: type, label: catalog.RESERVED_LABELS[type], status: "reserved" };
      }),
      history_note: "Every consent change is stored. History is never overwritten."
    });
  }

  if (req.method !== "POST") {
    return methodNotAllowed(res, "GET, POST");
  }
  if (!guardMutation(req, res, runtime.env, ["POST"])) return;

  const body = readJsonBody(req);
  const result = await consents.recordConsentChange(resolved.user.id, {
    consent_type: body.consent_type || body.type,
    action: body.action,
    notice_version: body.notice_version,
    source: body.source || "account_settings"
  });
  return json(res, result.status, result.body);
};
