/**
 * Part 7 Step 9 — learning pathways admin: service rules (memory store) and
 * the pathway actions on /api/admin/modules (permission before data, CSRF).
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, test } from "node:test";
import { httpHarness } from "../helpers/admin-http.mjs";

const require = createRequire(import.meta.url);
const { createMemoryAuthStore } = require("../../api/_lib/auth-store-memory.js");
const { createAdminPathwaysService, parseModuleIds, MAX_MODULES } = require("../../api/_lib/admin-pathways-service.js");
const { actorFromResolved } = require("../../api/_lib/authorize.js");
const roles = require("../../api/_lib/roles.js");
const modulesRoute = require("../../api/_routes/admin/modules.js");

const STAFF_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const STAFF = actorFromResolved(
  { signed_in: true, user: { id: STAFF_ID }, session: { mfa_verified_at: "2026-12-22T09:00:00.000Z" } },
  [{ role: "staff" }]
);
const SECRET_TITLE = "zz Pathway PRIVATE-TITLE-4471";

/** A module straight in the store; status "published" makes it member-visible. */
async function seedModule(store, seq, status) {
  const domain = (await store.listKnowledgeDomains())[0];
  const row = await store.createModule({
    slug: "zz-path-mod-" + seq,
    title: "zz Path Module " + seq,
    language: "en",
    knowledge_domain_id: domain.id,
    sequence_number: seq,
    module_code: "CSL-KM-" + String(seq).padStart(3, "0")
  });
  if (status && status !== "draft") await store.updateModule(row.id, { publication_status: status });
  return row.id;
}

function makeService(store) {
  const audits = [];
  const logs = [];
  const service = createAdminPathwaysService({
    store,
    writeAudit: async (_s, row) => {
      audits.push(row);
      return store.writeAuditLog(row);
    },
    safeLog: (event, details) => logs.push({ event, details })
  });
  return { service, audits, logs };
}

async function setup() {
  const store = createMemoryAuthStore();
  const ctx = makeService(store);
  const ids = {
    a: await seedModule(store, 902, "published"),
    b: await seedModule(store, 903, "published"),
    c: await seedModule(store, 904, "published"),
    draft: await seedModule(store, 905, "draft"),
    archived: await seedModule(store, 906, "archived")
  };
  return Object.assign({ store, ids }, ctx);
}

async function created(ctx, fields) {
  const r = await ctx.service.createPathway(STAFF, { fields: Object.assign({ title: "zz Pathway One", language: "en" }, fields || {}) });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.pathway;
}

async function publishedPathway(ctx, moduleIds) {
  const p = await created(ctx);
  const set = await ctx.service.setModules(STAFF, p.id, { module_ids: moduleIds || [ctx.ids.a, ctx.ids.b] });
  assert.equal(set.status, 200, JSON.stringify(set.body));
  const sub = await ctx.service.submitForReview(STAFF, p.id, {});
  assert.equal(sub.status, 200, JSON.stringify(sub.body));
  const pub = await ctx.service.publish(STAFF, p.id, {});
  assert.equal(pub.status, 200, JSON.stringify(pub.body));
  return pub.body.pathway;
}

