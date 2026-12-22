/**
 * Part 7 Step 6 — modules on the existing member pages:
 * Saved, Recently viewed and Learning history (GET /api/member/activity?view=…),
 * "X of N modules completed" (view=progress) and Home "Continue learning"
 * (GET /api/member/home).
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
  createLearningLibraryService,
  SAVED_MODULE_KEYS,
  SAVED_UNAVAILABLE_KEYS,
  HISTORY_KEYS,
  HISTORY_LIMIT,
  CONTINUE_MODULE_KEYS
} = require("../../api/_lib/learning-library-service.js");
const { buildHomeDashboard } = require("../../api/_lib/dashboard-home.js");
const memberRouter = require("../../api/member/[...path].js");

const UA = "Mozilla/5.0 LearningMemberPagesTest";
const DEVICE = "d_learningpages0001";
const APPROVER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const env = {
  otpPepper: "learning-pages-pepper",
  sessionSecret: "learning-pages-session",
  csrfSecret: "learning-pages-csrf",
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

// Every store read that returns member or module data on these pages.
const DATA_METHODS = [
  "listPublishedModuleIndex",
  "listLearningProgressForUser",
  "listRecentlyViewedLearningForUser",
  "listKnowledgeDomains",
  "listSavedItemsForUser",
  "listRecentlyViewedForUser",
  "listMemberActivitySince",
  "listContentProgressForUser",
  "getPracticeBySlug",
  "getPracticeById",
  "getLearningItemBySlug",
  "getLearningItemById"
];

const STAFF_ONLY = /approved_by|approved_at|rights_confirmed|reviewer|written_content|written_html|key_insights|reflection|publication_status|is_published|access_level|sequence_number|knowledge_domain_id|content_version/;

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
    if (fs.statSync(full).isDirectory()) listVercelFunctions(full, out);
    else if (name.endsWith(".js")) out.push(path.relative(root, full).replace(/\\/g, "/"));
  }
  return out;
}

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
    title: fields.title || "zz " + fields.slug,
    summary: "zz test summary",
    language: fields.language || "en",
    knowledge_domain_id: domain.id,
    sequence_number: fields.sequence,
    module_code: "CSL-KM-" + String(fields.sequence).padStart(3, "0"),
    estimated_minutes: fields.minutes || 12
  });
  const mind = taxonomy.dimensions.find((d) => d.key === "mind").id;
  await store.replaceModuleLinkSet(row.id, "dimensions", [mind]);
  await store.updateModule(row.id, {
    written_content: "zz synthetic TEST lesson text",
    key_insights: ["zz insight"],
    reflection_questions: ["zz question?"],
    author_name: "zz Author Person",
    reviewer_name: "zz Reviewer Person",
    rights_confirmed: true,
    last_reviewed_at: "2026-12-01T00:00:00.000Z",
    main_media_kind: "none",
    approved_by: APPROVER,
    approved_at: "2026-12-01T00:00:00.000Z",
    publication_status: fields.status || "published"
  });
  return store.getLearningItemBySlug(fields.slug);
}

/** The zz-lib 902–906 shape: four published modules (one Hindi), one draft, one open-access. */
async function seedCatalog(store) {
  const main = await seedModule(store, { slug: "zz-lib-main", sequence: 902, minutes: 8, domain: "understanding-the-human-being" });
  const draft = await seedModule(store, { slug: "zz-lib-draft", sequence: 903, status: "draft" });
  const later = await seedModule(store, { slug: "zz-lib-later", sequence: 904, title: "zz Later module SECRET-TITLE" });
  const hindi = await seedModule(store, { slug: "zz-lib-hindi", sequence: 905, title: "zz हिंदी मॉड्यूल", language: "hi", domain: "living-well" });
  const last = await seedModule(store, { slug: "zz-lib-last", sequence: 906 });
  const open = await seedModule(store, { slug: "zz-lib-open", sequence: 920 });
  store._learningItems.get(open.id).access_level = "open";
  return { main, draft, later, hindi, last, open };
}

