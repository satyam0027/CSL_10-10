/**
 * Part 7 Step 9 — member pathway views on /api/member/learning:
 * view=pathways and view=pathway&p=<slug>, plus the module page "Part of" list.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, test } from "node:test";
import { httpHarness } from "../helpers/admin-http.mjs";

const require = createRequire(import.meta.url);
const { createMemoryAuthStore } = require("../../api/_lib/auth-store-memory.js");
const {
  createLearningLibraryService,
  CARD_KEYS,
  PATHWAY_LIST_KEYS,
  PATHWAY_KEYS,
  PATHWAY_NEXT_KEYS,
  PATHWAY_PART_OF_KEYS
} = require("../../api/_lib/learning-library-service.js");
const learningRoute = require("../../api/_routes/member/learning.js");

const USER_A = { id: "11111111-1111-4111-8111-111111111111" };
const USER_B = { id: "22222222-2222-4222-8222-222222222222" };
const LESSON = "zz PRIVATE-LESSON-TEXT-55";

async function seedModule(store, seq, status, extra) {
  const domain = (await store.listKnowledgeDomains())[0];
  const row = await store.createModule({
    slug: "zz-pw-" + seq,
    title: "zz Pathway Module " + seq,
    summary: "zz summary " + seq,
    language: "en",
    knowledge_domain_id: domain.id,
    sequence_number: seq,
    module_code: "CSL-KM-" + String(seq).padStart(3, "0"),
    estimated_minutes: 10
  });
  await store.updateModule(
    row.id,
    Object.assign({ publication_status: status || "published", written_content: LESSON, author_name: "zz Author" }, extra || {})
  );
  return row.id;
}

async function seedPathway(store, slug, status, moduleIds, extra) {
  const row = await store.createPathway(Object.assign({ slug, title: "zz " + slug, description: "zz about " + slug, language: "en" }, extra || {}));
  await store.replacePathwayItems(row.id, moduleIds);
  if (status && status !== "draft") await store.updatePathway(row.id, { publication_status: status });
  return row.id;
}

async function complete(store, user, moduleId) {
  const row = store._learningItems.get(moduleId);
  await store.setLearningDeclaredCompletion(user.id, {
    content_key: row.slug,
    content_id: row.id,
    declared_completed_at: "2026-12-20T10:00:00.000Z"
  });
}

async function catalog() {
  const store = createMemoryAuthStore();
  const m = {
    m902: await seedModule(store, 902),
    m903: await seedModule(store, 903),
    m904: await seedModule(store, 904, "unpublished"),
    m905: await seedModule(store, 905),
    m906: await seedModule(store, 906, "draft")
  };
  const p = {
    main: await seedPathway(store, "zz-path-main", "published", [m.m905, m.m904, m.m902, m.m906, m.m903]),
    draft: await seedPathway(store, "zz-path-draft", "draft", [m.m902, m.m903]),
    review: await seedPathway(store, "zz-path-review", "in_review", [m.m902, m.m903]),
    unpublished: await seedPathway(store, "zz-path-unpub", "unpublished", [m.m902, m.m903]),
    archived: await seedPathway(store, "zz-path-archived", "archived", [m.m902, m.m903]),
    empty: await seedPathway(store, "zz-path-empty", "published", [m.m904, m.m906])
  };
  return { store, m, p, service: createLearningLibraryService(store) };
}

describe("member pathway page (view=pathway)", () => {
  test("draft, in review, unpublished, archived, unknown, malformed and empty pathways all get the same 404", async () => {
    const { service } = await catalog();
    for (const slug of ["zz-path-draft", "zz-path-review", "zz-path-unpub", "zz-path-archived", "zz-path-none", "zz-path-empty", "", "ZZ-Bad", "../x", "a".repeat(81)]) {
      const r = await service.pathwayForMember(USER_A, slug);
      assert.equal(r.status, 404, slug);
      assert.deepEqual(r.body, { ok: false, error: "not_found" }, slug);
    }
    const moduleMissing = await service.moduleForMember(USER_A, "zz-nope");
    assert.deepEqual(moduleMissing.body, (await service.pathwayForMember(USER_A, "zz-nope")).body, "same 404 as modules");
  });

  test("order is preserved; unpublished and draft modules are skipped and not counted", async () => {
    const { service } = await catalog();
    const r = await service.pathwayForMember(USER_A, "zz-path-main");
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.modules.map((c) => c.slug), ["zz-pw-905", "zz-pw-902", "zz-pw-903"]);
    assert.deepEqual(r.body.progress, { completed: 0, total: 3 });
    assert.deepEqual(r.body.next, { slug: "zz-pw-905", title: "zz Pathway Module 905", language: "en", href: "/app/learn/module/?m=zz-pw-905" });
    assert.deepEqual(Object.keys(r.body.pathway), PATHWAY_KEYS);
    assert.deepEqual(Object.keys(r.body.next), PATHWAY_NEXT_KEYS);
  });

  test("module cards use the library card keys and never carry lesson text or staff fields", async () => {
    const { service } = await catalog();
    const r = await service.pathwayForMember(USER_A, "zz-path-main");
    r.body.modules.forEach((c) => assert.deepEqual(Object.keys(c), CARD_KEYS));
    const text = JSON.stringify(r.body);
    assert.doesNotMatch(text, /PRIVATE-LESSON|written|author|approved|rights|content_version|publication_status/);
  });

  test("progress X of N counts only this member's declared completions; next skips completed modules", async () => {
    const { store, m, service } = await catalog();
    await complete(store, USER_A, m.m905);
    await complete(store, USER_A, m.m904);
    await complete(store, USER_B, m.m902);
    await complete(store, USER_B, m.m903);
    const a = await service.pathwayForMember(USER_A, "zz-path-main");
    assert.deepEqual(a.body.progress, { completed: 1, total: 3 }, "the unpublished module completion is not counted");
    assert.equal(a.body.modules[0].progress, "completed");
    assert.equal(a.body.next.slug, "zz-pw-902");
    const b = await service.pathwayForMember(USER_B, "zz-path-main");
    assert.deepEqual(b.body.progress, { completed: 2, total: 3 });
    assert.equal(b.body.next.slug, "zz-pw-905");
    await complete(store, USER_B, m.m905);
    const done = await service.pathwayForMember(USER_B, "zz-path-main");
    assert.deepEqual(done.body.progress, { completed: 3, total: 3 });
    assert.equal(done.body.next, null);
  });

  test("a row marked as another member's is ignored even if the store returns it", async () => {
    const { store, m, service } = await catalog();
    store.listLearningProgressForUser = async () => [
      {
        user_id: USER_B.id,
        content_kind: "learning_item",
        content_key: "zz-pw-905",
        content_id: m.m905,
        declared_completed_at: "2026-12-20T10:00:00.000Z"
      }
    ];
    const a = await service.pathwayForMember(USER_A, "zz-path-main");
    assert.equal(a.body.progress.completed, 0);
    assert.equal(a.body.modules[0].progress, "not_started");
    const list = await service.pathwaysForMember(USER_A);
    assert.equal(list.body.pathways[0].completed, 0);
  });
});

describe("member pathway list (view=pathways)", () => {
  test("only published pathways with at least one published module; X of N per member", async () => {
    const { store, m, service } = await catalog();
    await complete(store, USER_A, m.m903);
    const r = await service.pathwaysForMember(USER_A);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.pathways, [
      {
        slug: "zz-path-main",
        title: "zz zz-path-main",
        summary: "zz about zz-path-main",
        language: "en",
        completed: 1,
        total: 3,
        href: "/app/learn/pathway/?p=zz-path-main"
      }
    ]);
    assert.deepEqual(Object.keys(r.body.pathways[0]), PATHWAY_LIST_KEYS);
    const b = await service.pathwaysForMember(USER_B);
    assert.equal(b.body.pathways[0].completed, 0);
  });

  test("no published pathways: an empty list, and no signed-in user is 401 before any read", async () => {
    const store = createMemoryAuthStore();
    const service = createLearningLibraryService(store);
    assert.deepEqual((await service.pathwaysForMember(USER_A)).body, { ok: true, view: "pathways", pathways: [] });
    let reads = 0;
    const counting = new Proxy(store, {
      get(target, prop) {
        const v = target[prop];
        if (typeof v === "function" && !String(prop).startsWith("_")) {
          return (...args) => {
            reads += 1;
            return v.apply(target, args);
          };
        }
        return v;
      }
    });
    const s2 = createLearningLibraryService(counting);
    assert.equal((await s2.pathwaysForMember(null)).status, 401);
    assert.equal((await s2.pathwayForMember(null, "zz-path-main")).status, 401);
    assert.equal((await s2.pathwayForMember(USER_A, "../bad")).status, 404);
    assert.equal(reads, 0);
  });
});

describe("module page: Part of", () => {
  test("lists only published pathways that contain the module", async () => {
    const { service } = await catalog();
    const r = await service.moduleForMember(USER_A, "zz-pw-902");
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.pathways, [{ slug: "zz-path-main", title: "zz zz-path-main", language: "en", href: "/app/learn/pathway/?p=zz-path-main" }]);
    assert.deepEqual(Object.keys(r.body.pathways[0]), PATHWAY_PART_OF_KEYS);
    const none = await service.moduleForMember(USER_A, "zz-pw-905");
    assert.equal(none.body.pathways.length, 1);
  });
});

describe("HTTP /api/member/learning pathway views", () => {
  test("allowed views include pathways and pathway; anything else is 422", () => {
    assert.deepEqual(learningRoute.VIEWS, ["library", "module", "pathways", "pathway"]);
  });

  test("signed out 401; member gets list and page; draft 404; no-store", async () => {
    const h = await httpHarness();
    const m902 = await seedModule(h.store, 902);
    const m903 = await seedModule(h.store, 903);
    await seedPathway(h.store, "zz-http-path", "published", [m903, m902]);
    await seedPathway(h.store, "zz-http-draft", "draft", [m903, m902]);
    const member = await h.user("member.pathways@curesoullife.test", null, false);

    const call = (token, query) =>
      h.call({
        method: "GET",
        token,
        router: "member",
        url: "/api/member/learning?" + new URLSearchParams(query).toString(),
        query: Object.assign({ path: ["learning"] }, query)
      });

    assert.equal((await call(null, { view: "pathways" })).status, 401);
    assert.equal((await call(null, { view: "pathway", p: "zz-http-path" })).status, 401);
    const list = await call(member.token, { view: "pathways" });
    assert.equal(list.status, 200, JSON.stringify(list.body));
    assert.match(String(list.headers["cache-control"]), /no-store/);
    assert.deepEqual(list.body.pathways.map((p) => [p.slug, p.completed, p.total]), [["zz-http-path", 0, 2]]);
    const page = await call(member.token, { view: "pathway", p: "zz-http-path" });
    assert.equal(page.status, 200);
    assert.deepEqual(page.body.modules.map((c) => c.slug), ["zz-pw-903", "zz-pw-902"]);
    const draft = await call(member.token, { view: "pathway", p: "zz-http-draft" });
    assert.equal(draft.status, 404);
    assert.deepEqual(draft.body, { ok: false, error: "not_found" });
    const bad = await call(member.token, { view: "pathway_admin" });
    assert.equal(bad.status, 422);
  });

  test("a store failure is a 500 'unavailable' with a short logged reason", async () => {
    const h = await httpHarness();
    const member = await h.user("member.pathfail@curesoullife.test", null, false);
    h.store.listPublishedPathways = async () => {
      const err = new Error("boom PRIVATE-DETAIL");
      err.code = "XX000";
      throw err;
    };
    const lines = [];
    const saved = { info: console.info, warn: console.warn, log: console.log, error: console.error };
    console.info = console.warn = console.log = console.error = (...args) =>
      lines.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
    let r;
    try {
      r = await h.call({ method: "GET", token: member.token, router: "member", url: "/api/member/learning?view=pathways", query: { path: ["learning"], view: "pathways" } });
    } finally {
      Object.assign(console, saved);
    }
    assert.equal(r.status, 500);
    assert.deepEqual(r.body, { ok: false, error: "unavailable" });
    assert.ok(lines.some((l) => l.includes("pathways_failed")), lines.join("\n"));
    assert.doesNotMatch(lines.join("\n"), /PRIVATE-DETAIL/);
  });
});