describe("pathway create and save: allow-lists and limits", () => {
  test("create needs title and en/hi language; unknown fields refused; slug derived and unique", async () => {
    const ctx = await setup();
    assert.equal((await ctx.service.createPathway(STAFF, {})).body.error, "fields_required");
    assert.equal((await ctx.service.createPathway(STAFF, { fields: { title: "", language: "en" } })).body.error, "title_required");
    assert.equal((await ctx.service.createPathway(STAFF, { fields: { title: "x", language: "fr" } })).body.error, "invalid_language");
    const extra = await ctx.service.createPathway(STAFF, { fields: { title: "x", language: "en", access_level: "open" } });
    assert.equal(extra.body.error, "field_not_allowed");
    assert.deepEqual(extra.body.fields, ["access_level"]);
    const price = await ctx.service.createPathway(STAFF, { fields: { title: "x", language: "en", price: 10 } });
    assert.equal(price.body.error, "field_not_allowed");
    assert.equal((await ctx.service.createPathway(STAFF, { fields: { title: "x".repeat(121), language: "en" } })).body.error, "too_long");
    assert.equal((await ctx.service.createPathway(STAFF, { fields: { title: "x", language: "en", summary: "s".repeat(501) } })).body.error, "too_long");
    assert.equal((await ctx.service.createPathway(STAFF, { fields: { title: "x", language: "en", slug: "Bad Slug" } })).body.error, "invalid_slug");

    const one = await created(ctx, { title: "zz Calm Mind Path" });
    assert.equal(one.slug, "zz-calm-mind-path");
    assert.equal(one.publication_status, "draft");
    assert.equal(one.access_level, "free_member");
    const two = await created(ctx, { title: "zz Calm Mind Path" });
    assert.equal(two.slug, "zz-calm-mind-path-2");
    const taken = await ctx.service.createPathway(STAFF, { fields: { title: "y", language: "hi", slug: "zz-calm-mind-path" } });
    assert.equal(taken.status, 409);
    assert.equal(taken.body.error, "slug_taken");
    const hindi = await created(ctx, { title: "zz शांत मन", language: "hi", slug: "zz-shant-man", summary: "zz सारांश" });
    assert.equal(hindi.language, "hi");
    assert.equal(hindi.summary, "zz सारांश");
  });

  test("audit rows carry counts and ids only, never the title or summary", async () => {
    const ctx = await setup();
    const p = await created(ctx, { title: SECRET_TITLE, summary: "zz PRIVATE-SUMMARY-91" });
    await ctx.service.savePathway(STAFF, p.id, { fields: { title: SECRET_TITLE + " 2" } });
    await ctx.service.setModules(STAFF, p.id, { module_ids: [ctx.ids.a, ctx.ids.b] });
    const text = JSON.stringify(ctx.audits);
    assert.doesNotMatch(text, /PRIVATE-TITLE|PRIVATE-SUMMARY/);
    assert.deepEqual(
      ctx.audits.map((a) => a.action),
      ["pathway_create", "pathway_save", "pathway_modules"]
    );
    assert.equal(ctx.audits[2].details.module_count, 2);
    assert.equal(ctx.audits.every((a) => a.resource_type === "learning_pathway" && a.resource_id === p.id), true);
  });

  test("stale editor: an old expected_updated_at is refused with 409", async () => {
    const ctx = await setup();
    const p = await created(ctx);
    const first = await ctx.service.savePathway(STAFF, p.id, { expected_updated_at: p.updated_at, fields: { title: "zz New" } });
    assert.equal(first.status, 200);
    const second = await ctx.service.savePathway(STAFF, p.id, { expected_updated_at: p.updated_at, fields: { title: "zz Other" } });
    assert.equal(second.status, 409);
    assert.equal(second.body.error, "stale");
    const setStale = await ctx.service.setModules(STAFF, p.id, { expected_updated_at: p.updated_at, module_ids: [ctx.ids.a] });
    assert.equal(setStale.status, 409);
  });

  test("slug cannot change while published; archived pathways cannot be edited", async () => {
    const ctx = await setup();
    const p = await publishedPathway(ctx);
    const slug = await ctx.service.savePathway(STAFF, p.id, { fields: { slug: "zz-other-slug" } });
    assert.equal(slug.body.error, "slug_locked");
    const marker = await ctx.service.savePathway(STAFF, p.id, { fields: { summary: "Draft [REVIEW NEEDED]" } });
    assert.equal(marker.body.error, "edit_refused");
    await ctx.service.archive(STAFF, p.id, {});
    assert.equal((await ctx.service.savePathway(STAFF, p.id, { fields: { title: "x" } })).body.error, "archived");
    assert.equal((await ctx.service.setModules(STAFF, p.id, { module_ids: [] })).body.error, "archived");
  });
});