function viewed(store, userId, item, at) {
  return store.upsertRecentlyViewed({ user_id: userId, item_kind: "learning_item", item_id: item.id, item_key: item.slug, viewed_at: at });
}

function declare(store, userId, item, at) {
  return store.setLearningDeclaredCompletion(userId, { content_key: item.slug, content_id: item.id, declared_completed_at: at });
}

function unpublish(store, item) {
  return store.updateModule(item.id, { publication_status: "unpublished" });
}

describe("Continue learning rule (service)", () => {
  let store;
  let seeded;
  let service;

  beforeEach(async () => {
    store = createMemoryAuthStore();
    seeded = await seedCatalog(store);
    service = createLearningLibraryService(store);
  });

  test("none started: the first published module by sequence, mode start", async () => {
    const card = await service.continueLearningForMember("u-a");
    assert.equal(card.mode, "start");
    assert.deepEqual(Object.keys(card.module).sort(), CONTINUE_MODULE_KEYS.slice().sort());
    assert.deepEqual(card.module, {
      slug: "zz-lib-main",
      title: "zz zz-lib-main",
      language: "en",
      estimated_minutes: 8,
      href: "/app/learn/module/?m=zz-lib-main"
    });
    assert.equal(card.href, "/app/learn/module/?m=zz-lib-main");
  });

  test("recent unfinished: the most recently opened module that is not completed", async () => {
    await viewed(store, "u-a", seeded.hindi, "2026-12-01T00:00:00.000Z");
    await viewed(store, "u-a", seeded.later, "2026-12-03T00:00:00.000Z");
    await viewed(store, "u-a", seeded.last, "2026-12-05T00:00:00.000Z");
    await declare(store, "u-a", seeded.last, "2026-12-05T01:00:00.000Z");
    const card = await service.continueLearningForMember("u-a");
    assert.equal(card.mode, "continue");
    assert.equal(card.module.slug, "zz-lib-later");
  });

  test("opened only unpublished or open-access modules: falls back to start", async () => {
    await viewed(store, "u-a", seeded.draft, "2026-12-09T00:00:00.000Z");
    await viewed(store, "u-a", seeded.open, "2026-12-09T00:00:00.000Z");
    const card = await service.continueLearningForMember("u-a");
    assert.equal(card.mode, "start");
    assert.equal(card.module.slug, "zz-lib-main");
  });

  test("start skips modules already completed", async () => {
    await declare(store, "u-a", seeded.main, "2026-12-02T00:00:00.000Z");
    const card = await service.continueLearningForMember("u-a");
    assert.equal(card.mode, "start");
    assert.equal(card.module.slug, "zz-lib-later");
  });

  test("all complete: friendly all_done state, no module, links to the library", async () => {
    for (const m of [seeded.main, seeded.later, seeded.hindi, seeded.last]) await declare(store, "u-a", m, "2026-12-02T00:00:00.000Z");
    assert.deepEqual(await service.continueLearningForMember("u-a"), { mode: "all_done", module: null, href: "/app/learn/" });
  });

  test("none published: null, so Home hides the card", async () => {
    const empty = createMemoryAuthStore();
    await seedModule(empty, { slug: "zz-lib-draft", sequence: 903, status: "draft" });
    assert.equal(await createLearningLibraryService(empty).continueLearningForMember("u-a"), null);
  });

  test("another member's opens and completions never change the card", async () => {
    await viewed(store, "u-b", seeded.hindi, "2026-12-09T00:00:00.000Z");
    for (const m of [seeded.main, seeded.later, seeded.last]) await declare(store, "u-b", m, "2026-12-02T00:00:00.000Z");
    const card = await service.continueLearningForMember("u-a");
    assert.equal(card.mode, "start");
    assert.equal(card.module.slug, "zz-lib-main");
  });

  test("rows the store wrongly returns are dropped by the service (drafts, open access, other members)", async () => {
    const leaky = Object.create(store);
    leaky.listPublishedModuleIndex = async () => Array.from(store._learningItems.values()).map((r) => ({ ...r }));
    leaky.listRecentlyViewedLearningForUser = async () => [
      { user_id: "u-b", item_id: seeded.hindi.id, item_key: seeded.hindi.slug, viewed_at: "2026-12-09T00:00:00.000Z" },
      { user_id: "u-a", item_id: seeded.draft.id, item_key: seeded.draft.slug, viewed_at: "2026-12-09T00:00:00.000Z" }
    ];
    const card = await createLearningLibraryService(leaky).continueLearningForMember("u-a");
    assert.equal(card.mode, "start");
    assert.equal(card.module.slug, "zz-lib-main");
    const done = await createLearningLibraryService(leaky).moduleCompletionForMember("u-a");
    assert.equal(done.published, 4, "draft and open-access rows are not counted");
  });
});

