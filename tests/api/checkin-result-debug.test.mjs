"use strict";

import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { testDebug } = require("../../api/_lib/checkin-debug.js");
const { getAuthEnv } = require("../../api/_lib/env.js");
const { resetRuntimeForTests } = require("../../api/_lib/runtime.js");
const dispatcher = require("../../api/checkin/[...path].js");

const ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const FACTS = {
  reason: "attempt_not_found",
  signedIn: true,
  hasGuestCookie: false,
  attemptFound: false,
  hasScore: false
};

function envFor(appEnv, isProduction) {
  return Object.assign(getAuthEnv(), {
    appEnv: appEnv,
    isProduction: !!isProduction,
    supabaseUrl: "",
    supabaseServiceRoleKey: "",
    sessionSecret: "test-session-secret-0123456789abcdef",
    otpPepper: "test-otp-pepper-0123456789abcdef",
    csrfSecret: "test-csrf-secret-0123456789abcdef"
  });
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
    },
    json: function () {
      return JSON.parse(this.body || "{}");
    }
  };
}

async function call(url, query) {
  const res = fakeRes();
  await dispatcher({ method: "GET", url: url, query: query || {}, headers: {} }, res);
  return res;
}

function captureLogs(fn) {
  const lines = [];
  const orig = console.info;
  console.info = function () {
    lines.push(Array.prototype.slice.call(arguments));
  };
  return Promise.resolve(fn())
    .then(function (value) {
      console.info = orig;
      return { value: value, lines: lines };
    })
    .catch(function (err) {
      console.info = orig;
      throw err;
    });
}

test("debug facts exist only in APP_ENV=test and are yes/no only", () => {
  const d = testDebug(envFor("test", false), FACTS);
  assert.deepEqual(Object.keys(d).sort(), [
    "attemptFound",
    "hasGuestCookie",
    "hasScore",
    "reason",
    "signedIn"
  ]);
  assert.equal(d.reason, "attempt_not_found");
  assert.equal(typeof d.signedIn, "boolean");
  assert.equal(testDebug(envFor("production", true), FACTS), undefined);
  assert.equal(testDebug(envFor("test", true), FACTS), undefined, "production flag wins");
  assert.equal(testDebug(envFor("development", false), FACTS), undefined);
});

test("test env: result refusal carries reason + facts and is logged with the same reason", async () => {
  resetRuntimeForTests({ env: envFor("test", false) });
  const { value: res, lines } = await captureLogs(function () {
    return call("/api/checkin/result/" + ID);
  });
  assert.equal(res.statusCode, 503);
  const body = res.json();
  assert.equal(body.debug.reason, "service_unavailable");
  assert.equal(body.debug.signedIn, false);
  assert.equal(body.debug.hasGuestCookie, false);
  assert.equal(JSON.stringify(body).includes(ID), false, "no ids in the response");
  const logged = lines.find(function (l) {
    return l[1] === "checkin_result_denied";
  });
  assert.ok(logged, "checkin_result_denied was logged");
  assert.equal(logged[2].reason, "service_unavailable");
  assert.equal(JSON.stringify(logged).includes(ID), false, "no ids in the log");
});

test("production env: the same refusal has NO debug line, but is still logged", async () => {
  resetRuntimeForTests({ env: envFor("production", true) });
  const { value: res, lines } = await captureLogs(function () {
    return call("/api/checkin/result/" + ID);
  });
  assert.equal(res.statusCode, 503);
  assert.equal("debug" in res.json(), false);
  assert.ok(
    lines.some(function (l) {
      return l[1] === "checkin_result_denied" && l[2].reason === "service_unavailable";
    })
  );
});

test("unmatched result route returns 404 with a reason and logs it", async () => {
  resetRuntimeForTests({ env: envFor("test", false) });
  const { value: res, lines } = await captureLogs(function () {
    return call("/api/checkin/result/" + ID + "/extra");
  });
  assert.equal(res.statusCode, 404);
  assert.equal(res.json().debug.reason, "route_too_many_segments");
  assert.ok(
    lines.some(function (l) {
      return l[1] === "checkin_result_denied" && l[2].reason === "route_too_many_segments";
    })
  );

  resetRuntimeForTests({ env: envFor("production", true) });
  const prod = await call("/api/checkin/result/" + ID + "/extra");
  assert.equal(prod.statusCode, 404);
  assert.equal("debug" in prod.json(), false);
});

test("the result id is taken from the real URL even if the platform query is odd", async () => {
  resetRuntimeForTests({ env: envFor("test", false) });
  // Wrong query.path must not send the request to the wrong place.
  const odd = await call("/api/checkin/result/" + ID, { path: "something-else" });
  assert.equal(odd.json().debug.reason, "service_unavailable", "reached the result route");

  // Query-only (URL is the function file name) still works as the fallback.
  const fallback = await call("/api/checkin/[...path]", { path: ["result", ID] });
  assert.equal(fallback.json().debug.reason, "service_unavailable");

  // Trailing slash is fine.
  const slash = await call("/api/checkin/result/" + ID + "/");
  assert.equal(slash.json().debug.reason, "service_unavailable");
});
