"use strict";

/**
 * Part 6 Step 5 — secure practice playback.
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
const { resetRuntimeForTests, SESSION_COOKIE } = require("../../api/_lib/runtime.js");
const { issueCsrf, CSRF_COOKIE, CSRF_HEADER } = require("../../api/_lib/csrf.js");
const { createRateLimiter } = require("../../api/_lib/rate-limit.js");
const { createRefreshLimiters } = require("../../api/_lib/practice-play-service.js");
const { createActivityService } = require("../../api/_lib/activity-service.js");
const storage = require("../../api/_lib/practice-media-storage.js");
const memberRouter = require("../../api/member/[...path].js");
const player = require("../../js/practice-player.js");

const UA = "Mozilla/5.0 PracticePlayTest";
const DEVICE = "d_practiceplay01";
const STREAM_KEY = "practices/play-test/v1/stream.mp3";

const env = {
  otpPepper: "practice-play-pepper",
  sessionSecret: "practice-play-session",
  csrfSecret: "practice-play-csrf",
  sessionDays: 30,
  staffSessionHours: 8,
  cookieSecure: false,
  supportEmail: "curesoullife@gmail.com",
  supportUrl: "/contact",
  deliveryMode: "stub_ok",
  isProduction: false,
  emailConfirmRequired: false,
  minPasswordLength: 8
};

function mockRes() {
  return {
    statusCode: 200,
    headers: {},
    setHeader(k, v) {
      this.headers[k.toLowerCase()] = v;
    },
    end(body) {
      this.body = body;
    }
  };
}

function parseBody(res) {
  return JSON.parse(res.body || "{}");
}

function listVercelFunctions(dir, acc) {
  const out = acc || [];
  for (const name of fs.readdirSync(dir)) {
    if (name === "_lib" || name === "_routes") continue;
    const full = path.join(dir, name);
    const stat = fs.statSync(full);
    if (stat.isDirectory()) listVercelFunctions(full, out);
    else if (name.endsWith(".js")) out.push(path.relative(root, full).replace(/\\/g, "/"));
  }
  return out;
}

async function seedPractice(store, fields) {
  const row = await store.createPractice({
    slug: fields.slug,
    title: fields.title || fields.slug,
    duration_seconds: fields.duration_seconds || 100,
    category: fields.category || "Rest",
    access_level: fields.access_level || "open",
    preparation: "Sit comfortably.",
    precautions: "Stop if you feel unwell.",
    publication_status: "draft",
    is_published: false
  });
  if (fields.withMedia !== false) {
    await store.upsertPracticeMedia({
      practice_id: row.id,
      streaming_file_key: STREAM_KEY,
      master_file_key: "masters/" + row.id + "/v1/master.wav",
      rights_confirmed: true,
      approved_by: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
    });
  }
  if (fields.publication_status && fields.publication_status !== "draft") {
    await store.updatePractice(row.id, {
      publication_status: fields.publication_status,
      is_published: fields.publication_status === "published"
    });
  }
  return store.getPracticeBySlug(fields.slug);
}

describe("practice play API", () => {
  let store;
  let lastCode;
  let sessionToken;
  let csrf;
  let userId;
  let signCount;

  beforeEach(async () => {
    store = createMemoryAuthStore();
    lastCode = "";
    signCount = 0;
    store._moduleStatus = new Map([
      [
        "practice_completion",
        {
          module_key: "practice_completion",
          status: "available",
          metadata: { completion_percent: 90 }
        }
      ]
    ]);
    await seedPractice(store, {
      slug: "published-rest",
      title: "Published Rest",
      publication_status: "published",
      duration_seconds: 100
    });
    await seedPractice(store, { slug: "draft-rest", publication_status: "draft" });
    await seedPractice(store, { slug: "unpublished-rest", publication_status: "unpublished" });
    await seedPractice(store, { slug: "archived-rest", publication_status: "archived" });

    const runtime = resetRuntimeForTests({
      env,
      store,
      skipProductionAssert: true,
      ipLimiter: createRateLimiter({ windowMs: 60000, max: 200 }),
      accountLimiter: createRateLimiter({ windowMs: 60000, max: 200 }),
      apiLimiter: createRateLimiter({ windowMs: 60000, max: 400 }),
      playRefreshLimiters: createRefreshLimiters(),
      createPracticeSignedUrl: async (_key, seconds) => {
        signCount += 1;
        return {
          url: "https://example.test/listen/" + signCount,
          expires_in: seconds
        };
      },
      deliverOtp: async (payload) => {
        lastCode = payload.code;
        return { ok: true };
      },
      randomDigits: () => "424242"
    });

    const email = "play.member@curesoullife.test";
    const start = await runtime.auth.requestCode({ email, intent: "register", ip: "1.1.1.1" });
    await runtime.auth.verifyCode({
      email,
      intent: "register",
      code: lastCode,
      challenge_id: start.body.challenge_id,
      display_name: "Play Member",
      ip: "1.1.1.1",
      userAgent: UA,
      clientDeviceId: DEVICE
    });
    userId = (await store.findVerifiedContactByEmail(email)).user_id;
    const login = await runtime.auth.requestCode({ email, intent: "login", ip: "1.1.1.1" });
    const verified = await runtime.auth.verifyCode({
      email,
      intent: "login",
      code: lastCode,
      challenge_id: login.body.challenge_id,
      ip: "1.1.1.1",
      userAgent: UA,
      clientDeviceId: DEVICE
    });
    sessionToken = verified.sessionToken;
    csrf = issueCsrf(env.csrfSecret);
  });

  function memberHeaders(extra) {
    return Object.assign(
      {
        cookie:
          SESSION_COOKIE +
          "=" +
          sessionToken +
          "; " +
          CSRF_COOKIE +
          "=" +
          encodeURIComponent(csrf),
        "user-agent": UA,
        "x-csl-device-id": DEVICE,
        [CSRF_HEADER]: csrf
      },
      extra || {}
    );
  }

  async function call(req) {
    const res = mockRes();
    await memberRouter(req, res);
    return res;
  }

  test("guest gets 401", async () => {
    const res = await call({
      method: "GET",
      url: "/api/member/practice-play?slug=published-rest",
      query: { path: ["practice-play"], slug: "published-rest" },
      headers: { "user-agent": UA, "x-csl-device-id": DEVICE }
    });
    assert.equal(res.statusCode, 401);
    assert.equal(parseBody(res).error, "unauthorized");
  });

  test("member gets a working link for a published practice with a streaming file", async () => {
    const res = await call({
      method: "GET",
      url: "/api/member/practice-play?slug=published-rest",
      query: { path: ["practice-play"], slug: "published-rest" },
      headers: memberHeaders()
    });
    assert.equal(res.statusCode, 200, res.body);
    const body = parseBody(res);
    assert.equal(body.ok, true);
    assert.equal(body.play_url, "https://example.test/listen/1");
    assert.equal(body.duration_seconds, 100);
    assert.equal(typeof body.resume_position_seconds, "number");
    assert.equal(body.expires_in, storage.playbackSignedTtl(100));
    assert.ok(body.expires_in >= 2 * 60 * 60);
    assert.ok(body.expires_in <= 6 * 60 * 60);
    assert.equal(res.headers["cache-control"], "no-store");
  });

  test("draft, unpublished, archived and unknown slugs all return the same 404", async () => {
    const slugs = ["draft-rest", "unpublished-rest", "archived-rest", "missing-rest"];
    const bodies = [];
    for (const slug of slugs) {
      const res = await call({
        method: "GET",
        url: "/api/member/practice-play?slug=" + slug,
        query: { path: ["practice-play"], slug: slug },
        headers: memberHeaders()
      });
      assert.equal(res.statusCode, 404, slug + " " + res.body);
      bodies.push(parseBody(res));
    }
    bodies.forEach(function (body) {
      assert.equal(body.error, "not_found");
      assert.equal(body.message, bodies[0].message);
    });
  });

  test("response has no storage key, bucket name or master file reference", async () => {
    const res = await call({
      method: "GET",
      url: "/api/member/practice-play?slug=published-rest",
      query: { path: ["practice-play"], slug: "published-rest" },
      headers: memberHeaders()
    });
    const raw = String(res.body || "");
    assert.doesNotMatch(raw, /streaming_file_key|master_file_key|practice-audio-stream|practice-audio-masters/);
    assert.doesNotMatch(raw, new RegExp(STREAM_KEY.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    const body = parseBody(res);
    assert.equal(body.streaming_file_key, undefined);
    assert.equal(body.bucket, undefined);
    assert.equal(body.master_file_key, undefined);
  });

  test("refresh works and is rate limited", async () => {
    const first = await call({
      method: "POST",
      url: "/api/member/practice-play",
      query: { path: ["practice-play"] },
      headers: memberHeaders({ "content-type": "application/json" }),
      body: { action: "refresh", slug: "published-rest" }
    });
    assert.equal(first.statusCode, 200, first.body);
    assert.equal(parseBody(first).play_url, "https://example.test/listen/1");

    let limited = null;
    for (let i = 0; i < 4; i += 1) {
      const res = await call({
        method: "POST",
        url: "/api/member/practice-play",
        query: { path: ["practice-play"] },
        headers: memberHeaders({ "content-type": "application/json" }),
        body: { action: "refresh", slug: "published-rest" }
      });
      if (res.statusCode === 429) limited = res;
    }
    assert.ok(limited, "expected a refresh rate limit");
    assert.equal(parseBody(limited).error, "rate_limited");
  });

  test("analytics rows have no user id", async () => {
    await call({
      method: "GET",
      url: "/api/member/practice-play?slug=published-rest",
      query: { path: ["practice-play"], slug: "published-rest" },
      headers: memberHeaders()
    });
    const eventRes = await call({
      method: "POST",
      url: "/api/member/practice-play",
      query: { path: ["practice-play"] },
      headers: memberHeaders({ "content-type": "application/json" }),
      body: { action: "event", slug: "published-rest", event_name: "practice_play" }
    });
    assert.equal(eventRes.statusCode, 200, eventRes.body);
    const rows = await store.listPracticeAnalyticsEvents();
    assert.ok(rows.length >= 2);
    rows.forEach(function (row) {
      assert.equal(row.user_id, undefined);
      assert.equal(row.search_text, undefined);
      assert.match(row.anon_id, /^[a-f0-9]{32}$/);
      assert.notEqual(row.anon_id, userId);
      assert.ok(
        ["practice_open", "practice_play", "practice_pause", "practice_complete"].indexOf(row.event_name) !==
          -1
      );
    });
  });

  test("seeking to the end does not complete; 90 percent real listening does", async () => {
    const activity = createActivityService({ store: store });
    const seek = await activity.savePosition(userId, {
      subject_kind: "practice",
      subject_key: "published-rest",
      position_seconds: 100,
      playback_delta_seconds: 0,
      session_id: "seek-end"
    });
    assert.equal(seek.body.progress.completed, false);
    assert.equal(seek.body.completed_now, false);

    const under = await activity.savePosition(userId, {
      subject_kind: "practice",
      subject_key: "published-rest",
      position_seconds: 89,
      playback_delta_seconds: 89,
      session_id: "listen"
    });
    assert.equal(under.body.progress.completed, false);

    const done = await activity.savePosition(userId, {
      subject_kind: "practice",
      subject_key: "published-rest",
      position_seconds: 95,
      playback_delta_seconds: 6,
      session_id: "listen"
    });
    assert.equal(done.body.completed_now, true);
    assert.equal(done.body.progress.completed, true);
    assert.equal(done.body.completion_percent, 90);
  });

  test("player counts listened time from playback, not from seeking", () => {
    assert.equal(player.countRealPlaybackDelta(10, 11, false, true), 1);
    assert.equal(player.countRealPlaybackDelta(10, 100, true, true), 0);
    assert.equal(player.countRealPlaybackDelta(10, 100, false, false), 0);
    assert.equal(player.countRealPlaybackDelta(10, 40, false, true), 0);
  });

  test("routing test for /api/member/practice-play and function count stays 12 or fewer", async () => {
    const routerSrc = fs.readFileSync(path.join(root, "api/member/[...path].js"), "utf8");
    assert.match(routerSrc, /"practice-play":\s*require/);
    const vercel = fs.readFileSync(path.join(root, "vercel.json"), "utf8");
    assert.doesNotMatch(vercel, /\/api\/member\/practice-play\/:/);

    const unknown = await call({
      method: "GET",
      url: "/api/member/practice-play/extra",
      query: { path: ["practice-play", "extra"] },
      headers: memberHeaders()
    });
    assert.equal(unknown.statusCode, 404);

    const functions = listVercelFunctions(path.join(root, "api"));
    assert.ok(functions.length <= 12, functions.join(", "));
    assert.equal(functions.indexOf("api/member/[...path].js") !== -1, true);
  });

  test("player page has no public audio URL, preload none, and no autoplay", () => {
    const html = fs.readFileSync(path.join(root, "app/practices/player/index.html"), "utf8");
    const js = fs.readFileSync(path.join(root, "js/practice-player.js"), "utf8");
    assert.match(html, /preload="none"/);
    assert.doesNotMatch(html, /autoplay/);
    assert.doesNotMatch(html, /<audio[^>]+src=/);
    assert.doesNotMatch(js, /https?:\/\/[^"' ]+\.(mp3|m4a|wav|ogg)/i);
    assert.doesNotMatch(html, /practice-audio-stream|practice-audio-masters/);
    assert.ok(fs.existsSync(path.join(root, "app/practices/player/index.html")));
  });
});