describe("module completion X of N (service)", () => {
  test("X counts declared completions of published modules only; an unpublished completed module is not counted", async () => {
    const store = createMemoryAuthStore();
    const seeded = await seedCatalog(store);
    const service = createLearningLibraryService(store);
    await declare(store, "u-a", seeded.main, "2026-12-02T00:00:00.000Z");
    await declare(store, "u-a", seeded.later, "2026-12-03T00:00:00.000Z");
    await declare(store, "u-b", seeded.hindi, "2026-12-03T00:00:00.000Z");
    let done = await service.moduleCompletionForMember("u-a");
    assert.deepEqual([done.completed, done.published], [2, 4]);
    await unpublish(store, seeded.later);
    done = await service.moduleCompletionForMember("u-a");
    assert.deepEqual([done.completed, done.published], [1, 3]);
    assert.deepEqual(done.completed_at, ["2026-12-02T00:00:00.000Z"]);
  });

  test("N = 0 when nothing is published; never a fixed 60", async () => {
    const store = createMemoryAuthStore();
    const done = await createLearningLibraryService(store).moduleCompletionForMember("u-a");
    assert.deepEqual([done.completed, done.published], [0, 0]);
  });
});

describe("learning history (service)", () => {
  test("is capped at 50 entries, newest first", async () => {
    const modules = [];
    const viewedRows = [];
    const progressRows = [];
    for (let i = 0; i < 40; i += 1) {
      const id = "m-" + i;
      modules.push({
        id,
        slug: "zz-lib-cap-" + i,
        title: "zz cap " + i,
        language: "en",
        sequence_number: 900 + i,
        item_kind: "module",
        publication_status: "published",
        is_published: true,
        access_level: "free_member"
      });
      const day = String(1 + (i % 28)).padStart(2, "0");
      viewedRows.push({ item_id: id, item_key: "zz-lib-cap-" + i, viewed_at: "2026-11-" + day + "T0" + (i % 10) + ":00:00.000Z" });
      progressRows.push({ content_kind: "learning_item", content_key: "zz-lib-cap-" + i, content_id: id, declared_completed_at: "2026-10-" + day + "T00:00:00.000Z" });
    }
    const store = {
      listPublishedModuleIndex: async () => modules,
      listLearningProgressForUser: async () => progressRows,
      listRecentlyViewedLearningForUser: async () => viewedRows
    };
    const rows = await createLearningLibraryService(store).learningHistoryForMember("u-a");
    assert.equal(HISTORY_LIMIT, 50);
    assert.equal(rows.length, 50);
    for (let i = 1; i < rows.length; i += 1) assert.ok(rows[i - 1].at >= rows[i].at, "sorted newest first");
    rows.forEach((r) => assert.deepEqual(Object.keys(r).sort(), HISTORY_KEYS.slice().sort()));
  });
});

