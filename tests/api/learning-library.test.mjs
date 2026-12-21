/**
 * Part 7 Step 4 — member learning library API (GET /api/member/learning?view=library).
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
const { resetRuntimeForTests, getRuntime, SESSION_COOKIE } = require("../../api/_lib/runtime.js");
const { issueCsrf, CSRF_COOKIE, CSRF_HEADER } = require("../../api/_lib/csrf.js");
const { createRateLimiter } = require("../../api/_lib/rate-limit.js");
const {
  CARD_KEYS,
  createLearningLibraryService,
  isPublishedModule,
  progressState
} = require("../../api/_lib/learning-library-service.js");
const { createActivityService } = require("../../api/_lib/activity-service.js");
const memberRouter = require("../../api/member/[...path].js");

const UA = "Mozilla/5.0 LearningLibraryTest";
const DEVICE = "d_learninglibrary01";
const SECRET_BODY = "zz-secret-written-body";

const env = {
  otpPepper: "learning-library-pepper",
  sessionSecret: "learning-library-session",
  csrfSecret: "learning-library-csrf",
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

const DATA_METHODS = [
  "listPublishedLibraryModules",
  "listKnowledgeDomains",
  "listHosDimensions",
  "listLearningItemDimensionLinks",
  "listLearningProgressForUser",
  "listSavedLearningItemsForUser",
  "listRecentlyViewedLearningForUser",
  "getLearningItemBySlug",
  "getLearningItemById",
  "listModulesAdmin"
];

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

/** Records every store method call in order, without changing behaviour. */
function spyStore(store) {
  const calls = [];
  const proxy = new Proxy(store, {
    get(target, prop) {
      const value = target[prop];
      if (typeof value !== "function" || typeof prop !== "string" || prop.startsWith("_")) return value;
      return function (...args) {
        calls.push(prop);
        return value.apply(target, args);
      };
    }
  });
  return { proxy, calls };
}

async function seedModule(store, fields) {
  const taxonomy = store._taxonomy();
  const domain = taxonomy.domains.find((d) => d.slug === fields.domain) || taxonomy.domains[0];
  const row = await store.createModule({
    slug: fields.slug,
    title: fields.title || fields.slug,
    summary: fields.summary || "zz test summary",
    language: fields.language || "en",
    knowledge_domain_id: domain.id,
    sequence_number: fields.sequence,
    module_code: "CSL-KM-" + String(fields.sequence).padStart(3, "0"),
    estimated_minutes: fields.minutes || 12
  });
  const dims = (fields.dimensions || ["mind"]).map((key) => taxonomy.dimensions.find((d) => d.key === key).id);
  await store.replaceModuleLinkSet(row.id, "dimensions", dims);
  await store.updateModule(row.id, {
    written_content: SECRET_BODY,
    key_insights: "zz-secret-insight",
    reflection_questions: "zz-secret-reflection",
    daily_action: "zz-secret-action",
    references_list: "zz-secret-reference",
    author_name: "zz Author Person",
    reviewer_name: "zz Reviewer Person",
    rights_confirmed: true,
    last_reviewed_at: "2026-12-01T00:00:00.000Z",
    main_media_kind: fields.media || "none",
    knowledge_types: fields.knowledge_types || ["practical_exercise", "not_a_type"],
    approved_by: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    approved_at: "2026-12-01T00:00:00.000Z",
    publication_status: fields.status || "published"
  });
  return store.getLearningItemBySlug(fields.slug);
}

async function seedCatalog(store) {
  await seedModule(store, {
    slug: "zz-lib-body",
    title: "zz Body Basics",
    sequence: 902,
    domain: "understanding-the-human-being",
    dimensions: ["body", "mind"],
    minutes: 8,
    media: "youtube"
  });
  await seedModule(store, {
    slug: "zz-lib-hindi",
    title: "zz हिंदी मॉड्यूल",
    summary: "zz परीक्षण सारांश",
    sequence: 903,
    domain: "living-well",
    language: "hi",
    minutes: 15
  });
  await seedModule(store, { slug: "zz-lib-draft", sequence: 907, status: "draft" });
  await seedModule(store, { slug: "zz-lib-review", sequence: 908, status: "in_review" });
  await seedModule(store, { slug: "zz-lib-unpublished", sequence: 909, status: "unpublished" });
  await seedModule(store, { slug: "zz-lib-archived", sequence: 910, status: "archived" });
  // A published Part 4 article is a learning item but not a module.
  store._learningItems.set("article-1", {
    id: "article-1",
    slug: "test-learn-article",
    title: "Test article",
    item_kind: "article",
    publication_status: "published",
    is_published: true,
    sort_order: 1
  });
}

