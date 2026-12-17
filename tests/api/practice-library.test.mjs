/**
 * Part 6 Step 7 — member practice library API.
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
const { PUBLIC_KEYS, LIST_LIMIT } = require("../../api/_lib/practice-library-service.js");
const memberRouter = require("../../api/member/[...path].js");

const UA = "Mozilla/5.0 PracticeLibraryTest";
const DEVICE = "d_practicelibrary01";
const STREAM_KEY = "practices/library-test/v1/stream.mp3";

const env = {
  otpPepper: "practice-library-pepper",
  sessionSecret: "practice-library-session",
  csrfSecret: "practice-library-csrf",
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
    summary: fields.summary || "A short rest practice.",
    duration_seconds: fields.duration_seconds || 600,
    category: fields.category || "Rest",
    language: fields.language || "en",
    difficulty: fields.difficulty || "beginner",
    access_level: fields.access_level || "open",
    publication_status: "draft",
    is_published: false
  });
  await store.upsertPracticeMedia({
    practice_id: row.id,
    streaming_file_key: STREAM_KEY,
    master_file_key: "masters/" + row.id + "/v1/master.wav",
    rights_confirmed: true,
    approved_by: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
  });
  if (fields.publication_status && fields.publication_status !== "draft") {
    await store.updatePractice(row.id, {
      publication_status: fields.publication_status,
      is_published: fields.publication_status === "published"
    });
  }
  return store.getPracticeBySlug(fields.slug);
}

describe("practice library API", () => {
  let store;
  let lastCode;
  let sessionToken;
  let csrf;
  let userId;

  beforeEach(async () => {
    store = createMemoryAuthStore();
    lastCode = "";
    await seedPractice(store, {
      slug: "published-rest",
      title: "Published Rest",
      summary: "Calm breathing for rest.",
      publication_status: "published",
      duration_seconds: 480,
      category: "Rest",
      language: "en",
      difficulty: "beginner",
      access_level: "open"
    });
    await seedPractice(store, {
      slug: "published-member",
      title: "Member Grounding",
      summary: "A free member grounding practice.",
      publication_status: "published",
      duration_seconds: 900,
      category: "Grounding",
      language: "hi",
      difficulty: "intermediate",
      access_level: "free_member"
    });
    await seedPractice(store, {
      slug: "paid-daily",
      title: "Daily Only",
      publication_status: "published",
      access_level: "daily_member"
    });
    await seedPractice(store, { slug: "draft-rest", publication_status: "draft" });
    await seedPractice(store, { slug: "review-rest", publication_status: "review" });
    await seedPractice(store, { slug: "unpublished-rest", publication_status: "unpublished" });
    await seedPractice(store, { slug: "archived-rest", publication_status: "archived" });

    resetRuntimeForTests({
      env,
      store,
      skipProductionAssert: true,
      ipLimiter: createRateLimiter({ windowMs: 60000, max: 200 }),
      accountLimiter: createRateLimiter({ windowMs: 60000, max: 200 }),
      apiLimiter: createRateLimiter({ windowMs: 60000, max: 400 }),
      deliverOtp: async (payload) => {
        lastCode = payload.code;
        return { ok: true };
      },
      randomDigits: () => "424242"
    });

    const email = "library.member@curesoullife.test";
    const runtime = require("../../api/_lib/runtime.js").getRuntime();
    const start = await runtime.auth.requestCode({ email, intent: "register", ip: "1.1.1.1" });
    await runtime.auth.verifyCode({
      email,
      intent: "register",
      code: lastCode,
      challenge_id: start.body.challenge_id,
      display_name: "Library Member",
      ip: "1.1.1.1",
      userAgent: UA,
      clientDeviceId: DEVICE
    });
    userId = (await store.findVerifiedContactByEmail(email)).user_id;
    const published = await store.getPracticeBySlug("published-rest");
    await store.upsertSavedItem({
      user_id: userId,
      item_kind: "practice",
      item_id: published.id,
      item_key: published.slug
    });
    await store.upsertContentProgress(userId, {
      content_kind: "practice",
      content_key: published.slug,
      content_id: published.id,
      position_seconds: 120,
      playback_seconds: 120,
      progress_pct: 25,
      completed: false
    });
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
      url: "/api/member/practices",
      query: { path: ["practices"] },
      headers: { "user-agent": UA, "x-csl-device-id": DEVICE }
    });
    assert.equal(res.statusCode, 401);
  });

  test("lists only published practices the member may access", async () => {
    const res = await call({
      method: "GET",
      url: "/api/member/practices?q=should-not-be-used",
      query: { path: ["practices"], q: "should-not-be-used" },
      headers: memberHeaders()
    });
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(res.headers["cache-control"], "no-store");
    const body = parseBody(res);
    const slugs = body.practices.map((row) => row.slug).sort();
    assert.deepEqual(slugs, ["published-member", "published-rest"]);
    const rest = body.practices.find((row) => row.slug === "published-rest");
    assert.equal(rest.title, "Published Rest");
    assert.equal(rest.description, "Calm breathing for rest.");
    assert.equal(rest.duration_seconds, 480);
    assert.equal(rest.category, "Rest");
    assert.equal(rest.difficulty, "beginner");
    assert.equal(rest.language, "en");
    assert.equal(rest.saved, true);
    assert.equal(rest.progress_percent, 25);
    assert.equal(rest.access_level, "open");
    assert.equal(typeof rest.id, "string");
    const memberRow = body.practices.find((row) => row.slug === "published-member");
    assert.equal(memberRow.saved, false);
    assert.equal(memberRow.progress_percent, null);
    body.practices.forEach((row) => {
      assert.deepEqual(Object.keys(row).sort(), PUBLIC_KEYS.slice().sort());
    });
    const raw = JSON.stringify(body);
    assert.doesNotMatch(
      raw,
      /stream\.mp3|masters\/|streaming_file_key|master_file_key|cover_image_key|transcript_key|bucket|practice-audio|rights_note|rights_confirmed|reviewed_at|approved_by|reviewer/i
    );
    assert.doesNotMatch(raw, /draft-rest|review-rest|unpublished-rest|archived-rest|paid-daily/);
    assert.doesNotMatch(raw, /should-not-be-used/);
    assert.equal(LIST_LIMIT, 200);
    const supabaseSrc = fs.readFileSync(path.join(root, "api/_lib/auth-store-supabase.js"), "utf8");
    assert.match(
      supabaseSrc,
      /async listPublishedLibraryPractices[\s\S]*?\.eq\("publication_status", "published"\)[\s\S]*?\.limit\(limit \|\| 200\)/
    );
    const serviceSrc = fs.readFileSync(path.join(root, "api/_lib/practice-library-service.js"), "utf8");
    assert.doesNotMatch(serviceSrc, /listPracticesAdmin/);
    assert.match(serviceSrc, /listPublishedLibraryPractices\(LIST_LIMIT\)/);
  });

  test("saved flag and progress come only from the signed-in member", async () => {
    const otherEmail = "library.other@curesoullife.test";
    const runtime = require("../../api/_lib/runtime.js").getRuntime();
    const start = await runtime.auth.requestCode({ email: otherEmail, intent: "register", ip: "1.1.1.1" });
    await runtime.auth.verifyCode({
      email: otherEmail,
      intent: "register",
      code: lastCode,
      challenge_id: start.body.challenge_id,
      display_name: "Other Member",
      ip: "1.1.1.1",
      userAgent: UA,
      clientDeviceId: DEVICE
    });
    const otherId = (await store.findVerifiedContactByEmail(otherEmail)).user_id;
    const published = await store.getPracticeBySlug("published-member");
    await store.upsertSavedItem({
      user_id: otherId,
      item_kind: "practice",
      item_id: published.id,
      item_key: published.slug
    });
    await store.upsertContentProgress(otherId, {
      content_kind: "practice",
      content_key: published.slug,
      content_id: published.id,
      position_seconds: 300,
      playback_seconds: 300,
      progress_pct: 80,
      completed: false
    });

    const mine = await call({
      method: "GET",
      url: "/api/member/practices?user_id=" + encodeURIComponent(otherId),
      query: { path: ["practices"], user_id: otherId },
      headers: memberHeaders()
    });
    assert.equal(mine.statusCode, 200, mine.body);
    const mineBody = parseBody(mine);
    const rest = mineBody.practices.find((row) => row.slug === "published-rest");
    const memberPractice = mineBody.practices.find((row) => row.slug === "published-member");
    assert.equal(rest.saved, true);
    assert.equal(rest.progress_percent, 25);
    assert.equal(memberPractice.saved, false);
    assert.equal(memberPractice.progress_percent, null);
    assert.doesNotMatch(JSON.stringify(mineBody), new RegExp(otherId));

    const login = await runtime.auth.requestCode({ email: otherEmail, intent: "login", ip: "1.1.1.1" });
    const verified = await runtime.auth.verifyCode({
      email: otherEmail,
      intent: "login",
      code: lastCode,
      challenge_id: login.body.challenge_id,
      ip: "1.1.1.1",
      userAgent: UA,
      clientDeviceId: DEVICE
    });
    const otherRes = await call({
      method: "GET",
      url: "/api/member/practices",
      query: { path: ["practices"] },
      headers: {
        cookie:
          SESSION_COOKIE +
          "=" +
          verified.sessionToken +
          "; " +
          CSRF_COOKIE +
          "=" +
          encodeURIComponent(csrf),
        "user-agent": UA,
        "x-csl-device-id": DEVICE,
        [CSRF_HEADER]: csrf
      }
    });
    assert.equal(otherRes.statusCode, 200, otherRes.body);
    const otherBody = parseBody(otherRes);
    const otherRest = otherBody.practices.find((row) => row.slug === "published-rest");
    const otherMember = otherBody.practices.find((row) => row.slug === "published-member");
    assert.equal(otherRest.saved, false);
    assert.equal(otherRest.progress_percent, null);
    assert.equal(otherMember.saved, true);
    assert.equal(otherMember.progress_percent, 80);
  });

  test("routing test for /api/member/practices and function count stays 9", async () => {
    const routerSrc = fs.readFileSync(path.join(root, "api/member/[...path].js"), "utf8");
    assert.match(routerSrc, /practices:\s*require/);
    const vercel = fs.readFileSync(path.join(root, "vercel.json"), "utf8");
    assert.doesNotMatch(vercel, /\/api\/member\/practices/);

    const unknown = await call({
      method: "GET",
      url: "/api/member/practices/extra",
      query: { path: ["practices", "extra"] },
      headers: memberHeaders()
    });
    assert.equal(unknown.statusCode, 404);

    const functions = listVercelFunctions(path.join(root, "api"));
    assert.equal(functions.length, 9, functions.join(", "));
  });
});
