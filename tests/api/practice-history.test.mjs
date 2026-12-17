/**
 * Part 6 Step 9 — practice history, dashboard cards, published-only recommendations.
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
const { PUBLIC_KEYS, LIST_LIMIT } = require("../../api/_lib/practice-history-service.js");
const {
  recommendResources,
  refreshSuggestedResources,
  resourceRefsFromItems
} = require("../../api/_lib/checkin-result.js");
const { buildReportDocument } = require("../../api/_lib/checkin-report-document.js");
const { renderPdf } = require("../../api/_lib/checkin-report-pdf.js");
const { buildHomeDashboard } = require("../../api/_lib/dashboard-home.js");
const memberRouter = require("../../api/member/[...path].js");

const UA = "Mozilla/5.0 PracticeHistoryTest";
const DEVICE = "d_practicehistory01";
const STREAM_KEY = "practices/history-test/v1/stream.mp3";

const env = {
  otpPepper: "practice-history-pepper",
  sessionSecret: "practice-history-session",
  csrfSecret: "practice-history-csrf",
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
    language: "en",
    difficulty: "beginner",
    access_level: fields.access_level || "open",
    publication_status: "draft",
    is_published: false,
    metadata: fields.metadata || { tags: ["rest"] }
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

describe("practice history, dashboard and recommendations", () => {
  let store;
  let lastCode;
  let memberA;
  let memberB;

  async function register(email, name) {
    const runtime = require("../../api/_lib/runtime.js").getRuntime();
    const start = await runtime.auth.requestCode({ email, intent: "register", ip: "1.1.1.1" });
    await runtime.auth.verifyCode({
      email,
      intent: "register",
      code: lastCode,
      challenge_id: start.body.challenge_id,
      display_name: name,
      ip: "1.1.1.1",
      userAgent: UA,
      clientDeviceId: DEVICE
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
    const contact = await store.findVerifiedContactByEmail(email);
    return {
      userId: contact.user_id,
      sessionToken: verified.sessionToken,
      csrf: issueCsrf(env.csrfSecret)
    };
  }

  function headersFor(member) {
    return {
      cookie:
        SESSION_COOKIE +
        "=" +
        member.sessionToken +
        "; " +
        CSRF_COOKIE +
        "=" +
        encodeURIComponent(member.csrf),
      "user-agent": UA,
      "x-csl-device-id": DEVICE,
      [CSRF_HEADER]: member.csrf
    };
  }

  async function call(req) {
    const res = mockRes();
    await memberRouter(req, res);
    return res;
  }

  beforeEach(async () => {
    store = createMemoryAuthStore();
    lastCode = "";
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

    await seedPractice(store, {
      slug: "published-rest",
      title: "Published Rest",
      publication_status: "published",
      duration_seconds: 480
    });
    await seedPractice(store, {
      slug: "draft-rest",
      title: "Draft Rest",
      publication_status: "draft"
    });
    await seedPractice(store, {
      slug: "unpublished-rest",
      title: "Unpublished Rest",
      publication_status: "unpublished"
    });
    await seedPractice(store, {
      slug: "archived-rest",
      title: "Archived Rest",
      publication_status: "archived"
    });

    memberA = await register("history.a@curesoullife.test", "Member A");
    memberB = await register("history.b@curesoullife.test", "Member B");

    const published = await store.getPracticeBySlug("published-rest");
    const unpublished = await store.getPracticeBySlug("unpublished-rest");
    await store.upsertContentProgress(memberA.userId, {
      content_kind: "practice",
      content_key: published.slug,
      content_id: published.id,
      position_seconds: 120,
      playback_seconds: 120,
      progress_pct: 25,
      completed: false
    });
    await store.upsertSavedItem({
      user_id: memberA.userId,
      item_kind: "practice",
      item_id: published.id,
      item_key: published.slug
    });
    await store.upsertContentProgress(memberA.userId, {
      content_kind: "practice",
      content_key: unpublished.slug,
      content_id: unpublished.id,
      position_seconds: 60,
      playback_seconds: 60,
      progress_pct: 10,
      completed: false
    });
    await store.upsertContentProgress(memberB.userId, {
      content_kind: "practice",
      content_key: "archived-rest",
      content_id: (await store.getPracticeBySlug("archived-rest")).id,
      position_seconds: 30,
      playback_seconds: 30,
      progress_pct: 5,
      completed: true,
      completed_at: "2026-12-01T00:00:00.000Z"
    });
    await store.upsertSavedItem({
      user_id: memberB.userId,
      item_kind: "practice",
      item_id: (await store.getPracticeBySlug("draft-rest")).id,
      item_key: "draft-rest"
    });
  });

  test("guest history is 401", async () => {
    const res = await call({
      method: "GET",
      url: "/api/member/activity?view=practice-history",
      query: { path: ["activity"], view: "practice-history" },
      headers: { "user-agent": UA, "x-csl-device-id": DEVICE }
    });
    assert.equal(res.statusCode, 401);
  });

  test("member A never sees member B history or saved items, including ?user_id=", async () => {
    const res = await call({
      method: "GET",
      url:
        "/api/member/activity?view=practice-history&user_id=" +
        encodeURIComponent(memberB.userId),
      query: {
        path: ["activity"],
        view: "practice-history",
        user_id: memberB.userId
      },
      headers: headersFor(memberA)
    });
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(res.headers["cache-control"], "no-store");
    const body = parseBody(res);
    const titles = body.items.map((row) => row.title);
    assert.ok(titles.indexOf("Published Rest") !== -1);
    assert.equal(titles.indexOf("Archived Rest"), -1);
    assert.equal(JSON.stringify(body).indexOf("draft-rest"), -1);
    assert.equal(JSON.stringify(body).indexOf(memberB.userId), -1);
    body.items.forEach(function (row) {
      PUBLIC_KEYS.forEach(function (key) {
        assert.equal(Object.prototype.hasOwnProperty.call(row, key), true, key);
      });
      assert.equal(Object.prototype.hasOwnProperty.call(row, "streaming_file_key"), false);
      assert.equal(Object.prototype.hasOwnProperty.call(row, "master_file_key"), false);
    });
    assert.doesNotMatch(res.body, /practices\/history-test|masters\/|bucket/i);
  });

  test("unpublished history rows are No longer available with no link or media", async () => {
    const published = await store.getPracticeBySlug("published-rest");
    await store.updatePractice(published.id, {
      publication_status: "unpublished",
      is_published: false
    });
    const res = await call({
      method: "GET",
      url: "/api/member/activity?view=practice-history",
      query: { path: ["activity"], view: "practice-history" },
      headers: headersFor(memberA)
    });
    const body = parseBody(res);
    const unavailable = body.items.filter((row) => row.available === false);
    assert.ok(unavailable.length >= 1);
    unavailable.forEach(function (row) {
      assert.equal(row.title, "No longer available");
      assert.equal(row.continue_href, null);
      assert.equal(row.slug, undefined);
    });
    assert.doesNotMatch(res.body, /Published Rest|Unpublished Rest|practices\/history-test/);
  });

  test("check-in recommendations never suggest draft, unpublished or archived practices", () => {
    const practices = [
      {
        id: "p-pub",
        slug: "published-rest",
        title: "Published Rest",
        publication_status: "published",
        access_level: "open",
        is_published: true,
        duration_seconds: 480,
        metadata: { tags: ["rest"] }
      },
      {
        id: "p-draft",
        slug: "draft-rest",
        title: "Draft Rest",
        publication_status: "draft",
        access_level: "open",
        is_published: false,
        duration_seconds: 480,
        metadata: { tags: ["rest"] }
      },
      {
        id: "p-unpub",
        slug: "unpublished-rest",
        title: "Unpublished Rest",
        publication_status: "unpublished",
        access_level: "open",
        is_published: false,
        duration_seconds: 480,
        metadata: { tags: ["rest"] }
      },
      {
        id: "p-arch",
        slug: "archived-rest",
        title: "Archived Rest",
        publication_status: "archived",
        access_level: "open",
        is_published: false,
        duration_seconds: 480,
        metadata: { tags: ["rest"] }
      }
    ];
    const out = recommendResources({
      practices: practices,
      lessons: [],
      domain_scores: { rest: { status: "scored", score_display: 10 } },
      member: null
    });
    const slugs = out.map((row) => row.slug);
    assert.deepEqual(slugs, ["published-rest"]);
    assert.equal(slugs.indexOf("draft-rest"), -1);
    assert.equal(slugs.indexOf("unpublished-rest"), -1);
    assert.equal(slugs.indexOf("archived-rest"), -1);
  });

  test("dashboard hides continue and today cards when nothing published is available", async () => {
    const empty = createMemoryAuthStore();
    await seedPractice(empty, {
      slug: "draft-only",
      title: "Draft Only",
      publication_status: "draft"
    });
    const payload = await buildHomeDashboard(empty, {
      signed_in: true,
      user: { id: "u-empty", status: "active", display_id: "CSL-TEST-E" },
      profile: { display_name: "Empty" }
    });
    assert.equal(payload.sections.today_practice, null);
    assert.equal(payload.sections.continue_practice, null);
  });

  test("dashboard continue card uses the latest unfinished published practice", async () => {
    const user = await store.findUserById(memberA.userId);
    const payload = await buildHomeDashboard(store, {
      signed_in: true,
      user: user,
      profile: { display_name: "Member A" }
    });
    assert.ok(payload.sections.continue_practice);
    assert.equal(payload.sections.continue_practice.slug, "published-rest");
    assert.match(payload.sections.continue_practice.href, /^\/app\/practices\/player\/\?slug=published-rest$/);
    const unpublished = await store.getPracticeBySlug("unpublished-rest");
    await store.updatePractice(unpublished.id, { publication_status: "published", is_published: true });
    await store.updatePractice(unpublished.id, { publication_status: "archived", is_published: false });
    const after = await buildHomeDashboard(store, {
      signed_in: true,
      user: user,
      profile: { display_name: "Member A" }
    });
    assert.equal(after.sections.continue_practice.slug, "published-rest");
  });

  test("history page, i18n and Vercel-style activity routing stay on the existing catch-all", async () => {
    const html = fs.readFileSync(path.join(root, "app/practices/history/index.html"), "utf8");
    assert.match(html, /data-practice-history/);
    assert.match(html, /practice-history\.js/);
    assert.match(html, /session-guard\.js/);
    const guard = fs.readFileSync(path.join(root, "js/session-guard.js"), "utf8");
    assert.match(guard, /practices\\\/history/);
    const practices = fs.readFileSync(path.join(root, "app/practices/index.html"), "utf8");
    const account = fs.readFileSync(path.join(root, "app/account/index.html"), "utf8");
    assert.match(practices, /practices\/history/);
    assert.match(account, /practices\/history/);
    const js = fs.readFileSync(path.join(root, "js/practice-history.js"), "utf8");
    assert.match(js, /textContent/);
    assert.match(js, /encodeURIComponent/);
    assert.doesNotMatch(js, /innerHTML/);
    const supabaseSrc = fs.readFileSync(path.join(root, "api/_lib/auth-store-supabase.js"), "utf8");
    assert.match(
      supabaseSrc,
      /async listPracticesByIdsOrSlugs[\s\S]*?\.or\(parts\.join\(","\)\)[\s\S]*?\.limit\(\(opts && opts\.limit\) \|\| 200\)/
    );
    assert.equal(LIST_LIMIT, 200);
    const en = JSON.parse(fs.readFileSync(path.join(root, "app/i18n/en.json"), "utf8"));
    const hi = JSON.parse(fs.readFileSync(path.join(root, "app/i18n/hi.json"), "utf8"));
    assert.equal(en["practiceHistory.unavailable"], "No longer available");
    assert.ok(hi["practiceHistory.unavailable"]);
    assert.equal(en["dashboard.continuePractice"], "Continue your practice");

    // Vercel keeps req.url as the original public address and merges query.
    // /api/member/activity has one segment after the group, so the catch-all
    // supplies path=activity. This address needs no new rewrite.
    const res = await call({
      method: "GET",
      url: "/api/member/activity?view=practice-history",
      query: { path: ["activity"], view: "practice-history" },
      headers: headersFor(memberA)
    });
    assert.equal(res.statusCode, 200, res.body);
    assert.doesNotMatch(String(res.body || ""), /Unknown member route/);
    const fromOriginalUrl = await call({
      method: "GET",
      url: "/api/member/activity?view=practice-history",
      query: { view: "practice-history" },
      headers: headersFor(memberA)
    });
    assert.equal(fromOriginalUrl.statusCode, 200, fromOriginalUrl.body);
    assert.doesNotMatch(String(fromOriginalUrl.body || ""), /Unknown member route/);

    const functions = listVercelFunctions(path.join(root, "api"));
    assert.equal(functions.length, 9, functions.join(", "));
  });

  test("history loads practice details in one batched query, newest first, capped at 200", async () => {
    const older = await seedPractice(store, {
      slug: "older-rest",
      title: "Older Rest",
      publication_status: "published"
    });
    const newer = await seedPractice(store, {
      slug: "newer-rest",
      title: "Newer Rest",
      publication_status: "published"
    });
    await store.upsertContentProgress(memberA.userId, {
      content_kind: "practice",
      content_key: older.slug,
      content_id: older.id,
      playback_seconds: 30,
      progress_pct: 10,
      completed: false
    });
    await new Promise(function (resolve) {
      setTimeout(resolve, 5);
    });
    await store.upsertContentProgress(memberA.userId, {
      content_kind: "practice",
      content_key: newer.slug,
      content_id: newer.id,
      playback_seconds: 40,
      progress_pct: 12,
      completed: false
    });

    let batchCalls = 0;
    let bySlugCalls = 0;
    let byIdCalls = 0;
    const progressUsers = [];
    const savedUsers = [];
    const origBatch = store.listPracticesByIdsOrSlugs.bind(store);
    const origSlug = store.getPracticeBySlug.bind(store);
    const origId = store.getPracticeById.bind(store);
    const origProgress = store.listContentProgressForUser.bind(store);
    const origSaved = store.listSavedItemsForUser.bind(store);
    store.listPracticesByIdsOrSlugs = async function (opts) {
      batchCalls += 1;
      return origBatch(opts);
    };
    store.getPracticeBySlug = async function (slug) {
      bySlugCalls += 1;
      return origSlug(slug);
    };
    store.getPracticeById = async function (id) {
      byIdCalls += 1;
      return origId(id);
    };
    store.listContentProgressForUser = async function (userId, opts) {
      progressUsers.push(userId);
      assert.equal(opts && opts.limit, 200);
      return origProgress(userId, opts);
    };
    store.listSavedItemsForUser = async function (userId, opts) {
      savedUsers.push(userId);
      assert.equal(opts && opts.limit, 200);
      return origSaved(userId, opts);
    };

    const res = await call({
      method: "GET",
      url: "/api/member/activity?view=practice-history&user_id=" + encodeURIComponent(memberB.userId),
      query: {
        path: ["activity"],
        view: "practice-history",
        user_id: memberB.userId
      },
      headers: headersFor(memberA)
    });
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(batchCalls, 1);
    assert.equal(bySlugCalls, 0);
    assert.equal(byIdCalls, 0);
    assert.deepEqual(progressUsers, [memberA.userId]);
    assert.deepEqual(savedUsers, [memberA.userId]);
    const titles = parseBody(res).items.map(function (row) {
      return row.title;
    });
    assert.equal(titles[0], "Newer Rest");
    assert.ok(titles.indexOf("Older Rest") > titles.indexOf("Newer Rest"));
    const again = await call({
      method: "GET",
      url: "/api/member/activity?view=practice-history",
      query: { path: ["activity"], view: "practice-history" },
      headers: headersFor(memberA)
    });
    assert.deepEqual(
      parseBody(again).items.map(function (row) {
        return row.title;
      }),
      titles
    );
  });

  test("old report resources mark unpublished practices No longer available with no link", async () => {
    const published = {
      id: "p-pub",
      slug: "published-rest",
      title: "Published Rest",
      summary: "A short rest practice.",
      publication_status: "published",
      access_level: "open",
      duration_seconds: 480,
      metadata: { tags: ["rest"] }
    };
    const unpublished = {
      id: "p-unpub",
      slug: "unpublished-rest",
      title: "Unpublished Rest",
      summary: "Hidden practice.",
      publication_status: "unpublished",
      access_level: "open",
      duration_seconds: 480,
      metadata: { tags: ["rest"] }
    };
    const refs = resourceRefsFromItems([
      { kind: "practice", slug: "published-rest", id: "p-pub" },
      { kind: "practice", slug: "unpublished-rest", id: "p-unpub" }
    ]);
    const refreshed = refreshSuggestedResources(refs, [published, unpublished], [], null);
    assert.equal(refreshed[0].title, "Published Rest");
    assert.equal(refreshed[0].href, "/guided-practices/published-rest/");
    assert.equal(refreshed[1].title, "No longer available");
    assert.equal(refreshed[1].href, null);
    assert.equal(refreshed[1].available, false);
    assert.equal(Object.prototype.hasOwnProperty.call(refreshed[1], "slug"), false);
    assert.doesNotMatch(JSON.stringify(refreshed[1]), /Unpublished Rest|unpublished-rest|practices\//);

    const { document } = buildReportDocument({
      attempt: { id: "attempt-old", completed_at: "2026-01-01T00:00:00.000Z" },
      scoreRow: { domain_scores: {} },
      practices: [published],
      lessons: [],
      member: null,
      resourceItems: refreshed,
      syntheticMember: true
    });
    assert.equal(document.resources.items[1].title, "No longer available");
    assert.equal(document.resources.items[1].href, null);
    const pdfSrc = fs.readFileSync(path.join(root, "api/_lib/checkin-report-pdf.js"), "utf8");
    assert.match(pdfSrc, /item\.href && item\.available !== false/);
    const { buffer } = await renderPdf(document);
    assert.equal(buffer.subarray(0, 4).toString("ascii"), "%PDF");
  });

  test("visitor Home today card is a published open practice and links to the landing page", async () => {
    const visitorStore = createMemoryAuthStore();
    const openPractice = await seedPractice(visitorStore, {
      slug: "open-today",
      title: "Open Today",
      publication_status: "published",
      access_level: "open"
    });
    const memberOnly = await seedPractice(visitorStore, {
      slug: "member-today",
      title: "Member Today",
      publication_status: "published",
      access_level: "free_member"
    });
    const draft = await seedPractice(visitorStore, {
      slug: "draft-today",
      title: "Draft Today",
      publication_status: "draft",
      access_level: "open"
    });
    const today = new Date().toISOString().slice(0, 10);
    visitorStore._featured = new Map([
      [
        "f-member",
        {
          id: "f-member",
          schedule_date: today,
          practice_id: memberOnly.id,
          is_published: true
        }
      ]
    ]);
    const featuredMember = await buildHomeDashboard(visitorStore, { signed_in: false });
    assert.ok(featuredMember.sections.today_practice);
    assert.equal(featuredMember.sections.today_practice.practice.slug, "open-today");
    assert.equal(
      featuredMember.sections.today_practice.practice.href,
      "/guided-practices/open-today/"
    );
    assert.doesNotMatch(
      JSON.stringify(featuredMember.sections.today_practice),
      /member-today|draft-today|\/app\/practices\/player/
    );

    visitorStore._featured = new Map([
      [
        "f-open",
        {
          id: "f-open",
          schedule_date: today,
          practice_id: openPractice.id,
          is_published: true
        }
      ]
    ]);
    const featuredOpen = await buildHomeDashboard(visitorStore, { signed_in: false });
    assert.equal(featuredOpen.sections.today_practice.practice.slug, "open-today");
    assert.equal(
      featuredOpen.sections.today_practice.practice.href,
      "/guided-practices/" + encodeURIComponent(openPractice.slug) + "/"
    );
    const recs = (featuredOpen.sections.recommended && featuredOpen.sections.recommended.items) || [];
    recs.forEach(function (item) {
      const href = item.href || (item.item && item.item.href) || "";
      const slug = item.slug || (item.item && item.item.slug) || "";
      if (item.kind === "practice" || (item.item && item.item.slug && href.indexOf("learn") === -1)) {
        assert.match(String(href), /^\/guided-practices\/[a-z0-9-]+\/$/);
      }
      assert.notEqual(slug, "member-today");
      assert.notEqual(slug, draft.slug);
    });
  });
});