describe("pathway module list", () => {
  test("order is preserved exactly as sent, and reordering works", async () => {
    const ctx = await setup();
    const p = await created(ctx);
    const first = await ctx.service.setModules(STAFF, p.id, { module_ids: [ctx.ids.c, ctx.ids.a, ctx.ids.draft, ctx.ids.b] });
    assert.deepEqual(first.body.pathway.module_ids, [ctx.ids.c, ctx.ids.a, ctx.ids.draft, ctx.ids.b]);
    assert.deepEqual(
      (await ctx.store.listPathwayItems([p.id])).map((r) => [r.learning_item_id, r.position]),
      [[ctx.ids.c, 1], [ctx.ids.a, 2], [ctx.ids.draft, 3], [ctx.ids.b, 4]]
    );
    const again = await ctx.service.setModules(STAFF, p.id, { module_ids: [ctx.ids.b, ctx.ids.c] });
    assert.deepEqual(again.body.pathway.module_ids, [ctx.ids.b, ctx.ids.c]);
    const got = await ctx.service.getPathway(p.id);
    assert.deepEqual(got.body.pathway.module_ids, [ctx.ids.b, ctx.ids.c]);
    assert.deepEqual(got.body.pathway.modules.map((m) => m.module_code), ["CSL-KM-903", "CSL-KM-904"]);
  });

  test("duplicate module ids are refused (not merged); only existing modules; at most 30", async () => {
    const ctx = await setup();
    const p = await created(ctx);
    const dup = await ctx.service.setModules(STAFF, p.id, { module_ids: [ctx.ids.a, ctx.ids.b, ctx.ids.a] });
    assert.equal(dup.status, 400);
    assert.equal(dup.body.error, "duplicate_module");
    const unknown = await ctx.service.setModules(STAFF, p.id, { module_ids: [ctx.ids.a, "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"] });
    assert.equal(unknown.body.error, "unknown_module");
    assert.equal((await ctx.service.setModules(STAFF, p.id, { module_ids: ["not-a-uuid"] })).body.error, "invalid_modules");
    assert.equal((await ctx.service.setModules(STAFF, p.id, { module_ids: "x" })).body.error, "invalid_modules");
    const many = Array.from({ length: MAX_MODULES + 1 }, (_, i) => "cccccccc-cccc-4ccc-8ccc-" + String(i).padStart(12, "0"));
    assert.equal(parseModuleIds(many).error.body.error, "too_many_modules");
    assert.equal(parseModuleIds(many.slice(0, 30)).value.length, 30);
    assert.deepEqual(await ctx.store.listPathwayItems([p.id]), [], "nothing written by a refused request");
  });

  test("an article (not a module) cannot be added", async () => {
    const ctx = await setup();
    const map = ctx.store._learningItems;
    const articleId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    map.set(articleId, { id: articleId, slug: "zz-article", title: "zz", item_kind: "article", publication_status: "published", is_published: true });
    const p = await created(ctx);
    assert.equal((await ctx.service.setModules(STAFF, p.id, { module_ids: [ctx.ids.a, articleId] })).body.error, "unknown_module");
  });
});

