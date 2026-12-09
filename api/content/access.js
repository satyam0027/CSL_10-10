"use strict";

const { getRuntime, json, sessionTokenFromReq, readJsonBody } = require("../_lib/runtime");
const { noStore, methodNotAllowed, bodyTooLarge } = require("../_lib/http");
const { access, catalog } = require("../_lib/access");
const { buildMemberAccessContext } = require("../_lib/member-access-context");

async function memberFromSession(runtime, req) {
  const resolved = await runtime.auth.resolveSession(sessionTokenFromReq(req));
  if (!resolved.signed_in) return null;
  return buildMemberAccessContext(runtime.store, resolved.user);
}

module.exports = async function handler(req, res) {
  noStore(res);
  if (req.method !== "GET" && req.method !== "POST") {
    return methodNotAllowed(res, "GET, POST");
  }
  if (req.method === "POST" && bodyTooLarge(req)) {
    return json(res, 413, { ok: false, error: "too_large" });
  }

  const runtime = getRuntime();
  const member = await memberFromSession(runtime, req);

  let contentId = "";
  if (req.method === "GET") {
    const url = new URL(req.url || "/", "https://curesoullife.org");
    contentId = String(url.searchParams.get("id") || "").trim();
  } else {
    const body = readJsonBody(req);
    contentId = String(body.id || body.content_id || "").trim();
  }

  if (!contentId) {
    return json(res, 422, { ok: false, error: "validation", fields: ["id"] });
  }

  const item = catalog.getById(contentId);
  const decision = access(member, item || contentId);

  return json(res, 200, {
    ok: true,
    signed_in: !!member,
    content: item
      ? {
          id: item.id,
          title: item.title || null,
          access_level: item.access_level,
          slug: item.slug || null,
          published: item.published === true,
          playable: item.id.indexOf("practice:") === 0 ? catalog.isPlayable(item) : null
        }
      : null,
    access: decision
  });
};
