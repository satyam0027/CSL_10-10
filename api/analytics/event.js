"use strict";

const {
  getRuntime,
  json,
  readJsonBody,
  sessionTokenFromReq,
  sessionOptsFromReq,
  hitApiRateLimit
} = require("../_lib/runtime");
const { noStore, methodNotAllowed, bodyTooLarge } = require("../_lib/http");
const { createAnalyticsService } = require("../_lib/analytics-service");

/**
 * First-party analytics ingest. Accepts label-only properties.
 * Identity from session when present — never trust a member id from the body.
 * No CSRF for beacon-style POST of non-PII labels; still no-store.
 */
module.exports = async function handler(req, res) {
  noStore(res);
  if (req.method !== "POST") {
    return methodNotAllowed(res, "POST");
  }
  if (bodyTooLarge(req)) {
    return json(res, 413, { ok: false, error: "too_large" });
  }

  const runtime = getRuntime();
  const { auth, store } = runtime;
  if (!hitApiRateLimit(req, res, runtime)) return;
  const service = createAnalyticsService({ store: store });
  const body = readJsonBody(req);

  let userId = null;
  try {
    const resolved = await auth.resolveSession(
      sessionTokenFromReq(req),
      Object.assign({}, sessionOptsFromReq(req), { renew: false, checkDevice: false })
    );
    if (resolved.signed_in) userId = resolved.user.id;
  } catch (_err) {
    userId = null;
  }

  // Anonymous general funnel labels may be stored lightly; prefer signed-in for retention.
  const result = await service.recordEvent({
    user_id: userId,
    event_name: body.event_name,
    event_group: body.event_group,
    path: body.path,
    channel_key: body.channel_key,
    properties: body.properties
  });
  return json(res, result.status, result.body);
};
