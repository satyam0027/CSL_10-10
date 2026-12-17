/**
 * Vercel rewrite routing for public practice pages.
 * Vercel keeps req.url as the original public address and merges the
 * rewrite destination query into req.query.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { describe, test, beforeEach } from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { createMemoryAuthStore } = require("../../api/_lib/auth-store-memory.js");
const { resetRuntimeForTests } = require("../../api/_lib/runtime.js");
const memberRouter = require("../../api/member/[...path].js");

const env = {
  otpPepper: "guided-practice-route-pepper",
  sessionSecret: "guided-practice-route-session",
  csrfSecret: "guided-practice-route-csrf",
  sessionDays: 30,
  staffSessionHours: 8,
  cookieSecure: false,
  supportEmail: "curesoullife@gmail.com",
  supportUrl: "/contact",
  deliveryMode: "stub_ok",
  isProduction: false,
  emailConfirmRequired: false,
  minPasswordLength: 8,
  authRedirectBase: "https://curesoullife.org",
  siteUrl: "https://curesoullife.org"
};

function mockRes() {
  return {
    statusCode: 200,
    headers: {},
    setHeader(k, v) {
      this.headers[k.toLowerCase()] = v;
    },
    end(body) {
      this.body = body == null ? "" : String(body);
    }
  };
}

function applyRewrites(urlPath) {
  const vercel = JSON.parse(fs.readFileSync(path.join(root, "vercel.json"), "utf8"));
  for (const rule of vercel.rewrites || []) {
    const names = [];
    const pattern = rule.source.replace(/:([A-Za-z_]+)/g, function (_m, n) {
      names.push(n);
      return "([^/]+)";
    });
    const m = new RegExp("^" + pattern + "$").exec(urlPath);
    if (!m) continue;
    let dest = rule.destination;
    names.forEach(function (n, i) {
      dest = dest.replace(":" + n, m[i + 1]);
    });
    return dest;
  }
  return null;
}

function mergedQueryFromDestination(dest) {
  const query = {};
  const parsed = new URL(dest, "https://curesoullife.org");
  parsed.searchParams.forEach(function (value, key) {
    query[key] = value;
  });
  // Preview evidence: Vercel kept the original URL and did not supply
  // query.path=guided-practice. Keep slug/view, drop path, so the catch-all
  // must resolve the public address itself.
  delete query.path;
  return query;
}

function firstQueryValue(raw) {
  if (Array.isArray(raw)) return raw.length ? raw[0] : "";
  return raw == null ? "" : String(raw);
}

async function callVercelRewrite(originalUrl) {
  const dest = applyRewrites(originalUrl);
  assert.ok(dest, "missing rewrite for " + originalUrl);
  const req = {
    method: "GET",
    url: originalUrl,
    query: mergedQueryFromDestination(dest),
    headers: {}
  };
  const res = mockRes();
  await memberRouter(req, res);
  return { dest: dest, req: req, res: res };
}

function assertReachedGuidedPractice(res, label) {
  assert.doesNotMatch(
    String(res.body || ""),
    /Unknown member route/,
    label + " resolved the original URL as the member route name"
  );
  assert.notEqual(res.statusCode, 404, label + " returned dispatcher 404");
}

describe("Vercel rewrite routing for public practice pages", () => {
  beforeEach(async () => {
    const store = createMemoryAuthStore();
    resetRuntimeForTests({ store: store, env: env });
    await store.createPractice({
      slug: "zz-test-practice",
      title: "ZZ Test Practice",
      summary: "Synthetic TEST practice stub.",
      duration_seconds: 60,
      category: "Rest & Sleep",
      language: "en",
      difficulty: "beginner",
      access_level: "open",
      publication_status: "published",
      is_published: true
    });
  });

  const publicAddresses = [
    "/guided-practices",
    "/guided-practices/",
    "/guided-practices/index.html",
    "/guided-practices/zz-test-practice",
    "/guided-practices/zz-test-practice/",
    "/guided-practices/zz-test-practice/index.html",
    "/sitemap.xml"
  ];

  for (const address of publicAddresses) {
    test("Vercel-style rewrite reaches guided-practice for " + address, async () => {
      const { dest, req, res } = await callVercelRewrite(address);
      assert.match(dest, /^\/api\/member\/guided-practice\?/);
      assertReachedGuidedPractice(res, address);
      assert.equal(firstQueryValue(req.query.path), "guided-practice", address + " route name");
      if (address.indexOf("zz-test-practice") !== -1) {
        assert.equal(firstQueryValue(req.query.slug), "zz-test-practice", address + " slug");
        assert.equal(res.statusCode, 200);
        assert.match(res.body, /ZZ Test Practice/);
      } else if (address === "/sitemap.xml") {
        assert.equal(firstQueryValue(req.query.view), "sitemap");
        assert.equal(res.statusCode, 200);
        assert.match(res.headers["content-type"], /xml/);
      } else {
        assert.equal(firstQueryValue(req.query.view), "list");
        assert.equal(res.statusCode, 200);
        assert.match(res.body, /Guided Practices/);
      }
    });
  }

  test("existing /api/member routes still resolve from the API address", async () => {
    const cases = [
      { url: "/api/member/home", query: { path: ["home"] }, expect: 200 },
      { url: "/api/member/practices", query: { path: ["practices"] }, expect: 401 },
      { url: "/api/member/practice-play?slug=zz-test-practice", query: { path: ["practice-play"], slug: "zz-test-practice" }, expect: 401 },
      { url: "/api/member/activity?view=progress", query: { path: ["activity"], view: "progress" }, expect: 401 }
    ];
    for (const item of cases) {
      const res = mockRes();
      await memberRouter(
        { method: "GET", url: item.url, query: item.query, headers: {} },
        res
      );
      assert.doesNotMatch(String(res.body || ""), /Unknown member route/, item.url);
      assert.equal(res.statusCode, item.expect, item.url + " status " + res.statusCode + " body " + res.body);
    }
  });
});