describe("pathway workflow and publish rule", () => {
  test("publish needs title, slug, at least 2 modules and at least 2 published right now", async () => {
    const ctx = await setup();
    const p = await created(ctx);
    assert.equal((await ctx.service.submitForReview(STAFF, p.id, {})).body.error, "submit_blocked");
    await ctx.service.setModules(STAFF, p.id, { module_ids: [ctx.ids.a, ctx.ids.draft, ctx.ids.archived] });
    assert.equal((await ctx.service.submitForReview(STAFF, p.id, {})).status, 200);
    const blocked = await ctx.service.publish(STAFF, p.id, {});
    assert.equal(blocked.status, 400);
    assert.equal(blocked.body.error, "publish_blocked");
    assert.deepEqual(blocked.body.missing, ["at least 2 published modules"]);
    await ctx.service.backToDraft(STAFF, p.id, {});
    await ctx.service.setModules(STAFF, p.id, { module_ids: [ctx.ids.a, ctx.ids.draft, ctx.ids.b] });
    await ctx.service.submitForReview(STAFF, p.id, {});
    const ok = await ctx.service.publish(STAFF, p.id, {});
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.pathway.publication_status, "published");
    assert.equal(ok.body.pathway.published_module_count, 2);
    assert.equal(ok.body.pathway.module_count, 3, "a draft module may stay in the list");
  });

  test("[REVIEW NEEDED] in the title or summary blocks publish", async () => {
    const ctx = await setup();
    const p = await created(ctx, { summary: "zz [Review Needed] wording" });
    await ctx.service.setModules(STAFF, p.id, { module_ids: [ctx.ids.a, ctx.ids.b] });
    await ctx.service.submitForReview(STAFF, p.id, {});
    const r = await ctx.service.publish(STAFF, p.id, {});
    assert.equal(r.body.error, "publish_blocked");
    assert.deepEqual(r.body.review_markers, ["summary"]);
  });

  test("a published pathway must keep 2 published modules; status transitions are checked", async () => {
    const ctx = await setup();
    const p = await publishedPathway(ctx);
    const cut = await ctx.service.setModules(STAFF, p.id, { module_ids: [ctx.ids.a, ctx.ids.draft] });
    assert.equal(cut.body.error, "edit_refused");
    const fine = await ctx.service.setModules(STAFF, p.id, { module_ids: [ctx.ids.b, ctx.ids.a, ctx.ids.c] });
    assert.equal(fine.status, 200);
    assert.equal((await ctx.service.publish(STAFF, p.id, {})).body.error, "invalid_status");
    assert.equal((await ctx.service.submitForReview(STAFF, p.id, {})).body.error, "invalid_status");
    assert.equal((await ctx.service.unpublish(STAFF, p.id, {})).body.pathway.publication_status, "unpublished");
    assert.equal((await ctx.service.unpublish(STAFF, p.id, {})).body.error, "not_published");
    assert.equal((await ctx.service.archive(STAFF, p.id, {})).body.pathway.publication_status, "archived");
    assert.equal((await ctx.service.archive(STAFF, p.id, {})).body.error, "invalid_status");
    assert.equal((await ctx.service.backToDraft(STAFF, p.id, {})).body.pathway.publication_status, "draft");
    assert.equal((await ctx.service.backToDraft(STAFF, p.id, {})).body.error, "invalid_status");
  });

  test("list shows counts; status filter is allow-listed", async () => {
    const ctx = await setup();
    await publishedPathway(ctx, [ctx.ids.a, ctx.ids.b, ctx.ids.draft]);
    await created(ctx, { title: "zz Second" });
    const all = await ctx.service.listPathways({});
    assert.equal(all.body.pathways.length, 2);
    const pub = all.body.pathways.find((p) => p.publication_status === "published");
    assert.equal(pub.module_count, 3);
    assert.equal(pub.published_module_count, 2);
    assert.equal((await ctx.service.listPathways({ status: "draft" })).body.pathways.length, 1);
    assert.equal((await ctx.service.listPathways({ status: "live" })).body.error, "invalid_status");
  });
});

// ---------------------------------------------------------------------------

const PATHWAY_STORE_METHODS = [
  "listPathwaysAdmin",
  "getPathwayById",
  "findPathwayBySlug",
  "createPathway",
  "updatePathway",
  "listPathwayItems",
  "replacePathwayItems",
  "listModuleStatusByIds"
];

const PATHWAY_POSTS = [
  ["pathway_create", { fields: { title: "zz HTTP Path", language: "en" } }],
  ["pathway_save", { id: STAFF_ID, fields: { title: "x" } }],
  ["pathway_set_modules", { id: STAFF_ID, module_ids: [] }],
  ["pathway_submit_for_review", { id: STAFF_ID }],
  ["pathway_back_to_draft", { id: STAFF_ID }],
  ["pathway_publish", { id: STAFF_ID }],
  ["pathway_unpublish", { id: STAFF_ID }],
  ["pathway_archive", { id: STAFF_ID }]
];

function getModules(h, token, query) {
  const qs = new URLSearchParams(query).toString();
  return h.call({ method: "GET", token, url: "/api/admin/modules?" + qs, query: Object.assign({ path: ["modules"] }, query) });
}

function postModules(h, token, body, extra) {
  return h.call(Object.assign({ method: "POST", token, url: "/api/admin/modules", query: { path: ["modules"] }, body }, extra || {}));
}

