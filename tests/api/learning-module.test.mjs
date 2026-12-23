/**
 * Part 7 Step 5 — member module page API:
 * GET  /api/member/learning?view=module&m=<slug>
 * POST /api/member/activity { action: module_open | module_complete | module_uncomplete }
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
const { renderLearningMarkdown } = require("../../api/_lib/learning-markdown.js");
const {
  createLearningLibraryService,
  cleanModuleSlug,
  cleanReferences,
  isMemberModule,
  MODULE_KEYS,
  MODULE_OPTIONAL_KEYS,
  RELATED_CARD_KEYS
} = require("../../api/_lib/learning-library-service.js");
const { createActivityService } = require("../../api/_lib/activity-service.js");
const memberRouter = require("../../api/member/[...path].js");

const UA = "Mozilla/5.0 LearningModuleTest";
const DEVICE = "d_learningmodule001";
const APPROVER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const BODY_KEYS = ["ok", "view", "module", "member", "related_practices", "related_modules", "previous", "next", "pathways"].sort();

const env = {
  otpPepper: "learning-module-pepper",
  sessionSecret: "learning-module-session",
  csrfSecret: "learning-module-csrf",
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
  "getPublishedModuleForMember",
  "listKnowledgeDomains",
  "listHosDimensions",
  "listModuleLinks",
  "listPublishedPracticesByIds",
  "listPublishedModulesByIds",
  "listPublishedModulesInDomain",
  "listLearningItemDimensionLinks",
  "listLearningProgressForUser",
  "listSavedLearningItemsForUser",
  "listRecentlyViewedLearningForUser",
  "getLearningItemBySlug",
  "getLearningItemById"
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

const WRITTEN = [
  "## zz Test heading",
  "",
  "This is **synthetic TEST text** <script>alert(1)</script>.",
  "",
  "- zz point one",
  "- zz point two",
  "",
  "See [zz link](https://example.com/zz-test)."
].join("\n");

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
  const dims = (fields.dimensions || ["mind"]).map((key) => taxonomy.dimensions.find((d) => d.key === key).id);
  await store.replaceModuleLinkSet(row.id, "dimensions", dims);
  await store.updateModule(
    row.id,
    Object.assign(
      {
        written_content: WRITTEN,
        key_insights: ["zz insight one", "zz insight two", "zz insight three"],
        reflection_questions: ["zz question one?", "zz question two?"],
        daily_action: "zz daily action",
        references_list: [
          "zz reference one https://example.com/zz-ref-1",
          "zz reference two, text only",
          "zz insecure http://example.com/zz-bad"
        ],
        author_name: "zz Author Person",
        reviewer_name: "zz Reviewer Person",
        rights_confirmed: true,
        last_reviewed_at: "2026-12-01T00:00:00.000Z",
        main_media_kind: "none",
        knowledge_types: ["established_science", "not_a_type"],
        approved_by: APPROVER,
        approved_at: "2026-12-01T00:00:00.000Z",
        publication_status: fields.status || "published"
      },
      fields.patch || {}
    )
  );
  return store.getLearningItemBySlug(fields.slug);
}

async function seedCatalog(store) {
  const main = await seedModule(store, {
    slug: "zz-lib-main",
    sequence: 902,
    domain: "understanding-the-human-being",
    dimensions: ["body", "mind"],
    minutes: 8,
    patch: {
      main_media_kind: "youtube",
      youtube_video_id: "abcDEF12_-x",
      expert_review_required: true,
      expert_type: "psychology",
      expert_reviewer_name: "zz Expert Person"
    }
  });
  const earlier = await seedModule(store, { slug: "zz-lib-earlier", sequence: 900, domain: "understanding-the-human-being" });
  await seedModule(store, { slug: "zz-lib-gap-draft", sequence: 903, domain: "understanding-the-human-being", status: "draft" });
  const later = await seedModule(store, { slug: "zz-lib-later", sequence: 904, domain: "understanding-the-human-being" });
  const hindi = await seedModule(store, {
    slug: "zz-lib-hindi",
    title: "zz हिंदी मॉड्यूल",
    sequence: 905,
    domain: "living-well",
    language: "hi",
    patch: { knowledge_types: ["ancient_wisdom"] }
  });
  const draftRelated = await seedModule(store, { slug: "zz-lib-draft", sequence: 907, status: "draft" });
  await seedModule(store, { slug: "zz-lib-review", sequence: 908, status: "in_review" });
  await seedModule(store, { slug: "zz-lib-unpublished", sequence: 909, status: "unpublished" });
  await seedModule(store, { slug: "zz-lib-archived", sequence: 910, status: "archived" });
  const open = await seedModule(store, { slug: "zz-lib-open", sequence: 920 });
  store._learningItems.get(open.id).access_level = "open";

  const practice = await store.createPractice({
    slug: "test-morning-breath",
    title: "Morning Breath (TEST)",
    duration_seconds: 600,
    publication_status: "published",
    is_published: true
  });
  const draftPractice = await store.createPractice({ slug: "test-draft-practice", title: "Draft (TEST)", duration_seconds: 300 });
  await store.replaceModuleLinkSet(main.id, "practices", [practice.id, draftPractice.id]);
  await store.replaceModuleLinkSet(main.id, "related", [hindi.id, draftRelated.id]);
  return { main, earlier, later, hindi, draftRelated, practice };
}

describe("module page service (unit)", () => {
  test("slug check: pattern and max length 80", () => {
    assert.equal(cleanModuleSlug("zz-lib-main"), "zz-lib-main");
    assert.equal(cleanModuleSlug("  zz-lib-main "), "zz-lib-main");
    for (const bad of ["", "ZZ-Lib", "zz--lib", "-zz", "zz_lib", "zz lib", "a".repeat(81), "../x", null, undefined]) {
      assert.equal(cleanModuleSlug(bad), "", String(bad));
    }
    assert.equal(cleanModuleSlug("a".repeat(80)), "a".repeat(80));
  });

  test("module page needs a published module with access_level exactly free_member", () => {
    const base = { item_kind: "module", publication_status: "published", is_published: true, access_level: "free_member" };
    assert.equal(isMemberModule(base), true);
    assert.equal(isMemberModule({ ...base, access_level: "open" }), false);
    assert.equal(isMemberModule({ ...base, access_level: null }), false);
    assert.equal(isMemberModule({ ...base, is_published: false }), false);
    assert.equal(isMemberModule({ ...base, publication_status: "archived" }), false);
    assert.equal(isMemberModule({ ...base, item_kind: "article" }), false);
  });

  test("references keep https links only; a reference holding any other link is dropped", () => {
    const refs = cleanReferences([
      "zz one https://example.com/a.",
      "zz text only",
      "zz bad http://example.com/b",
      "zz script javascript:alert(1)",
      "zz ftp ftp://example.com/c",
      "",
      42
    ]);
    assert.deepEqual(refs, [
      { text: "zz one https://example.com/a.", url: "https://example.com/a" },
      { text: "zz text only", url: null }
    ]);
  });

  test("no user means 401 and a malformed slug means 404, both before any store call", async () => {
    const { proxy, calls } = spyStore(createMemoryAuthStore());
    const service = createLearningLibraryService(proxy);
    assert.equal((await service.moduleForMember(null, "zz-lib-main")).status, 401);
    assert.equal((await service.moduleForMember({ id: "u-1" }, "<script>")).status, 404);
    assert.equal((await service.moduleForMember({ id: "u-1" }, "")).status, 404);
    assert.deepEqual(calls, []);
  });

  test("a row the store wrongly returns as not published still gets the 404", async () => {
    const store = createMemoryAuthStore();
    await seedCatalog(store);
    const leaky = Object.create(store);
    leaky.getPublishedModuleForMember = async (slug) => ({ ...(await store.getLearningItemBySlug(slug)) });
    const service = createLearningLibraryService(leaky);
    for (const slug of ["zz-lib-draft", "zz-lib-review", "zz-lib-archived", "zz-lib-open"]) {
      const result = await service.moduleForMember({ id: "u-1" }, slug);
      assert.equal(result.status, 404, slug);
      assert.deepEqual(result.body, { ok: false, error: "not_found" });
    }
  });
});

describe("module page API", () => {
  let store;
  let spy;
  let lastCode;
  let csrf;
  let memberA;
  let memberB;
  let seeded;
  let apiMax;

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

  function reset(max) {
    resetRuntimeForTests({
      env,
      store: spy.proxy,
      skipProductionAssert: true,
      ipLimiter: createRateLimiter({ windowMs: 60000, max: 200 }),
      accountLimiter: createRateLimiter({ windowMs: 60000, max: 200 }),
      apiLimiter: createRateLimiter({ windowMs: 60000, max: max || 400 }),
      deliverOtp: async (payload) => {
        lastCode = payload.code;
        return { ok: true };
      },
      randomDigits: () => "424242"
    });
  }

  beforeEach(async () => {
    store = createMemoryAuthStore();
    lastCode = "";
    seeded = await seedCatalog(store);
    spy = spyStore(store);
    apiMax = 400;
    reset(apiMax);
    memberA = await signIn("module.a@curesoullife.test", "Module Member A");
    memberB = await signIn("module.b@curesoullife.test", "Module Member B");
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

  /** Vercel style: req.url keeps the original address, the catch-all segment is on req.query. */
  function moduleRequest(token, slug) {
    const qs = slug == null ? "view=module" : "view=module&m=" + encodeURIComponent(slug);
    return {
      method: "GET",
      url: "/api/member/learning?" + qs,
      query: Object.assign({ path: ["learning"], view: "module" }, slug == null ? {} : { m: slug }),
      headers: token ? headersFor(token) : { "user-agent": UA, "x-csl-device-id": DEVICE }
    };
  }

  function activityPost(token, body, opts) {
    const headers = headersFor(token, { "content-type": "application/json" });
    if (opts && opts.noCsrf) delete headers[CSRF_HEADER];
    return {
      method: "POST",
      url: "/api/member/activity",
      query: { path: ["activity"] },
      headers,
      body
    };
  }

  test("signed out gets 401 and no data method runs", async () => {
    const res = await call(moduleRequest(null, "zz-lib-main"));
    assert.equal(res.statusCode, 401);
    assert.equal(res.headers["cache-control"], "no-store");
    assert.deepEqual(spy.calls.filter((c) => DATA_METHODS.includes(c)), []);
  });

  test("a wrong device id is refused before any data read", async () => {
    const req = moduleRequest(memberA.token, "zz-lib-main");
    req.headers["x-csl-device-id"] = "d_someoneelse0001";
    const res = await call(req);
    assert.equal(res.statusCode, 401);
    assert.deepEqual(spy.calls.filter((c) => DATA_METHODS.includes(c)), []);
  });

  test("the session is checked before the first data read", async () => {
    const res = await call(moduleRequest(memberA.token, "zz-lib-main"));
    assert.equal(res.statusCode, 200, res.body);
    const sessionAt = spy.calls.indexOf("findSessionByTokenHash");
    const firstData = spy.calls.findIndex((c) => DATA_METHODS.includes(c));
    assert.ok(sessionAt !== -1, "session looked up");
    assert.ok(firstData > sessionAt, spy.calls.join(","));
    assert.equal(spy.calls[firstData], "getPublishedModuleForMember");
  });

  test("draft, in review, unpublished, archived, open-access, unknown and malformed slugs give the identical 404", async () => {
    const reference = await call(moduleRequest(memberA.token, "zz-no-such-module"));
    assert.equal(reference.statusCode, 404);
    assert.deepEqual(parseBody(reference), { ok: false, error: "not_found" });
    const slugs = ["zz-lib-draft", "zz-lib-review", "zz-lib-unpublished", "zz-lib-archived", "zz-lib-open", "ZZ-LIB-MAIN", "<script>", "a".repeat(81), "", null];
    for (const slug of slugs) {
      const res = await call(moduleRequest(memberA.token, slug));
      assert.equal(res.statusCode, 404, String(slug));
      assert.equal(res.body, reference.body, String(slug));
      assert.equal(res.headers["cache-control"], "no-store");
    }
  });

  test("returns the exact allow-listed keys and nothing staff-only", async () => {
    const res = await call(moduleRequest(memberA.token, "zz-lib-main"));
    assert.equal(res.statusCode, 200, res.body);
    const body = parseBody(res);
    assert.deepEqual(Object.keys(body).sort(), BODY_KEYS);
    assert.equal(body.view, "module");
    assert.deepEqual(Object.keys(body.module).sort(), MODULE_KEYS.concat(MODULE_OPTIONAL_KEYS).sort());
    assert.deepEqual(Object.keys(body.member).sort(), ["last_viewed_at", "progress", "saved"]);
    const m = body.module;
    assert.equal(m.slug, "zz-lib-main");
    assert.equal(m.module_code, "CSL-KM-902");
    assert.equal(m.main_media_kind, "youtube");
    assert.equal(m.youtube_video_id, "abcDEF12_-x");
    assert.equal(m.expert_reviewer_name, "zz Expert Person");
    assert.equal(m.expert_type, "psychology");
    assert.deepEqual(m.knowledge_types, ["established_science"]);
    assert.deepEqual(m.hos_dimensions, ["body", "mind"]);
    assert.equal(m.knowledge_domain.slug, "understanding-the-human-being");
    assert.deepEqual(m.key_insights, ["zz insight one", "zz insight two", "zz insight three"]);
    assert.deepEqual(m.reflection_questions, ["zz question one?", "zz question two?"]);
    assert.deepEqual(m.references_list, [
      { text: "zz reference one https://example.com/zz-ref-1", url: "https://example.com/zz-ref-1" },
      { text: "zz reference two, text only", url: null }
    ]);
    const text = JSON.stringify(body);
    assert.doesNotMatch(text, /approved_by|approved_at|rights_confirmed|content_version|revision|media_id|storage|expert_review_required|publication_status|is_published|access_level|sequence_number|knowledge_domain_id/);
    assert.doesNotMatch(text, new RegExp(APPROVER));
    assert.doesNotMatch(text, new RegExp(seeded.main.id));
  });

  test("written content goes through the admin preview renderer, so raw HTML stays escaped", async () => {
    const body = parseBody(await call(moduleRequest(memberA.token, "zz-lib-main")));
    assert.equal(body.module.written_html, renderLearningMarkdown(WRITTEN));
    assert.match(body.module.written_html, /<h2>zz Test heading<\/h2>/);
    assert.match(body.module.written_html, /<strong>synthetic TEST text<\/strong>/);
    assert.match(body.module.written_html, /&lt;script&gt;/);
    assert.doesNotMatch(body.module.written_html, /<script>/);
    assert.match(body.module.written_html, /<a href="https:\/\/example\.com\/zz-test" rel="noopener noreferrer nofollow">/);
  });

  test("optional keys are left out when empty or invalid; hosted media is not returned", async () => {
    await store.updateModule(seeded.later.id, { main_media_kind: "youtube", youtube_video_id: "https://youtu.be/abcDEF12_-x" });
    let body = parseBody(await call(moduleRequest(memberA.token, "zz-lib-later")));
    assert.deepEqual(Object.keys(body.module).sort(), MODULE_KEYS.slice().sort());
    assert.equal(body.module.main_media_kind, "none");

    store._learningItems.get(seeded.later.id).main_media_kind = "hosted";
    store._learningItems.get(seeded.later.id).media_id = "aaaaaaaa-0000-4000-8000-000000000001";
    body = parseBody(await call(moduleRequest(memberA.token, "zz-lib-later")));
    assert.equal(body.module.main_media_kind, "none");
    assert.doesNotMatch(JSON.stringify(body), /aaaaaaaa-0000-4000-8000-000000000001|media_id/);
  });

  test("related practices and modules are published only; previous and next follow the domain sequence", async () => {
    const body = parseBody(await call(moduleRequest(memberA.token, "zz-lib-main")));
    assert.deepEqual(body.related_practices, [
      {
        slug: "test-morning-breath",
        title: "Morning Breath (TEST)",
        minutes: 10,
        href: "/app/practices/player/?slug=test-morning-breath"
      }
    ]);
    assert.deepEqual(body.related_modules.map((r) => r.slug), ["zz-lib-hindi"]);
    body.related_modules.forEach((r) => assert.deepEqual(Object.keys(r).sort(), RELATED_CARD_KEYS.slice().sort()));
    assert.deepEqual(body.previous, { slug: "zz-lib-earlier", title: "zz zz-lib-earlier", language: "en" });
    assert.deepEqual(body.next, { slug: "zz-lib-later", title: "zz zz-lib-later", language: "en" });

    const first = parseBody(await call(moduleRequest(memberA.token, "zz-lib-earlier")));
    assert.equal(first.previous, null);
    assert.equal(first.next.slug, "zz-lib-main");
    const hindi = parseBody(await call(moduleRequest(memberA.token, "zz-lib-hindi")));
    assert.equal(hindi.module.language, "hi");
    assert.equal(hindi.module.title, "zz हिंदी मॉड्यूल");
    assert.equal(hindi.previous, null);
    assert.equal(hindi.next, null);
  });

  test("member state is this member's only", async () => {
    const main = seeded.main;
    await store.upsertSavedItem({ user_id: memberB.id, item_kind: "learning_item", item_id: main.id, item_key: main.slug });
    await store.setLearningDeclaredCompletion(memberB.id, { content_key: main.slug, content_id: main.id, declared_completed_at: "2026-12-02T00:00:00.000Z" });
    await store.upsertRecentlyViewed({ user_id: memberB.id, item_kind: "learning_item", item_id: main.id, item_key: main.slug, viewed_at: "2026-12-03T00:00:00.000Z" });
    const a = parseBody(await call(moduleRequest(memberA.token, "zz-lib-main")));
    assert.deepEqual(a.member, { saved: false, progress: "not_started", last_viewed_at: null });
    const b = parseBody(await call(moduleRequest(memberB.token, "zz-lib-main")));
    assert.deepEqual(b.member, { saved: true, progress: "completed", last_viewed_at: "2026-12-03T00:00:00.000Z" });
  });

  test("opening records lesson_start once and refreshes last viewed; reloads add no events", async () => {
    const first = await call(activityPost(memberA.token, { action: "module_open", item_key: "zz-lib-main" }));
    assert.equal(first.statusCode, 200, first.body);
    assert.equal(parseBody(first).first_open, true);
    for (let i = 0; i < 3; i += 1) {
      const again = await call(activityPost(memberA.token, { action: "module_open", item_key: "zz-lib-main" }));
      assert.equal(parseBody(again).first_open, false);
    }
    const events = Array.from(store._activityEvents.values()).filter((e) => e.user_id === memberA.id);
    assert.deepEqual(events.map((e) => e.event_type), ["lesson_start"]);
    assert.equal(events[0].subject_key, "zz-lib-main");
    const body = parseBody(await call(moduleRequest(memberA.token, "zz-lib-main")));
    assert.equal(body.member.progress, "in_progress");
    assert.ok(body.member.last_viewed_at);
    assert.equal(Array.from((store._contentProgress || new Map()).values()).length, 0, "opening writes no progress row");
  });

  test("mark completed twice is safe, mark not completed works, and lesson_complete is written once", async () => {
    const one = parseBody(await call(activityPost(memberA.token, { action: "module_complete", item_key: "zz-lib-main" })));
    assert.equal(one.progress, "completed");
    assert.equal(one.changed, true);
    const declared = one.declared_completed_at;
    assert.ok(declared);
    const two = parseBody(await call(activityPost(memberA.token, { action: "module_complete", item_key: "zz-lib-main" })));
    assert.equal(two.changed, false);
    assert.equal(two.declared_completed_at, declared);

    const undo = parseBody(await call(activityPost(memberA.token, { action: "module_uncomplete", item_key: "zz-lib-main" })));
    assert.deepEqual([undo.progress, undo.declared_completed_at, undo.changed], ["in_progress", null, true]);
    const undoAgain = parseBody(await call(activityPost(memberA.token, { action: "module_uncomplete", item_key: "zz-lib-main" })));
    assert.equal(undoAgain.changed, false);
    await call(activityPost(memberA.token, { action: "module_complete", item_key: "zz-lib-main" }));

    const completes = Array.from(store._activityEvents.values()).filter((e) => e.event_type === "lesson_complete");
    assert.equal(completes.length, 1);
    const row = await store.getContentProgress(memberA.id, "learning_item", "zz-lib-main");
    assert.ok(row.declared_completed_at);
    assert.equal(row.completed, false, "measured completion is not touched");
    const view = parseBody(await call(moduleRequest(memberA.token, "zz-lib-main")));
    assert.equal(view.member.progress, "completed");
  });

  test("member A cannot read or change member B's progress", async () => {
    await call(activityPost(memberB.token, { action: "module_complete", item_key: "zz-lib-main" }));
    const forged = await call(
      activityPost(memberA.token, { action: "module_uncomplete", item_key: "zz-lib-main", user_id: memberB.id, member_id: memberB.id })
    );
    assert.equal(parseBody(forged).changed, false);
    const b = await store.getContentProgress(memberB.id, "learning_item", "zz-lib-main");
    assert.ok(b.declared_completed_at, "B is still completed");
    assert.equal(await store.getContentProgress(memberA.id, "learning_item", "zz-lib-main"), null);
    const a = parseBody(await call(moduleRequest(memberA.token, "zz-lib-main")));
    assert.equal(a.member.progress, "not_started");
  });

  test("open and complete refuse anything that is not a published free_member module, writing nothing", async () => {
    for (const slug of ["zz-lib-draft", "zz-lib-archived", "zz-lib-open", "zz-no-such", "<script>"]) {
      for (const action of ["module_open", "module_complete", "module_uncomplete"]) {
        const res = await call(activityPost(memberA.token, { action, item_key: slug }));
        assert.equal(res.statusCode, 404, action + " " + slug);
        assert.deepEqual(parseBody(res), { ok: false, error: "not_found" });
      }
    }
    assert.equal(Array.from((store._activityEvents || new Map()).values()).filter((e) => e.user_id === memberA.id).length, 0);
    assert.equal(Array.from((store._contentProgress || new Map()).values()).length, 0);
    assert.equal(Array.from((store._recentlyViewed || new Map()).values()).length, 0);
  });

  test("module actions need CSRF and count against the API rate limit", async () => {
    const res = await call(activityPost(memberA.token, { action: "module_complete", item_key: "zz-lib-main" }, { noCsrf: true }));
    assert.equal(res.statusCode, 403);
    assert.equal(await store.getContentProgress(memberA.id, "learning_item", "zz-lib-main"), null);

    reset(2);
    const statuses = [];
    for (let i = 0; i < 3; i += 1) {
      statuses.push((await call(activityPost(memberA.token, { action: "module_open", item_key: "zz-lib-main" }))).statusCode);
    }
    assert.deepEqual(statuses, [200, 200, 429]);
  });

  test("a module unpublished after being saved can still be unsaved", async () => {
    const saved = await call(activityPost(memberA.token, { action: "save", item_kind: "learning_item", item_key: "zz-lib-main" }));
    assert.equal(saved.statusCode, 200, saved.body);
    await store.updateModule(seeded.main.id, { publication_status: "unpublished" });
    assert.equal((await call(moduleRequest(memberA.token, "zz-lib-main"))).statusCode, 404);
    const removed = await call(activityPost(memberA.token, { action: "unsave", item_kind: "learning_item", item_key: "zz-lib-main" }));
    assert.equal(removed.statusCode, 200, removed.body);
    assert.equal((await store.listSavedLearningItemsForUser(memberA.id)).length, 0);
  });

  test("the generic event action no longer writes progress or events for an unpublished learning item", async () => {
    const draft = await store.getLearningItemBySlug("zz-lib-draft");
    for (const event of ["lesson_start", "lesson_complete", "content_saved"]) {
      const res = await call(
        activityPost(memberA.token, {
          action: "event",
          event_type: event,
          subject_kind: "learning_item",
          subject_key: "zz-lib-draft",
          subject_id: draft.id
        })
      );
      assert.equal(res.statusCode, 422, event);
    }
    assert.equal(Array.from((store._activityEvents || new Map()).values()).filter((e) => e.user_id === memberA.id).length, 0);
    assert.equal(Array.from((store._contentProgress || new Map()).values()).length, 0);
  });

  test("unknown activity actions list the module actions as allowed", async () => {
    const res = await call(activityPost(memberA.token, { action: "module_delete", item_key: "zz-lib-main" }));
    assert.equal(res.statusCode, 422);
    assert.deepEqual(parseBody(res).allowed.slice(-4), ["module_open", "module_complete", "module_uncomplete", "module_practice_open"]);
  });

  test("routing: view=module stays in the existing member catch-all; function count stays 9", async () => {
    const vercel = JSON.parse(fs.readFileSync(path.join(root, "vercel.json"), "utf8"));
    const rewrites = (vercel.rewrites || []).filter((r) => /\/api\/member\/learning|\/app\/learn/.test(r.source));
    assert.deepEqual(rewrites, [], "one-segment API address and a static page need no rewrite");
    const functions = listVercelFunctions(path.join(root, "api"));
    assert.equal(functions.length, 9, functions.join(", "));
    const res = await call({
      method: "GET",
      url: "/api/member/learning?view=module&m=zz-lib-main",
      query: { path: "learning", view: "module", m: "zz-lib-main" },
      headers: headersFor(memberA.token)
    });
    assert.equal(res.statusCode, 200, res.body);
  });
});

describe("activity service module actions (unit)", () => {
  test("setModuleCompletion and openModule never touch another member's rows", async () => {
    const store = createMemoryAuthStore();
    const { main } = await seedCatalog(store);
    const activity = createActivityService({ store });
    await activity.setModuleCompletion("user-b", { item_key: main.slug }, true);
    await activity.openModule("user-a", { item_key: main.slug });
    await activity.setModuleCompletion("user-a", { item_key: main.slug }, false);
    assert.ok((await store.getContentProgress("user-b", "learning_item", main.slug)).declared_completed_at);
    assert.equal(await store.getContentProgress("user-a", "learning_item", main.slug), null);
  });
});
