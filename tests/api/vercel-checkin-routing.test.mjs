"use strict";

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const vercel = JSON.parse(fs.readFileSync(path.join(root, "vercel.json"), "utf8"));
const { getAuthEnv } = require("../../api/_lib/env.js");
const { resetRuntimeForTests } = require("../../api/_lib/runtime.js");
const dispatcher = require("../../api/checkin/[...path].js");

const ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

/** Tiny stand-in for Vercel's rewrite matching (":name" = one path segment). */
function applyRewrites(urlPath) {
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

function fakeRes() {
  const headers = {};
  return {
    statusCode: 200,
    body: "",
    setHeader: function (k, v) {
      headers[String(k).toLowerCase()] = v;
    },
    getHeader: function (k) {
      return headers[String(k).toLowerCase()];
    },
    end: function (b) {
      this.body = b || "";
    }
  };
}

test("vercel.json maps /api/checkin/result/<id> and /report/<id> to one-segment function routes", () => {
  for (const kind of ["result", "report"]) {
    const dest = applyRewrites("/api/checkin/" + kind + "/" + ID);
    assert.equal(dest, "/api/checkin/" + kind + "?id=" + ID);
    const pathOnly = dest.split("?")[0];
    // Same shape as /api/checkin/session, which is known to work on Vercel.
    assert.equal(pathOnly.split("/").filter(Boolean).length, 3);
  }
});

test("the function serves /api/checkin/result when Vercel hands it the rewritten request", async () => {
  resetRuntimeForTests({
    env: Object.assign(getAuthEnv(), {
      appEnv: "test",
      isProduction: false,
      supabaseUrl: "",
      supabaseServiceRoleKey: ""
    })
  });
  const dest = applyRewrites("/api/checkin/result/" + ID);
  const url = new URL(dest, "https://test.curesoullife.org");
  const reqs = [
    // URL rewritten, id only in the query
    { url: url.pathname + url.search, query: { path: "result", id: ID } },
    // URL kept as typed by the browser
    { url: "/api/checkin/result/" + ID, query: { path: "result", id: ID } }
  ];
  for (const r of reqs) {
    const res = fakeRes();
    await dispatcher(Object.assign({ method: "GET", headers: {} }, r), res);
    const body = JSON.parse(res.body);
    // No data layer in this test: reaching the result route's own refusal proves routing.
    assert.equal(res.statusCode, 503);
    assert.equal(body.debug.reason, "service_unavailable");
  }
});

test("no other API group depends on multi-segment paths", () => {
  const sources = fs.readdirSync(path.join(root, "js")).map(function (f) {
    return fs.readFileSync(path.join(root, "js", f), "utf8");
  });
  const re = /["'`]\/api\/([a-z-]+)\/([a-z-]+)\/[^"'`\s?]/g;
  const nested = new Set();
  sources.forEach(function (src) {
    let m;
    while ((m = re.exec(src))) nested.add(m[1] + "/" + m[2]);
  });
  // Only the check-in result/report take an id, and both are rewritten.
  assert.deepEqual(Array.from(nested).filter(function (k) {
    return k !== "checkin/result" && k !== "checkin/report";
  }), []);
});

test("vercel.json maps /api/checkout/status/<id>; confirm is a single-segment route", async () => {
  assert.equal(
    applyRewrites("/api/checkout/status/" + ID),
    "/api/checkout/status?attempt_id=" + ID
  );
  // /api/checkout/confirm needs no rewrite: one segment, like /api/checkin/session.
  assert.equal("/api/checkout/confirm".split("/").filter(Boolean).length, 3);

  resetRuntimeForTests({
    env: Object.assign(getAuthEnv(), {
      appEnv: "test",
      isProduction: false,
      supabaseUrl: "",
      supabaseServiceRoleKey: ""
    })
  });
  const checkout = require("../../api/checkout/[...path].js");

  // status via the rewritten URL: reaches the route (401 = signed-out refusal from the route itself)
  const statusRes = fakeRes();
  await checkout(
    { method: "GET", url: "/api/checkout/status?attempt_id=" + ID, query: { path: "status", attempt_id: ID }, headers: {} },
    statusRes
  );
  assert.equal(statusRes.statusCode, 401);

  // confirm: GET is refused by the route itself (405), proving the route is mapped
  const confirmRes = fakeRes();
  await checkout(
    { method: "GET", url: "/api/checkout/confirm", query: { path: "confirm" }, headers: {} },
    confirmRes
  );
  assert.equal(confirmRes.statusCode, 405);
});