describe("learning library service (unit)", () => {
  test("isPublishedModule needs module kind, published status and is_published true", () => {
    const base = { item_kind: "module", publication_status: "published", is_published: true, access_level: "free_member" };
    assert.equal(isPublishedModule(base), true);
    assert.equal(isPublishedModule({ ...base, access_level: "open" }), true);
    assert.equal(isPublishedModule({ ...base, access_level: null }), true);
    assert.equal(isPublishedModule({ ...base, is_published: false }), false);
    assert.equal(isPublishedModule({ ...base, publication_status: "in_review" }), false);
    assert.equal(isPublishedModule({ ...base, item_kind: "article" }), false);
    assert.equal(isPublishedModule({ ...base, access_level: "daily_member" }), false);
    assert.equal(isPublishedModule(null), false);
  });

  test("progress: completed only when declared; started or opened is in progress", () => {
    assert.equal(progressState(null, null), "not_started");
    assert.equal(progressState(null, "2026-12-01T00:00:00Z"), "in_progress");
    assert.equal(progressState({ declared_completed_at: null }, null), "in_progress");
    assert.equal(progressState({ declared_completed_at: "2026-12-02T00:00:00Z" }, null), "completed");
  });

  test("a row the store wrongly returns as not published is still filtered on the server", async () => {
    const store = createMemoryAuthStore();
    await seedCatalog(store);
    const leaky = Object.create(store);
    leaky.listPublishedLibraryModules = async () =>
      Array.from(store._learningItems.values()).map((r) => ({ ...r }));
    const result = await createLearningLibraryService(leaky).libraryForMember({ id: "u-1" });
    assert.equal(result.status, 200);
    const slugs = result.body.modules.map((m) => m.slug).sort();
    assert.deepEqual(slugs, ["zz-lib-body", "zz-lib-hindi"]);
    assert.doesNotMatch(JSON.stringify(result.body), new RegExp(SECRET_BODY));
  });

  test("no user means 401 and no store call", async () => {
    const { proxy, calls } = spyStore(createMemoryAuthStore());
    const result = await createLearningLibraryService(proxy).libraryForMember(null);
    assert.equal(result.status, 401);
    assert.deepEqual(calls, []);
  });

  test("an empty library returns zero counts and still lists the five domains", async () => {
    const result = await createLearningLibraryService(createMemoryAuthStore()).libraryForMember({ id: "u-1" });
    assert.equal(result.status, 200);
    assert.deepEqual(result.body.modules, []);
    assert.deepEqual(result.body.counts, { available: 0, completed: 0 });
    assert.equal(result.body.domains.length, 5);
  });
});

