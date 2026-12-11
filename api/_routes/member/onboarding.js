"use strict";

const {
  getRuntime,
  guardPost,
  json,
  readJsonBody,
  sessionTokenFromReq
} = require("../../_lib/runtime");
const { noStore, methodNotAllowed } = require("../../_lib/http");
const { createOnboardingService } = require("../../_lib/onboarding-service");

function serviceFromRuntime(runtime) {
  return createOnboardingService({ store: runtime.store });
}

module.exports = async function handler(req, res) {
  noStore(res);
  const runtime = getRuntime();
  const auth = runtime.auth;
  const onboarding = serviceFromRuntime(runtime);

  const resolved = await auth.resolveSession(sessionTokenFromReq(req));
  if (!resolved.signed_in) {
    const error =
      resolved.reason === "expired"
        ? { ok: false, error: "session_expired", message: "Please sign in again." }
        : { ok: false, error: "unauthorized", message: "Please sign in again." };
    return json(res, 401, error);
  }

  if (req.method === "GET") {
    const status = await onboarding.getStatus(resolved.user.id);
    const lists = onboarding.loadLists();
    return json(res, 200, {
      ok: true,
      onboarding: status,
      interests: onboarding.suggestions.INTERESTS,
      countries: lists.countries,
      timezones: lists.timezones,
      languages: [
        { code: "en", label: "English" },
        { code: "hi", label: "Hindi" }
      ],
      profile: {
        locale: (resolved.profile && resolved.profile.locale) || null,
        country_code: (resolved.profile && resolved.profile.country_code) || null,
        timezone: (resolved.profile && resolved.profile.timezone) || null,
        city: (resolved.profile && resolved.profile.city) || null
      },
      disclaimer: onboarding.suggestions.DISCLAIMER
    });
  }

  if (req.method !== "POST") {
    return methodNotAllowed(res, "GET, POST");
  }

  if (!guardPost(req, res, runtime.env)) return;

  const body = readJsonBody(req);
  const action = String(body.action || "").toLowerCase();

  if (action === "skip") {
    const result = await onboarding.skip(resolved.user.id);
    return json(res, result.status, result.body);
  }

  if (action === "complete") {
    const result = await onboarding.complete(resolved.user.id, {
      interests: body.interests,
      preferences: body.preferences
    });
    return json(res, result.status, result.body);
  }

  return json(res, 422, { ok: false, error: "validation", fields: ["action"] });
};
