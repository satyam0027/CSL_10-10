import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { createCatchAllDispatcher, segmentsFromReq } = require("../../api/_lib/dispatch-route.js");
const authRouter = require("../../api/auth/[...path].js");
const memberRouter = require("../../api/member/[...path].js");
const adminRouter = require("../../api/admin/[...path].js");
const checkoutRouter = require("../../api/checkout/[...path].js");

test("segmentsFromReq reads Vercel query.path array", () => {
  assert.deepEqual(segmentsFromReq({ query: { path: ["sign-in"] } }, "path"), ["sign-in"]);
  assert.deepEqual(segmentsFromReq({ url: "/api/auth/me" }, "path"), ["me"]);
});

test("unknown auth route returns 404 with allowed list", async () => {
  const res = {
    statusCode: 200,
    headers: {},
    setHeader(k, v) {
      this.headers[k.toLowerCase()] = v;
    },
    end(body) {
      this.body = body;
    }
  };
  await authRouter({ method: "GET", query: { path: ["nope"] }, url: "/api/auth/nope" }, res);
  assert.equal(res.statusCode, 404);
  const body = JSON.parse(res.body);
  assert.equal(body.error, "not_found");
  assert.ok(body.allowed.includes("sign-in"));
});

test("grouped routers load", () => {
  assert.equal(typeof authRouter, "function");
  assert.equal(typeof memberRouter, "function");
  assert.equal(typeof adminRouter, "function");
  assert.equal(typeof checkoutRouter, "function");
  assert.equal(typeof createCatchAllDispatcher, "function");
  assert.ok(checkoutRouter.config && checkoutRouter.config.api.bodyParser === false);
});