describe("learning library API", () => {
  let store;
  let spy;
  let lastCode;
  let sessionToken;
  let csrf;
  let userId;

  async function signIn(email, name) {
    const runtime = getRuntime();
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
    const id = (await store.findVerifiedContactByEmail(email)).user_id;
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
    return { id, token: verified.sessionToken };
  }

  beforeEach(async () => {
    store = createMemoryAuthStore();
    lastCode = "";
    await seedCatalog(store);
    spy = spyStore(store);
    resetRuntimeForTests({
      env,
      store: spy.proxy,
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
    const member = await signIn("learning.member@curesoullife.test", "Learning Member");
    userId = member.id;
    sessionToken = member.token;
    csrf = issueCsrf(env.csrfSecret);

    const body = await store.getLearningItemBySlug("zz-lib-body");
    const hindi = await store.getLearningItemBySlug("zz-lib-hindi");
    await store.upsertSavedItem({ user_id: userId, item_kind: "learning_item", item_id: body.id, item_key: body.slug });
    await store.upsertContentProgress(userId, {
      content_kind: "learning_item",
      content_key: hindi.slug,
      content_id: hindi.id,
      declared_completed_at: "2026-12-10T08:00:00.000Z"
    });
    await store.upsertRecentlyViewed({
      user_id: userId,
      item_kind: "learning_item",
      item_id: body.id,
      item_key: body.slug,
      viewed_at: "2026-12-11T09:00:00.000Z"
    });
    spy.calls.length = 0;
  });

  function headersFor(token, extra) {
    return Object.assign(
      {
        cookie: SESSION_COOKIE + "=" + token + "; " + CSRF_COOKIE + "=" + encodeURIComponent(csrf),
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

  function libraryRequest(token, url, query) {
    return {
      method: "GET",
      url: url || "/api/member/learning?view=library",
      query: Object.assign({ path: ["learning"], view: "library" }, query || {}),
      headers: token ? headersFor(token) : { "user-agent": UA, "x-csl-device-id": DEVICE }
    };
  }

  test("signed out gets 401 and no data method runs", async () => {
    const res = await call(libraryRequest(null));
    assert.equal(res.statusCode, 401);
    assert.equal(res.headers["cache-control"], "no-store");
    assert.equal(parseBody(res).error, "unauthorized");
    assert.deepEqual(spy.calls.filter((c) => DATA_METHODS.includes(c)), []);
  });

  test("a bad or expired session gets 401 and no data method runs", async () => {
    const res = await call(libraryRequest("not-a-real-session-token"));
    assert.equal(res.statusCode, 401);
    assert.deepEqual(spy.calls.filter((c) => DATA_METHODS.includes(c)), []);
  });

  test("a wrong device id is refused before any data read", async () => {
    const req = libraryRequest(sessionToken);
    req.headers["x-csl-device-id"] = "d_someoneelse0001";
    const res = await call(req);
    assert.equal(res.statusCode, 401);
    assert.deepEqual(spy.calls.filter((c) => DATA_METHODS.includes(c)), []);
  });

  test("the session is checked before the first data read", async () => {
    const res = await call(libraryRequest(sessionToken));
    assert.equal(res.statusCode, 200, res.body);
    const sessionAt = spy.calls.indexOf("findSessionByTokenHash");
    const firstData = spy.calls.findIndex((c) => DATA_METHODS.includes(c));
    assert.ok(sessionAt !== -1, "session looked up");
    assert.ok(firstData > sessionAt, spy.calls.join(","));
  });

  test("returns only published modules with allow-listed card fields", async () => {
    const res = await call(libraryRequest(sessionToken));
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(res.headers["cache-control"], "no-store");
    const body = parseBody(res);
    assert.equal(body.ok, true);
    assert.equal(body.view, "library");
    assert.deepEqual(
      body.modules.map((m) => m.slug),
      ["zz-lib-body", "zz-lib-hindi"]
    );
    body.modules.forEach((m) => assert.deepEqual(Object.keys(m).sort(), CARD_KEYS.slice().sort()));

    const card = body.modules[0];
    assert.equal(card.module_code, "CSL-KM-902");
    assert.equal(card.title, "zz Body Basics");
    assert.equal(card.language, "en");
    assert.equal(card.estimated_minutes, 8);
    assert.equal(card.main_media_kind, "youtube");
    assert.deepEqual(card.knowledge_types, ["practical_exercise"]);
    assert.deepEqual(card.hos_dimensions, ["body", "mind"]);
    assert.equal(card.knowledge_domain.slug, "understanding-the-human-being");
    assert.equal(typeof card.knowledge_domain.title_en, "string");
    assert.deepEqual(Object.keys(card.knowledge_domain).sort(), ["slug", "title_en", "title_hi"]);

    const hindi = body.modules[1];
    assert.equal(hindi.language, "hi");
    assert.equal(hindi.title, "zz हिंदी मॉड्यूल");

    const raw = JSON.stringify(body);
    assert.doesNotMatch(raw, /zz-secret-|zz Author Person|zz Reviewer Person/);
    assert.doesNotMatch(
      raw,
      /written_content|key_insights|reflection_questions|daily_action|references|reviewer|approved|rights|revision|content_version|internal|youtube_video_id|media_id|"id"/
    );
    assert.doesNotMatch(raw, /zz-lib-draft|zz-lib-review|zz-lib-unpublished|zz-lib-archived|test-learn-article/);
  });

  test("domains, counts and this member's saved / progress / last viewed", async () => {
    const body = parseBody(await call(libraryRequest(sessionToken)));
    assert.equal(body.domains.length, 5);
    body.domains.forEach((d) => assert.deepEqual(Object.keys(d).sort(), ["slug", "sort_order", "title_en", "title_hi"]));
    assert.deepEqual(
      body.domains.map((d) => d.sort_order),
      [1, 2, 3, 4, 5]
    );
    assert.deepEqual(body.counts, { available: 2, completed: 1 });
    const [bodyCard, hindiCard] = body.modules;
    assert.equal(bodyCard.saved, true);
    assert.equal(bodyCard.progress, "in_progress");
    assert.equal(bodyCard.last_viewed_at, "2026-12-11T09:00:00.000Z");
    assert.equal(hindiCard.saved, false);
    assert.equal(hindiCard.progress, "completed");
    assert.equal(hindiCard.last_viewed_at, null);
  });

  test("member A never sees member B's saved, progress or viewed data", async () => {
    const other = await signIn("learning.other@curesoullife.test", "Other Member");
    const hindi = await store.getLearningItemBySlug("zz-lib-hindi");
    await store.upsertSavedItem({ user_id: other.id, item_kind: "learning_item", item_id: hindi.id, item_key: hindi.slug });
    await store.upsertRecentlyViewed({
      user_id: other.id,
      item_kind: "learning_item",
      item_id: hindi.id,
      item_key: hindi.slug,
      viewed_at: "2026-12-12T10:00:00.000Z"
    });

    const mine = parseBody(
      await call(
        libraryRequest(sessionToken, "/api/member/learning?view=library&user_id=" + other.id, { user_id: other.id })
      )
    );
    const myHindi = mine.modules.find((m) => m.slug === "zz-lib-hindi");
    assert.equal(myHindi.saved, false);
    assert.equal(myHindi.last_viewed_at, null);
    assert.doesNotMatch(JSON.stringify(mine), new RegExp(other.id));

    const theirs = parseBody(await call(libraryRequest(other.token)));
    const theirBody = theirs.modules.find((m) => m.slug === "zz-lib-body");
    const theirHindi = theirs.modules.find((m) => m.slug === "zz-lib-hindi");
    assert.equal(theirBody.saved, false);
    assert.equal(theirBody.progress, "not_started");
    assert.equal(theirBody.last_viewed_at, null);
    assert.equal(theirHindi.saved, true);
    assert.equal(theirHindi.progress, "in_progress");
    assert.deepEqual(theirs.counts, { available: 2, completed: 0 });
    assert.doesNotMatch(JSON.stringify(theirs), new RegExp(userId));
  });

  test("only GET; unknown views are refused; search text is ignored", async () => {
    const post = await call({ ...libraryRequest(sessionToken), method: "POST" });
    assert.equal(post.statusCode, 405);
    const bad = await call(libraryRequest(sessionToken, "/api/member/learning?view=everything", { view: "everything" }));
    assert.equal(bad.statusCode, 422);
    const noView = await call({
      method: "GET",
      url: "/api/member/learning",
      query: { path: ["learning"] },
      headers: headersFor(sessionToken)
    });
    assert.equal(noView.statusCode, 200);
    const searched = await call(
      libraryRequest(sessionToken, "/api/member/learning?view=library&q=zz-search-words", { q: "zz-search-words" })
    );
    assert.equal(searched.statusCode, 200);
    assert.doesNotMatch(searched.body, /zz-search-words/);
    assert.equal(parseBody(searched).modules.length, 2);
  });

  test("a store failure gives 500 unavailable without details", async () => {
    store.listPublishedLibraryModules = async () => {
      const err = new Error("relation does not exist: zz detail");
      err.code = "42P01";
      throw err;
    };
    const res = await call(libraryRequest(sessionToken));
    assert.equal(res.statusCode, 500);
    assert.deepEqual(parseBody(res), { ok: false, error: "unavailable" });
  });

  test("Vercel-style routing: one segment, no rewrite, extra segment is 404, function count stays 9", async () => {
    const routerSrc = fs.readFileSync(path.join(root, "api/member/[...path].js"), "utf8");
    assert.match(routerSrc, /learning:\s*require\("\.\.\/_routes\/member\/learning"\)/);
    const vercel = JSON.parse(fs.readFileSync(path.join(root, "vercel.json"), "utf8"));
    const rewrites = vercel.rewrites || [];
    assert.equal(
      rewrites.some((r) => /\/api\/member\/learning/.test(r.source)),
      false,
      "one-segment member route needs no rewrite"
    );
    assert.equal(Object.prototype.hasOwnProperty.call(vercel, "buildCommand"), false);

    // Vercel keeps the original public address in req.url and puts the catch-all path in req.query.
    const res = await call({
      method: "GET",
      url: "/api/member/learning?view=library",
      query: { path: ["learning"], view: "library" },
      headers: headersFor(sessionToken)
    });
    assert.equal(res.statusCode, 200, res.body);

    const unknown = await call({
      method: "GET",
      url: "/api/member/learning/extra",
      query: { path: ["learning", "extra"] },
      headers: headersFor(sessionToken)
    });
    assert.equal(unknown.statusCode, 404);

    const functions = listVercelFunctions(path.join(root, "api"));
    assert.equal(functions.length, 9, functions.join(", "));
  });
});

describe("activity: learning items can be saved or viewed only when published", () => {
  let store;
  let activity;
  const USER = "11111111-1111-4111-8111-111111111111";

  beforeEach(async () => {
    store = createMemoryAuthStore();
    await seedCatalog(store);
    activity = createActivityService({ store });
  });

  test("save and unsave a published module by slug", async () => {
    const saved = await activity.saveItem(USER, { item_kind: "learning_item", item_key: "zz-lib-body" });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal((await store.listSavedLearningItemsForUser(USER)).length, 1);
    const removed = await activity.removeSaved(USER, { item_kind: "learning_item", item_key: "zz-lib-body" });
    assert.equal(removed.status, 200, JSON.stringify(removed.body));
    assert.equal((await store.listSavedLearningItemsForUser(USER)).length, 0);
  });

  test("a draft module cannot be saved or marked viewed, by slug or by id", async () => {
    const draft = await store.getLearningItemBySlug("zz-lib-draft");
    for (const body of [
      { item_kind: "learning_item", item_key: "zz-lib-draft" },
      { item_kind: "learning_item", item_id: draft.id }
    ]) {
      assert.equal((await activity.saveItem(USER, body)).status, 422);
      assert.equal((await activity.touchRecentlyViewed(USER, body)).status, 422);
    }
    assert.equal((await store.listSavedLearningItemsForUser(USER)).length, 0);
    assert.equal((await store.listRecentlyViewedLearningForUser(USER)).length, 0);
  });

  test("the save action reports a refused save instead of ok", async () => {
    const draft = await activity.recordEvent(USER, {
      event_type: "content_saved",
      subject_kind: "learning_item",
      subject_key: "zz-lib-draft"
    });
    assert.equal(draft.ok, false);
    assert.equal(draft.status, 422);
    const published = await activity.recordEvent(USER, {
      event_type: "content_saved",
      subject_kind: "learning_item",
      subject_key: "zz-lib-body"
    });
    assert.equal(published.ok, true);
    assert.equal((await store.listSavedLearningItemsForUser(USER)).length, 1);
  });

  test("a module saved while published can still be removed after it is unpublished", async () => {
    await activity.saveItem(USER, { item_kind: "learning_item", item_key: "zz-lib-body" });
    const row = await store.getLearningItemBySlug("zz-lib-body");
    await store.updateModule(row.id, { publication_status: "unpublished" });
    const removed = await activity.removeSaved(USER, { item_kind: "learning_item", item_key: "zz-lib-body" });
    assert.equal(removed.status, 200);
    assert.equal((await store.listSavedLearningItemsForUser(USER)).length, 0);
  });
});