describe("member pages API", () => {
  let store;
  let spy;
  let lastCode;
  let csrf;
  let memberA;
  let memberB;
  let seeded;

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
    seeded = await seedCatalog(store);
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
    memberA = await signIn("pages.a@curesoullife.test", "Pages Member A");
    memberB = await signIn("pages.b@curesoullife.test", "Pages Member B");
    csrf = issueCsrf(env.csrfSecret);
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

  /** Vercel style: req.url keeps the original address; the catch-all segment is on req.query. */
  function activityGet(token, view) {
    return {
      method: "GET",
      url: "/api/member/activity?view=" + view,
      query: { path: ["activity"], view },
      headers: token ? headersFor(token) : { "user-agent": UA, "x-csl-device-id": DEVICE }
    };
  }

  function activityPost(token, body, opts) {
    const headers = headersFor(token, { "content-type": "application/json" });
    if (opts && opts.noCsrf) delete headers[CSRF_HEADER];
    return { method: "POST", url: "/api/member/activity", query: { path: ["activity"] }, headers, body };
  }

  function homeGet(token) {
    return {
      method: "GET",
      url: "/api/member/home",
      query: { path: ["home"] },
      headers: token ? headersFor(token) : { "user-agent": UA, "x-csl-device-id": DEVICE }
    };
  }

  async function get(token, view) {
    const res = await call(activityGet(token, view));
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(res.headers["cache-control"], "no-store");
    return parseBody(res);
  }

  async function save(token, item) {
    const res = await call(activityPost(token, { action: "save", item_kind: "learning_item", item_key: item.slug }));
    assert.equal(res.statusCode, 200, res.body);
  }

  test("signed out: every view and Home's member reads are refused before any data read", async () => {
    for (const view of ["progress", "history", "saved", "recent"]) {
      const res = await call(activityGet(null, view));
      assert.equal(res.statusCode, 401, view);
      assert.equal(res.headers["cache-control"], "no-store");
    }
    const unsave = await call({
      method: "POST",
      url: "/api/member/activity",
      query: { path: ["activity"] },
      headers: { "user-agent": UA, "x-csl-device-id": DEVICE, "content-type": "application/json" },
      body: { action: "unsave", item_kind: "learning_item", item_id: seeded.main.id }
    });
    assert.equal(unsave.statusCode, 401);
    assert.deepEqual(spy.calls.filter((c) => DATA_METHODS.includes(c)), []);

    const home = parseBody(await call(homeGet(null)));
    assert.equal(home.sections.continue_learning, null);
    for (const method of ["listPublishedModuleIndex", "listLearningProgressForUser", "listRecentlyViewedLearningForUser", "listSavedItemsForUser"]) {
      assert.ok(!spy.calls.includes(method), method + " ran for a visitor");
    }
  });

  test("the session is checked before the first data read on every view", async () => {
    for (const view of ["progress", "history", "saved", "recent"]) {
      spy.calls.length = 0;
      await get(memberA.token, view);
      const sessionAt = spy.calls.indexOf("findSessionByTokenHash");
      const firstData = spy.calls.findIndex((c) => DATA_METHODS.includes(c));
      assert.ok(sessionAt !== -1, view + ": session looked up");
      assert.ok(firstData === -1 || firstData > sessionAt, view + ": " + spy.calls.join(","));
    }
  });

  test("Saved: a published module has the allow-listed fields, a domain, minutes, language and a progress badge", async () => {
    await save(memberA.token, seeded.main);
    await save(memberA.token, seeded.hindi);
    await viewed(store, memberA.id, seeded.main, "2026-12-04T00:00:00.000Z");
    await declare(store, memberA.id, seeded.hindi, "2026-12-05T00:00:00.000Z");
    const body = await get(memberA.token, "saved");
    const modules = body.saved.filter((r) => r.item_kind === "learning_item");
    assert.equal(modules.length, 2);
    modules.forEach((r) => assert.deepEqual(Object.keys(r).sort(), SAVED_MODULE_KEYS.slice().sort()));
    const main = modules.find((r) => r.slug === "zz-lib-main");
    assert.equal(main.available, true);
    assert.equal(main.href, "/app/learn/module/?m=zz-lib-main");
    assert.equal(main.estimated_minutes, 8);
    assert.equal(main.language, "en");
    assert.equal(main.progress, "in_progress");
    assert.equal(main.knowledge_domain.slug, "understanding-the-human-being");
    const hindi = modules.find((r) => r.slug === "zz-lib-hindi");
    assert.equal(hindi.title, "zz हिंदी मॉड्यूल");
    assert.equal(hindi.language, "hi");
    assert.equal(hindi.progress, "completed");
    assert.doesNotMatch(JSON.stringify(body), STAFF_ONLY);
  });

  test("Saved: a module unpublished after saving gives the neutral entry with no title, slug or link", async () => {
    await save(memberA.token, seeded.later);
    await unpublish(store, seeded.later);
    const body = await get(memberA.token, "saved");
    assert.equal(body.saved.length, 1);
    const entry = body.saved[0];
    assert.deepEqual(Object.keys(entry).sort(), SAVED_UNAVAILABLE_KEYS.slice().sort());
    assert.equal(entry.available, false);
    assert.equal(entry.item_kind, "learning_item");
    const text = JSON.stringify(body);
    assert.doesNotMatch(text, /SECRET-TITLE|zz-lib-later|zz test summary|\/app\/learn\/module/);
  });

  test("Saved: Remove on the neutral entry uses the existing unsave path with CSRF", async () => {
    await save(memberA.token, seeded.later);
    await unpublish(store, seeded.later);
    const entry = (await get(memberA.token, "saved")).saved[0];
    const noCsrf = await call(activityPost(memberA.token, { action: "unsave", item_kind: "learning_item", item_id: entry.item_id }, { noCsrf: true }));
    assert.equal(noCsrf.statusCode, 403);
    assert.equal((await get(memberA.token, "saved")).saved.length, 1);
    const removed = await call(activityPost(memberA.token, { action: "unsave", item_kind: "learning_item", item_id: entry.item_id }));
    assert.equal(removed.statusCode, 200, removed.body);
    assert.deepEqual((await get(memberA.token, "saved")).saved, []);
  });

  test("Saved: member A cannot remove member B's saved module", async () => {
    await save(memberB.token, seeded.main);
    const forged = await call(
      activityPost(memberA.token, { action: "unsave", item_kind: "learning_item", item_id: seeded.main.id, user_id: memberB.id })
    );
    assert.equal(forged.statusCode, 200);
    assert.equal((await get(memberB.token, "saved")).saved.length, 1, "B's row is untouched");
  });

  test("History: Opened and Completed entries newest first, published only; unpublished entries omitted", async () => {
    await viewed(store, memberA.id, seeded.main, "2026-12-01T00:00:00.000Z");
    await declare(store, memberA.id, seeded.main, "2026-12-02T00:00:00.000Z");
    await viewed(store, memberA.id, seeded.hindi, "2026-12-03T00:00:00.000Z");
    await viewed(store, memberA.id, seeded.later, "2026-12-04T00:00:00.000Z");
    await declare(store, memberA.id, seeded.later, "2026-12-05T00:00:00.000Z");
    await viewed(store, memberA.id, seeded.draft, "2026-12-06T00:00:00.000Z");
    await unpublish(store, seeded.later);
    const body = await get(memberA.token, "history");
    assert.deepEqual(
      body.learning.map((r) => [r.slug, r.activity, r.at]),
      [
        ["zz-lib-hindi", "opened", "2026-12-03T00:00:00.000Z"],
        ["zz-lib-main", "completed", "2026-12-02T00:00:00.000Z"],
        ["zz-lib-main", "opened", "2026-12-01T00:00:00.000Z"]
      ]
    );
    body.learning.forEach((r) => assert.deepEqual(Object.keys(r).sort(), HISTORY_KEYS.slice().sort()));
    assert.equal(body.learning[0].language, "hi");
    assert.equal(body.learning[1].href, "/app/learn/module/?m=zz-lib-main");
    assert.doesNotMatch(JSON.stringify(body), /SECRET-TITLE|zz-lib-later|zz-lib-draft/);
    assert.doesNotMatch(JSON.stringify(body.learning), STAFF_ONLY);
  });

  test("Recently viewed: a module links to its page while published and disappears when unpublished", async () => {
    await call(activityPost(memberA.token, { action: "module_open", item_key: "zz-lib-main" }));
    await call(activityPost(memberA.token, { action: "module_open", item_key: "zz-lib-later" }));
    let recent = (await get(memberA.token, "recent")).recent.filter((r) => r.item_kind === "learning_item");
    assert.deepEqual(recent.map((r) => r.item_key).sort(), ["zz-lib-later", "zz-lib-main"]);
    assert.equal(recent.find((r) => r.item_key === "zz-lib-main").href, "/app/learn/module/?m=zz-lib-main");
    await unpublish(store, seeded.later);
    recent = (await get(memberA.token, "recent")).recent;
    assert.deepEqual(recent.map((r) => r.item_key), ["zz-lib-main"]);
    assert.doesNotMatch(JSON.stringify(recent), /SECRET-TITLE/);
  });

  test("Progress: X of N with an unpublished completed module not counted; the lessons figure agrees", async () => {
    await call(activityPost(memberA.token, { action: "module_complete", item_key: "zz-lib-main" }));
    await call(activityPost(memberA.token, { action: "module_complete", item_key: "zz-lib-later" }));
    await call(activityPost(memberA.token, { action: "module_open", item_key: "zz-lib-hindi" }));
    let body = await get(memberA.token, "progress");
    assert.deepEqual(body.modules, { completed: 2, published: 4 });
    assert.equal(body.ranges.all.learning_modules, 2);
    assert.equal(body.ranges["7d"].learning_modules, 2);

    await unpublish(store, seeded.later);
    body = await get(memberA.token, "progress");
    assert.deepEqual(body.modules, { completed: 1, published: 3 });
    assert.equal(body.ranges.all.learning_modules, 1, "opening a module does not count; unpublished does not count");
    assert.equal(body.ranges["30d"].learning_modules, 1);
    assert.doesNotMatch(JSON.stringify(body), /completed_at/);
  });

  test("Progress: an old completion counts in All time but not in 7 days", async () => {
    await declare(store, memberA.id, seeded.main, "2020-01-01T00:00:00.000Z");
    const body = await get(memberA.token, "progress");
    assert.deepEqual(body.modules, { completed: 1, published: 4 });
    assert.equal(body.ranges.all.learning_modules, 1);
    assert.equal(body.ranges["7d"].learning_modules, 0);
  });

  test("Progress: N = 0 when nothing is published", async () => {
    for (const m of [seeded.main, seeded.later, seeded.hindi, seeded.last]) await unpublish(store, m);
    const body = await get(memberA.token, "progress");
    assert.deepEqual(body.modules, { completed: 0, published: 0 });
  });

  test("member B's saves, opens and completions never appear for member A", async () => {
    await save(memberB.token, seeded.main);
    await call(activityPost(memberB.token, { action: "module_open", item_key: "zz-lib-hindi" }));
    await call(activityPost(memberB.token, { action: "module_complete", item_key: "zz-lib-main" }));
    assert.deepEqual((await get(memberA.token, "saved")).saved, []);
    assert.deepEqual((await get(memberA.token, "history")).learning, []);
    assert.deepEqual((await get(memberA.token, "recent")).recent, []);
    assert.deepEqual((await get(memberA.token, "progress")).modules, { completed: 0, published: 4 });
    const home = parseBody(await call(homeGet(memberA.token)));
    assert.equal(home.sections.continue_learning.mode, "start");
    assert.equal(home.sections.continue_learning.module.slug, "zz-lib-main");
  });

  test("Home: the card follows the rule and weekly activity hides events for unpublished modules", async () => {
    await call(activityPost(memberA.token, { action: "module_open", item_key: "zz-lib-later" }));
    await call(activityPost(memberA.token, { action: "module_open", item_key: "zz-lib-main" }));
    await call(activityPost(memberA.token, { action: "module_complete", item_key: "zz-lib-main" }));
    let home = parseBody(await call(homeGet(memberA.token)));
    assert.equal(home.sections.continue_learning.mode, "continue");
    assert.equal(home.sections.continue_learning.module.slug, "zz-lib-later");
    assert.equal(home.sections.continue_learning.href, "/app/learn/module/?m=zz-lib-later");
    const weeklyKeys = () => ((home.sections.weekly_activity && home.sections.weekly_activity.events) || []).map((e) => e.subject_key);
    assert.ok(weeklyKeys().includes("zz-lib-later"), JSON.stringify(home.sections.weekly_activity));

    await unpublish(store, seeded.later);
    home = parseBody(await call(homeGet(memberA.token)));
    assert.equal(home.sections.continue_learning.mode, "start");
    assert.equal(home.sections.continue_learning.module.slug, "zz-lib-hindi");
    assert.ok(!weeklyKeys().includes("zz-lib-later"));
    assert.doesNotMatch(JSON.stringify(home), /SECRET-TITLE/);
    assert.equal(home.sections.continue_journey, null, "no learning rows in the old continue list");
  });

  test("Home: no published modules hides the card (null)", async () => {
    for (const m of [seeded.main, seeded.later, seeded.hindi, seeded.last]) await unpublish(store, m);
    const home = parseBody(await call(homeGet(memberA.token)));
    assert.equal(home.sections.continue_learning, null);
  });

  test("Home: the three module reads run in parallel with the other first-screen reads", async () => {
    const order = [];
    const gate = Object.create(store);
    let releaseAll;
    const released = new Promise((resolve) => {
      releaseAll = resolve;
    });
    for (const method of ["listPublishedModuleIndex", "listLearningProgressForUser", "listRecentlyViewedLearningForUser", "listSavedItemsForUser", "listUnreadNotificationCount"]) {
      if (typeof store[method] !== "function") continue;
      gate[method] = async (...args) => {
        order.push(method);
        await released;
        return store[method](...args);
      };
    }
    const pending = buildHomeDashboard(gate, {
      signed_in: true,
      user: { id: memberA.id, display_id: "CSL-TEST-A", last_login_at: new Date().toISOString(), created_at: new Date().toISOString() },
      profile: { display_name: "Pages Member A" }
    });
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
    for (const method of ["listPublishedModuleIndex", "listLearningProgressForUser", "listRecentlyViewedLearningForUser", "listSavedItemsForUser"]) {
      assert.ok(order.includes(method), method + " started before any read finished: " + order.join(","));
    }
    releaseAll();
    const payload = await pending;
    assert.equal(payload.sections.continue_learning.mode, "start");
  });

  test("routing: activity and home stay one-segment addresses in the member catch-all; function count stays 9", async () => {
    const vercel = JSON.parse(fs.readFileSync(path.join(root, "vercel.json"), "utf8"));
    const rewrites = (vercel.rewrites || []).filter((r) => /\/api\/member\/(activity|home)|\/app\/progress/.test(r.source));
    assert.deepEqual(rewrites, [], "one-segment API addresses and a static page need no rewrite");
    const functions = listVercelFunctions(path.join(root, "api"));
    assert.equal(functions.length, 9, functions.join(", "));
    const saved = await call({ method: "GET", url: "/api/member/activity?view=saved", query: { path: "activity", view: "saved" }, headers: headersFor(memberA.token) });
    assert.equal(saved.statusCode, 200, saved.body);
    const fromUrl = await call({ method: "GET", url: "/api/member/activity?view=history", query: { path: "activity" }, headers: headersFor(memberA.token) });
    assert.ok(Array.isArray(parseBody(fromUrl).learning), "view read from the original req.url");
    const home = await call({ method: "GET", url: "/api/member/home", query: { path: "home" }, headers: headersFor(memberA.token) });
    assert.equal(home.statusCode, 200);
    assert.ok("continue_learning" in parseBody(home).sections);
  });
});