describe("HTTP pathway actions on /api/admin/modules — permission before data", () => {
  test("permissions: edit actions need module:edit, publish/unpublish/archive need module:publish", () => {
    assert.equal(modulesRoute.permissionForAction("pathway_create"), "module:edit");
    assert.equal(modulesRoute.permissionForAction("pathway_save"), "module:edit");
    assert.equal(modulesRoute.permissionForAction("pathway_set_modules"), "module:edit");
    assert.equal(modulesRoute.permissionForAction("pathway_submit_for_review"), "module:edit");
    assert.equal(modulesRoute.permissionForAction("pathway_back_to_draft"), "module:review");
    assert.equal(modulesRoute.permissionForAction("pathway_publish"), "module:publish");
    assert.equal(modulesRoute.permissionForAction("pathway_unpublish"), "module:publish");
    assert.equal(modulesRoute.permissionForAction("pathway_archive"), "module:publish");
    assert.equal(modulesRoute.permissionForAction("pathway_delete"), null);
  });

  test("signed out, member, expert and staff without MFA are refused; no pathway store method runs", async () => {
    const h = await httpHarness({ spy: PATHWAY_STORE_METHODS });
    const member = await h.user("member.path@curesoullife.test", null, false);
    const expert = await h.user("expert.path@curesoullife.test", "expert", true);
    const staffNoMfa = await h.user("staff.nomfa.path@curesoullife.test", "staff", false);

    assert.equal((await getModules(h, null, { view: "pathways" })).status, 401);
    for (const [action, body] of PATHWAY_POSTS) {
      assert.equal((await postModules(h, null, Object.assign({ action }, body))).status, 401, action);
      for (const [who, token, error] of [
        ["member", member.token, "forbidden"],
        ["expert", expert.token, "forbidden"],
        ["staff without MFA", staffNoMfa.token, "mfa_required"]
      ]) {
        const r = await postModules(h, token, Object.assign({ action }, body));
        assert.equal(r.status, 403, action + " " + who);
        assert.equal(r.body.error, error, action + " " + who);
      }
    }
    for (const view of ["pathways", "pathway"]) {
      for (const token of [member.token, expert.token, staffNoMfa.token]) {
        assert.equal((await getModules(h, token, { view, id: STAFF_ID })).status, 403);
      }
    }
    assert.deepEqual(h.calls, [], "no pathway data may be read before the permission check");
  });

  test("staff with MFA but without the action's permission: 403 before the pathway is loaded", async () => {
    const h = await httpHarness({ spy: PATHWAY_STORE_METHODS });
    const staff = await h.user("staff.perm.path@curesoullife.test", "staff", true);
    const made = await postModules(h, staff.token, { action: "pathway_create", fields: { title: "zz Perm Path", language: "en" } });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const id = made.body.pathway.id;

    const saved = roles.PERMISSIONS["module:publish"];
    roles.PERMISSIONS["module:publish"] = ["admin"];
    try {
      h.calls.length = 0;
      for (const action of ["pathway_publish", "pathway_unpublish", "pathway_archive"]) {
        const r = await postModules(h, staff.token, { action, id });
        assert.equal(r.status, 403, action);
        assert.equal(r.body.error, "forbidden");
      }
      assert.deepEqual(h.calls, []);
    } finally {
      roles.PERMISSIONS["module:publish"] = saved;
    }

    const savedEdit = roles.PERMISSIONS["module:edit"];
    roles.PERMISSIONS["module:edit"] = ["admin"];
    try {
      h.calls.length = 0;
      for (const action of ["pathway_create", "pathway_save", "pathway_set_modules", "pathway_submit_for_review"]) {
        const r = await postModules(h, staff.token, { action, id, fields: { title: "x", language: "en" }, module_ids: [] });
        assert.equal(r.status, 403, action);
      }
      assert.deepEqual(h.calls, []);
    } finally {
      roles.PERMISSIONS["module:edit"] = savedEdit;
    }
  });

  test("CSRF is required for every pathway action; GET views work for staff and are no-store", async () => {
    const h = await httpHarness({ spy: PATHWAY_STORE_METHODS });
    const staff = await h.user("staff.csrf.path@curesoullife.test", "staff", true);
    for (const [action, body] of PATHWAY_POSTS) {
      h.calls.length = 0;
      const r = await postModules(h, staff.token, Object.assign({ action }, body), { csrf: false });
      assert.equal(r.status, 403, action);
      assert.deepEqual(h.calls, [], action + " ran a store method without CSRF");
    }
    const made = await postModules(h, staff.token, { action: "pathway_create", fields: { title: "zz CSRF Path", language: "hi" } });
    assert.equal(made.status, 201);
    const list = await getModules(h, staff.token, { view: "pathways" });
    assert.equal(list.status, 200);
    assert.match(String(list.headers["cache-control"]), /no-store/);
    assert.equal(list.body.pathways.length, 1);
    assert.deepEqual(Object.keys(list.body.permissions).sort(), ["edit", "publish", "review"]);
    const one = await getModules(h, staff.token, { view: "pathway", id: made.body.pathway.id });
    assert.equal(one.status, 200);
    assert.equal(one.body.pathway.language, "hi");
    const missing = await getModules(h, staff.token, { view: "pathway", id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" });
    assert.equal(missing.status, 404);
  });
});
