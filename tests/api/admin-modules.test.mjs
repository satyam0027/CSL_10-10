/**
 * Part 7 Step 2A — admin learning modules (server side).
 * Service rules with the memory store, then the HTTP route: permission before
 * data, CSRF, no-store, Vercel-style routing and the function count.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

const { createMemoryAuthStore } = require("../../api/_lib/auth-store-memory.js");
const {
  createAdminModulesService,
  requiredGaps,
  EDITABLE_FIELDS
} = require("../../api/_lib/admin-modules-service.js");
const {
  isPublishedModule,
  memberMayOpenModule,
  filterPublishedModules
} = require("../../api/_lib/learning-visibility.js");
const roles = require("../../api/_lib/roles.js");
const { actorFromResolved, requirePermission } = require("../../api/_lib/authorize.js");
const adminRouter = require("../../api/admin/[...path].js");
const modulesRoute = require("../../api/_routes/admin/modules.js");
const { resetRuntimeForTests } = require("../../api/_lib/runtime.js");
const { issueCsrf, CSRF_COOKIE, CSRF_HEADER } = require("../../api/_lib/csrf.js");
const { SESSION_COOKIE } = require("../../api/_lib/session-cookie.js");
const { createRateLimiter } = require("../../api/_lib/rate-limit.js");
const { totp } = require("../../api/_lib/totp.js");

const STAFF_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SECRET_TEXT = "PRIVATE-CONTENT-zz-7731";
const NOW = new Date("2026-12-19T10:00:00.000Z");

function actor(userId, roleRows, mfa) {
  return actorFromResolved(
    {
      signed_in: true,
      user: { id: userId },
      session: { mfa_verified_at: mfa ? "2026-12-19T09:00:00.000Z" : null }
    },
    roleRows
  );
}

const STAFF = actor(STAFF_ID, [{ role: "staff" }], true);

function makeService() {
  const store = createMemoryAuthStore();
  const audits = [];
  const logs = [];
  const service = createAdminModulesService({
    store: store,
    writeAudit: async (_s, row) => {
      audits.push(row);
      return store.writeAuditLog(row);
    },
    safeLog: (event, details) => logs.push({ event, details }),
    now: () => NOW
  });
  return { store, service, audits, logs };
}

async function taxonomy(store) {
  const domains = await store.listKnowledgeDomains();
  const dimensions = await store.listHosDimensions();
  return { domain: domains[0], domains, dimension: dimensions[0], dimensions };
}

function completeFields(domainId) {
  return {
    summary: "A short synthetic summary.",
    knowledge_domain_id: domainId,
    written_content: "## Heading\n\nSynthetic body text with **bold** and [a source](https://example.org/a).",
    key_insights: ["First insight", "Second insight"],
    reflection_questions: ["What did you notice?"],
    daily_action: "Take one slow breath before lunch.",
    references: ["Synthetic Book (2020)", "https://example.org/paper"],
    estimated_minutes: 12,
    knowledge_types: ["practical_exercise", "founder_perspective"],
    author_name: "zz Author",
    reviewer_name: "zz Reviewer",
    last_reviewed_at: "2026-12-18",
    rights_confirmed: true
  };
}

async function createDraft(service, title, extra) {
  const result = await service.createModule(
    STAFF,
    { fields: Object.assign({ title: title || "zz Module", language: "en" }, extra || {}) }
  );
  assert.equal(result.status, 201, JSON.stringify(result.body));
  return result.body.module;
}

/** Draft with every required field and one dimension. */
async function readyDraft(ctx, title) {
  const { domain, dimension } = await taxonomy(ctx.store);
  const mod = await createDraft(ctx.service, title || "zz Ready Module");
  const saved = await ctx.service.saveModule(STAFF, mod.id, { fields: completeFields(domain.id) });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const linked = await ctx.service.setLinks(STAFF, mod.id, { dimension_ids: [dimension.id] });
  assert.equal(linked.status, 200, JSON.stringify(linked.body));
  return linked.body.module;
}

async function publishedModule(ctx, title) {
  const mod = await readyDraft(ctx, title);
  const submitted = await ctx.service.submitForReview(STAFF, mod.id, {});
  assert.equal(submitted.status, 200, JSON.stringify(submitted.body));
  const published = await ctx.service.publish(STAFF, mod.id, {});
  assert.equal(published.status, 200, JSON.stringify(published.body));
  return published.body.module;
}

function seedArticle(store, slug) {
  const map = store._learningItems || (store._learningItems = new Map());
  const id = "bbbbbbbb-bbbb-4bbb-8bbb-" + String(map.size + 1).padStart(12, "0");
  map.set(id, {
    id,
    slug,
    title: "Article " + slug,
    item_kind: "article",
    is_published: true,
    publication_status: "published",
    created_at: NOW.toISOString()
  });
  return id;
}

// ---------------------------------------------------------------------------

describe("module permissions (no new roles)", () => {
  test("module:edit, module:review, module:publish and ip:manage are staff and admin only", () => {
    for (const perm of ["module:edit", "module:review", "module:publish", "ip:manage"]) {
      assert.deepEqual(roles.PERMISSIONS[perm], ["staff", "admin"], perm);
      assert.equal(roles.hasPermission([{ role: "staff" }], perm), true);
      assert.equal(roles.hasPermission([{ role: "admin" }], perm), true);
      assert.equal(roles.hasPermission([{ role: "expert" }], perm), false);
      assert.equal(roles.hasPermission([{ role: "daily_member" }], perm), false);
      assert.equal(roles.hasPermission([{ role: "free_member" }], perm), false);
    }
    assert.equal(requirePermission(actor(STAFF_ID, [{ role: "staff" }], false), "module:edit").status, 403);
    assert.equal(
      requirePermission(actor(STAFF_ID, [{ role: "staff" }], false), "module:edit").body.error,
      "mfa_required"
    );
  });

  test("every action maps to a permission; unknown actions map to nothing", () => {
    const map = modulesRoute.ACTION_PERMISSIONS;
    assert.deepEqual(Object.keys(map).sort(), [
      "archive",
      "back_to_draft",
      "create",
      "get_checkin_areas",
      "import_check",
      "import_commit",
      "pathway_archive",
      "pathway_back_to_draft",
      "pathway_create",
      "pathway_publish",
      "pathway_save",
      "pathway_set_modules",
      "pathway_submit_for_review",
      "pathway_unpublish",
      "preview",
      "publish",
      "save",
      "set_checkin_areas",
      "set_links",
      "submit_for_review",
      "unpublish"
    ]);
    assert.equal(modulesRoute.permissionForAction("get_checkin_areas"), "module:edit");
    assert.equal(modulesRoute.permissionForAction("set_checkin_areas"), "module:edit");
    assert.equal(modulesRoute.permissionForAction("import_check"), "module:edit");
    assert.equal(modulesRoute.permissionForAction("import_commit"), "module:edit");
    assert.equal(modulesRoute.permissionForAction("publish"), "module:publish");
    assert.equal(modulesRoute.permissionForAction("back_to_draft"), "module:review");
    assert.equal(modulesRoute.permissionForAction("save"), "module:edit");
    assert.equal(modulesRoute.permissionForAction("delete"), null);
    assert.equal(modulesRoute.permissionForAction("__proto__"), null);
    assert.equal(modulesRoute.permissionForAction("toString"), null);
  });
});

describe("learning visibility helpers", () => {
  test("only published modules are visible; member may open open/free_member modules", () => {
    const pub = { item_kind: "module", publication_status: "published", is_published: true, access_level: "free_member" };
    const open = Object.assign({}, pub, { access_level: "open" });
    const draft = Object.assign({}, pub, { publication_status: "draft", is_published: false });
    const article = Object.assign({}, pub, { item_kind: "article" });
    const conflict = Object.assign({}, pub, { is_published: false });
    const odd = Object.assign({}, pub, { access_level: "daily_member" });
    assert.equal(isPublishedModule(pub), true);
    assert.equal(isPublishedModule(draft), false);
    assert.equal(isPublishedModule(article), false);
    assert.equal(isPublishedModule(conflict), false);
    assert.equal(isPublishedModule(null), false);
    assert.equal(memberMayOpenModule(pub), true);
    assert.equal(memberMayOpenModule(open), true);
    assert.equal(memberMayOpenModule(draft), false);
    assert.equal(memberMayOpenModule(odd), false);
    assert.deepEqual(filterPublishedModules([pub, draft, article, open]), [pub, open]);
    assert.deepEqual(filterPublishedModules(null), []);
  });
});

describe("create draft", () => {
  test("auto sequence, CSL-KM code, slug from title, fixed draft values", async () => {
    const { service, audits } = makeService();
    const first = await createDraft(service, "Breathing Basics");
    assert.equal(first.sequence_number, 1);
    assert.equal(first.module_code, "CSL-KM-001");
    assert.equal(first.slug, "breathing-basics");
    assert.equal(first.publication_status, "draft");
    assert.equal(first.access_level, "free_member");
    assert.equal(first.is_published, false);
    assert.equal(first.content_version, 1);

    const second = await createDraft(service, "Breathing Basics");
    assert.equal(second.module_code, "CSL-KM-002");
    assert.equal(second.slug, "breathing-basics-2");

    const seventh = await createDraft(service, "Seven", { sequence_number: 7 });
    assert.equal(seventh.module_code, "CSL-KM-007");
    const next = await createDraft(service, "After seven");
    assert.equal(next.sequence_number, 8);

    const hindi = await createDraft(service, "ध्यान का अभ्यास", { language: "hi" });
    assert.equal(hindi.slug, "csl-km-009");
    assert.equal(hindi.language, "hi");

    assert.equal(audits.filter((a) => a.action === "module_create").length, 5);
    assert.equal(audits[0].resource_type, "learning_module");
  });

  test("refusals: duplicate sequence, bad or taken slug, title, language, domain, unknown field", async () => {
    const { service, store } = makeService();
    await createDraft(service, "One", { slug: "zz-one", sequence_number: 3 });
    const cases = [
      [{ title: "Dup", language: "en", sequence_number: 3 }, 409, "sequence_taken"],
      [{ title: "Dup", language: "en", sequence_number: 0 }, 400, "invalid_sequence"],
      [{ title: "Dup", language: "en", sequence_number: 1000 }, 400, "invalid_sequence"],
      [{ title: "Dup", language: "en", sequence_number: 2.5 }, 400, "invalid_sequence"],
      [{ title: "Dup", language: "en", slug: "zz-one" }, 409, "slug_taken"],
      [{ title: "Dup", language: "en", slug: "Bad Slug" }, 400, "invalid_slug"],
      [{ title: "Dup", language: "en", slug: "a--b" }, 400, "invalid_slug"],
      [{ title: "x".repeat(121), language: "en" }, 400, "too_long"],
      [{ title: "   ", language: "en" }, 400, "title_required"],
      [{ title: "Dup", language: "fr" }, 400, "invalid_language"],
      [{ title: "Dup" }, 400, "invalid_language"],
      [{ title: "Dup", language: "en", knowledge_domain_id: "11111111-1111-4111-8111-111111111111" }, 400, "invalid_domain"],
      [{ title: "Dup", language: "en", knowledge_domain_id: "not-a-uuid" }, 400, "invalid_domain"],
      [{ title: "Dup", language: "en", publication_status: "published" }, 400, "field_not_allowed"],
      [{ title: "Dup", language: "en", item_kind: "article" }, 400, "field_not_allowed"],
      [{ title: "Dup", language: "en", access_level: "open" }, 400, "field_not_allowed"],
      [{ title: "Dup", language: "en", module_code: "CSL-KM-500" }, 400, "field_not_allowed"]
    ];
    for (const [fields, status, error] of cases) {
      const result = await service.createModule(STAFF, { fields });
      assert.equal(result.status, status, JSON.stringify(fields));
      assert.equal(result.body.error, error, JSON.stringify(fields));
    }
    assert.equal((await service.createModule(STAFF, {})).body.error, "fields_required");
    const { domain } = await taxonomy(store);
    const withDomain = await createDraft(service, "With domain", { knowledge_domain_id: domain.id });
    assert.equal(withDomain.knowledge_domain_id, domain.id);
  });

  test("a sequence used by a non-module learning item is also refused", async () => {
    const { service, store } = makeService();
    const articleId = seedArticle(store, "zz-article");
    store._learningItems.get(articleId).sequence_number = 4;
    const result = await service.createModule(STAFF, { fields: { title: "x", language: "en", sequence_number: 4 } });
    assert.equal(result.status, 409);
    assert.equal(result.body.error, "sequence_taken");
    const auto = await createDraft(service, "Auto after article");
    assert.equal(auto.sequence_number, 5);
  });
});

describe("save: allow-list and limits", () => {
  test("valid save on a draft stores fields, writes no revision, audits field names only", async () => {
    const ctx = makeService();
    const { domain } = await taxonomy(ctx.store);
    const mod = await createDraft(ctx.service, "zz Save");
    const fields = completeFields(domain.id);
    fields.summary = "Summary " + SECRET_TEXT;
    const result = await ctx.service.saveModule(STAFF, mod.id, { fields });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    const m = result.body.module;
    assert.equal(m.summary, "Summary " + SECRET_TEXT);
    assert.deepEqual(m.references, ["Synthetic Book (2020)", "https://example.org/paper"]);
    assert.equal(m.last_reviewed_at, "2026-12-18T00:00:00.000Z");
    assert.equal(m.content_version, 1);
    assert.deepEqual(m.missing, ["at least one HOS dimension"]);
    assert.equal((ctx.store._knowledgeRevisions || []).length, 0);
    const audit = ctx.audits.find((a) => a.action === "module_edit");
    assert.ok(audit.details.fields.includes("summary"));
    assert.ok(audit.details.fields.includes("references_list"));
    assert.doesNotMatch(JSON.stringify(ctx.audits), new RegExp(SECRET_TEXT));
    assert.doesNotMatch(JSON.stringify(ctx.logs), new RegExp(SECRET_TEXT));

    const again = await ctx.service.saveModule(STAFF, mod.id, { fields: { summary: "Summary " + SECRET_TEXT } });
    assert.equal(again.body.unchanged, true);
  });

  test("refuses fields outside the allow-list and every out-of-range value", async () => {
    const { service } = makeService();
    const mod = await createDraft(service, "zz Limits");
    const list = (n, len) => Array.from({ length: n }, (_v, i) => "x".repeat(len || 5) + i);
    const cases = [
      [{ publication_status: "published" }, "field_not_allowed"],
      [{ approved_by: STAFF_ID }, "field_not_allowed"],
      [{ slug: "new-slug" }, "field_not_allowed"],
      [{ sequence_number: 5 }, "field_not_allowed"],
      [{ module_code: "CSL-KM-100" }, "field_not_allowed"],
      [{ access_level: "open" }, "field_not_allowed"],
      [{ is_published: true }, "field_not_allowed"],
      [{ content_version: 9 }, "field_not_allowed"],
      [{ media_id: STAFF_ID }, "field_not_allowed"],
      [{ title: "x".repeat(121) }, "too_long"],
      [{ title: "" }, "title_required"],
      [{ summary: "x".repeat(301) }, "too_long"],
      [{ written_content: "x".repeat(20001) }, "too_long"],
      [{ written_content: "<script>alert(1)</script>" }, "markdown_problems"],
      [{ written_content: "[x](javascript:alert(1))" }, "markdown_problems"],
      [{ written_content: 42 }, "invalid_field"],
      [{ key_insights: list(11) }, "too_many_items"],
      [{ key_insights: ["x".repeat(301)] }, "too_long"],
      [{ key_insights: { a: 1 } }, "invalid_field"],
      [{ reflection_questions: list(6) }, "too_many_items"],
      [{ reflection_questions: ["x".repeat(301)] }, "too_long"],
      [{ daily_action: "x".repeat(501) }, "too_long"],
      [{ references: list(21) }, "too_many_items"],
      [{ references: ["x".repeat(301)] }, "too_long"],
      [{ references: ["See http://example.org/paper"] }, "invalid_reference"],
      [{ references: ["ftp://example.org/file"] }, "invalid_reference"],
      [{ references: ["javascript:alert(1)"] }, "invalid_reference"],
      [{ estimated_minutes: 0 }, "invalid_minutes"],
      [{ estimated_minutes: 601 }, "invalid_minutes"],
      [{ estimated_minutes: 2.5 }, "invalid_minutes"],
      [{ estimated_minutes: "ten" }, "invalid_minutes"],
      [{ knowledge_types: ["proven_fact"] }, "invalid_knowledge_type"],
      [{ knowledge_types: "practical_exercise" }, "invalid_field"],
      [{ author_name: "x".repeat(121) }, "too_long"],
      [{ reviewer_name: "x".repeat(121) }, "too_long"],
      [{ expert_reviewer_name: "x".repeat(121) }, "too_long"],
      [{ expert_review_required: "yes" }, "invalid_field"],
      [{ expert_type: "astrology" }, "invalid_expert_type"],
      [{ last_reviewed_at: "2027-06-01" }, "invalid_date"],
      [{ last_reviewed_at: "19/12/2026" }, "invalid_date"],
      [{ last_reviewed_at: "1999-12-31" }, "invalid_date"],
      [{ rights_confirmed: 1 }, "invalid_field"],
      [{ language: "fr" }, "invalid_language"],
      [{ knowledge_domain_id: "11111111-1111-4111-8111-111111111111" }, "invalid_domain"],
      [{ main_media_kind: "vimeo" }, "invalid_media_kind"],
      [{ youtube_video_id: "dQw4w9WgXc" }, "invalid_youtube_id"],
      [{ youtube_video_id: "dQw4w9WgXcQQ" }, "invalid_youtube_id"],
      [{ youtube_video_id: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" }, "youtube_id_only"],
      [{ youtube_video_id: "youtu.be/dQw4w9WgXcQ" }, "youtube_id_only"],
      [{ youtube_video_id: "watch?v=dQw4w9WgXcQ" }, "youtube_id_only"]
    ];
    for (const [fields, error] of cases) {
      const result = await service.saveModule(STAFF, mod.id, { fields });
      assert.equal(result.status, 400, JSON.stringify(fields).slice(0, 80));
      assert.equal(result.body.error, error, JSON.stringify(fields).slice(0, 80));
    }
    const markdown = await service.saveModule(STAFF, mod.id, { fields: { written_content: "<b>x</b>" } });
    assert.ok(Array.isArray(markdown.body.problems) && markdown.body.problems.length > 0);
    assert.equal((await service.saveModule(STAFF, mod.id, { fields: {} })).body.error, "nothing_to_save");
    assert.equal((await service.saveModule(STAFF, mod.id, {})).body.error, "fields_required");
    assert.equal((await service.saveModule(STAFF, "nope", { fields: { title: "x" } })).body.error, "module_required");
    assert.equal(
      (await service.saveModule(STAFF, "11111111-1111-4111-8111-111111111111", { fields: { title: "x" } })).status,
      404
    );
  });

  test("hosted media is refused with the later-step message", async () => {
    const { service } = makeService();
    const mod = await createDraft(service, "zz Hosted");
    const result = await service.saveModule(STAFF, mod.id, { fields: { main_media_kind: "hosted" } });
    assert.equal(result.status, 400);
    assert.equal(result.body.error, "hosted_not_available");
    assert.equal(result.body.message, "Hosted media is added in a later step.");
  });

  test("YouTube id (11 characters) is accepted and counts as main media", async () => {
    const ctx = makeService();
    const { domain, dimension } = await taxonomy(ctx.store);
    const mod = await createDraft(ctx.service, "zz Video");
    const fields = completeFields(domain.id);
    delete fields.written_content;
    fields.main_media_kind = "youtube";
    fields.youtube_video_id = "dQw4w9WgXcQ";
    const saved = await ctx.service.saveModule(STAFF, mod.id, { fields });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    await ctx.service.setLinks(STAFF, mod.id, { dimension_ids: [dimension.id] });
    const got = await ctx.service.getModule(mod.id);
    assert.deepEqual(got.body.module.missing, []);
    assert.equal(got.body.module.youtube_video_id, "dQw4w9WgXcQ");
  });

  test("every editable field name is in the allow-list exactly once", () => {
    assert.equal(new Set(EDITABLE_FIELDS).size, EDITABLE_FIELDS.length);
    assert.equal(EDITABLE_FIELDS.length, 20);
    for (const forbidden of ["slug", "sequence_number", "module_code", "access_level", "publication_status", "approved_by", "approved_at", "content_version", "is_published", "item_kind", "media_id"]) {
      assert.equal(EDITABLE_FIELDS.includes(forbidden), false, forbidden);
    }
  });
});

describe("links", () => {
  test("dimension must exist, practices must be published, related must be other modules", async () => {
    const ctx = makeService();
    const { store, service } = ctx;
    const { dimensions } = await taxonomy(store);
    const mod = await createDraft(service, "zz Links");
    const other = await createDraft(service, "zz Other");
    const published = await store.createPractice({ slug: "zz-pub", title: "Pub", publication_status: "published", is_published: true });
    const draftPractice = await store.createPractice({ slug: "zz-draft", title: "Draft" });
    const articleId = seedArticle(store, "zz-art");
    const ghost = "11111111-1111-4111-8111-111111111111";

    const refusals = [
      [{ dimension_ids: [ghost] }, "invalid_dimension"],
      [{ dimension_ids: ["not-a-uuid"] }, "invalid_links"],
      [{ dimension_ids: "x" }, "invalid_links"],
      [{ practice_ids: [draftPractice.id] }, "practice_not_published"],
      [{ practice_ids: [ghost] }, "practice_not_published"],
      [{ related_ids: [mod.id] }, "self_link"],
      [{ related_ids: [articleId] }, "related_not_module"],
      [{ related_ids: [ghost] }, "related_not_module"],
      [{ dimension_ids: dimensions.map((d) => d.id).concat([ghost]) }, "too_many_links"],
      [{}, "links_required"]
    ];
    for (const [body, error] of refusals) {
      const result = await service.setLinks(STAFF, mod.id, body);
      assert.equal(result.status, 400, JSON.stringify(body));
      assert.equal(result.body.error, error, JSON.stringify(body));
    }

    const ok = await service.setLinks(STAFF, mod.id, {
      dimension_ids: [dimensions[0].id, dimensions[1].id, dimensions[0].id],
      practice_ids: [published.id],
      related_ids: [other.id]
    });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.deepEqual(ok.body.module.dimension_ids.sort(), [dimensions[0].id, dimensions[1].id].sort());

    // Replace-the-set: only the sent sets change, and each is replaced, not merged.
    const replaced = await service.setLinks(STAFF, mod.id, { dimension_ids: [dimensions[2].id] });
    assert.deepEqual(replaced.body.module.dimension_ids, [dimensions[2].id]);
    assert.deepEqual(replaced.body.module.practice_ids, [published.id]);
    assert.deepEqual(replaced.body.module.related_ids, [other.id]);
    const cleared = await service.setLinks(STAFF, mod.id, { practice_ids: [], related_ids: [] });
    assert.deepEqual(cleared.body.module.practice_ids, []);
    assert.deepEqual(cleared.body.module.related_ids, []);
    const links = await store.listModuleLinks(mod.id);
    assert.deepEqual(links, { dimension_ids: [dimensions[2].id], practice_ids: [], related_ids: [] });

    const same = await service.setLinks(STAFF, mod.id, { dimension_ids: [dimensions[2].id] });
    assert.equal(same.body.unchanged, true);
    const audit = ctx.audits.filter((a) => a.action === "module_links");
    assert.equal(audit.length, 3);
    const allowed = ["content_version", "dimension_count", "module_code", "practice_count", "related_count", "revision_failed", "sets", "status"];
    for (const key of Object.keys(audit[0].details)) assert.ok(allowed.includes(key), key);
    assert.equal(audit[0].details.dimension_count, 2);
  });
});

describe("workflow", () => {
  test("a module with no knowledge-type label can be submitted and published (labels are optional; Part 7 Step 9)", async () => {
    const ctx = makeService();
    const mod = await readyDraft(ctx, "zz No Label");
    const cleared = await ctx.service.saveModule(STAFF, mod.id, {
      fields: { knowledge_types: [] },
      expected_updated_at: mod.updated_at
    });
    assert.equal(cleared.status, 200, JSON.stringify(cleared.body));
    assert.deepEqual(cleared.body.module.knowledge_types, []);
    assert.deepEqual(cleared.body.module.missing, []);
    assert.equal((await ctx.service.submitForReview(STAFF, mod.id, {})).status, 200);
    const published = await ctx.service.publish(STAFF, mod.id, {});
    assert.equal(published.status, 200, JSON.stringify(published.body));
    assert.equal(published.body.module.publication_status, "published");
  });

  test("submit_for_review lists every missing field, then moves draft to in_review with a revision", async () => {
    const ctx = makeService();
    const mod = await createDraft(ctx.service, "zz Submit");
    const blocked = await ctx.service.submitForReview(STAFF, mod.id, {});
    assert.equal(blocked.status, 400);
    assert.equal(blocked.body.error, "submit_blocked");
    assert.deepEqual(blocked.body.missing, [
      "knowledge domain",
      "at least one HOS dimension",
      "main media or written content",
      "author",
      "reviewer",
      "last reviewed date",
      "rights confirmation"
    ]);
    assert.match(blocked.body.message, /^Cannot submit for review yet\. Missing: knowledge domain; /);

    const ready = await readyDraft(ctx, "zz Submit Ready");
    const submitted = await ctx.service.submitForReview(STAFF, ready.id, { change_summary: "First review" });
    assert.equal(submitted.status, 200, JSON.stringify(submitted.body));
    assert.equal(submitted.body.module.publication_status, "in_review");
    assert.equal(submitted.body.module.content_version, 2);
    const revs = await ctx.store.listKnowledgeRevisions(ready.id);
    assert.equal(revs.length, 1);
    assert.equal(revs[0].version, 2);
    assert.equal(revs[0].change_summary, "First review");
    assert.equal(revs[0].edited_by, STAFF_ID);
    assert.equal(revs[0].approved_by, null);
    assert.ok(ctx.audits.some((a) => a.action === "module_submit_review"));

    const again = await ctx.service.submitForReview(STAFF, ready.id, {});
    assert.equal(again.body.error, "invalid_status");
  });

  test("expert review required needs a named expert reviewer", async () => {
    const ctx = makeService();
    const mod = await readyDraft(ctx, "zz Expert");
    await ctx.service.saveModule(STAFF, mod.id, { fields: { expert_review_required: true, expert_type: "psychology" } });
    const blocked = await ctx.service.submitForReview(STAFF, mod.id, {});
    assert.deepEqual(blocked.body.missing, ["expert reviewer name"]);
    await ctx.service.saveModule(STAFF, mod.id, { fields: { expert_reviewer_name: "zz Expert Reviewer" } });
    assert.equal((await ctx.service.submitForReview(STAFF, mod.id, {})).status, 200);
  });

  test("publish: only from in_review, sets approval, writes a revision with approved_by", async () => {
    const ctx = makeService();
    const mod = await readyDraft(ctx, "zz Publish");
    const early = await ctx.service.publish(STAFF, mod.id, {});
    assert.equal(early.body.error, "invalid_status");
    await ctx.service.submitForReview(STAFF, mod.id, {});
    const published = await ctx.service.publish(STAFF, mod.id, {});
    assert.equal(published.status, 200, JSON.stringify(published.body));
    const m = published.body.module;
    assert.equal(m.publication_status, "published");
    assert.equal(m.is_published, true);
    assert.equal(m.approved_by, STAFF_ID);
    assert.equal(m.approved_at, NOW.toISOString());
    assert.ok(m.published_at);
    assert.equal(m.content_version, 3);
    const revs = await ctx.store.listKnowledgeRevisions(mod.id);
    assert.deepEqual(revs.map((r) => r.version), [3, 2]);
    assert.equal(revs[0].approved_by, STAFF_ID);
    assert.equal(revs[0].change_summary, "Published");
    assert.ok(ctx.audits.some((a) => a.action === "module_publish" && a.details.to === "published"));
    assert.equal((await ctx.service.publish(STAFF, mod.id, {})).body.error, "invalid_status");
  });

  test("publish refuses [REVIEW NEEDED] text, case-insensitive, in text and list fields", async () => {
    for (const fields of [
      { summary: "Draft [REVIEW NEEDED] summary" },
      { written_content: "Body [review needed] here" },
      { key_insights: ["ok", "[ Review  Needed ] insight"] },
      { references: ["Book [REVIEW NEEDED]"] }
    ]) {
      const ctx = makeService();
      const mod = await readyDraft(ctx, "zz Marker");
      await ctx.service.saveModule(STAFF, mod.id, { fields });
      const submitted = await ctx.service.submitForReview(STAFF, mod.id, {});
      assert.equal(submitted.status, 200, "markers are allowed while in review");
      const result = await ctx.service.publish(STAFF, mod.id, {});
      assert.equal(result.status, 400, JSON.stringify(fields));
      assert.equal(result.body.error, "publish_blocked");
      assert.match(result.body.message, /^Cannot publish yet\. Missing: text still marked \[REVIEW NEEDED\] in /);
      assert.equal(result.body.review_markers.length, 1);
    }
  });

  test("publish lists every gap when required fields went missing", async () => {
    const ctx = makeService();
    const mod = await readyDraft(ctx, "zz Gaps");
    await ctx.service.submitForReview(STAFF, mod.id, {});
    // Simulate data changed outside this service (e.g. a direct database edit).
    await ctx.store.updateModule(mod.id, {
      author_name: null,
      reviewer_name: null,
      rights_confirmed: false,
      last_reviewed_at: null,
      written_content: null,
      summary: "[REVIEW NEEDED]"
    });
    const result = await ctx.service.publish(STAFF, mod.id, {});
    assert.equal(result.status, 400);
    assert.equal(
      result.body.message,
      "Cannot publish yet. Missing: main media or written content; author; reviewer; last reviewed date; rights confirmation; text still marked [REVIEW NEEDED] in summary."
    );
  });

  test("the database gate message is mapped to the same publish_blocked answer", async () => {
    const ctx = makeService();
    const mod = await readyDraft(ctx, "zz Gate");
    await ctx.service.submitForReview(STAFF, mod.id, {});
    const real = ctx.store.updateModule.bind(ctx.store);
    ctx.store.updateModule = async () => {
      const err = new Error("learning_module_publish_blocked: missing approval, author");
      err.code = "P0001";
      throw err;
    };
    const result = await ctx.service.publish(STAFF, mod.id, {});
    ctx.store.updateModule = real;
    assert.equal(result.status, 400);
    assert.equal(result.body.error, "publish_blocked");
    assert.equal(result.body.message, "Cannot publish yet. Missing: approval, author.");
    assert.deepEqual(ctx.logs.map((l) => l.details), [{ reason: "module_update_failed", db_code: "P0001" }]);
  });

  test("unpublish, archive and back_to_draft", async () => {
    const ctx = makeService();
    const mod = await publishedModule(ctx, "zz Lifecycle");
    assert.equal((await ctx.service.backToDraft(STAFF, mod.id)).body.error, "invalid_status");
    const unpublished = await ctx.service.unpublish(STAFF, mod.id, {});
    assert.equal(unpublished.status, 200);
    assert.equal(unpublished.body.module.publication_status, "unpublished");
    assert.equal(unpublished.body.module.is_published, false);
    assert.equal(unpublished.body.module.content_version, 4);
    assert.deepEqual((await ctx.store.listKnowledgeRevisions(mod.id)).map((r) => r.version), [4, 3, 2]);
    assert.equal((await ctx.service.unpublish(STAFF, mod.id, {})).body.error, "not_published");

    const archived = await ctx.service.archive(STAFF, mod.id);
    assert.equal(archived.body.module.publication_status, "archived");
    assert.equal(archived.body.module.content_version, 4, "archive writes no revision");
    assert.equal((await ctx.service.archive(STAFF, mod.id)).body.error, "invalid_status");
    assert.equal((await ctx.service.saveModule(STAFF, mod.id, { fields: { title: "x" } })).body.error, "archived");
    assert.equal((await ctx.service.setLinks(STAFF, mod.id, { practice_ids: [] })).body.error, "archived");

    const draft = await ctx.service.backToDraft(STAFF, mod.id);
    assert.equal(draft.body.module.publication_status, "draft");
    assert.equal((await ctx.service.backToDraft(STAFF, mod.id)).body.error, "invalid_status");

    const actions = ctx.audits.map((a) => a.action);
    for (const a of ["module_unpublish", "module_archive", "module_back_to_draft"]) {
      assert.ok(actions.includes(a), a);
    }
  });

  test("in_review can go back to draft; a published module can be archived directly", async () => {
    const ctx = makeService();
    const mod = await readyDraft(ctx, "zz Back");
    await ctx.service.submitForReview(STAFF, mod.id, {});
    assert.equal((await ctx.service.backToDraft(STAFF, mod.id)).body.module.publication_status, "draft");
    const pub = await publishedModule(ctx, "zz Archive Published");
    const archived = await ctx.service.archive(STAFF, pub.id);
    assert.equal(archived.body.module.publication_status, "archived");
    assert.equal(archived.body.module.is_published, false);
  });
});

describe("edit re-check on published and in-review modules", () => {
  test("published: refuses any edit that would leave a required field empty or invalid", async () => {
    const ctx = makeService();
    const mod = await publishedModule(ctx, "zz Recheck");
    const refusals = [
      [{ reviewer_name: "" }, "reviewer"],
      [{ author_name: null }, "author"],
      [{ rights_confirmed: false }, "rights confirmation"],
      [{ knowledge_domain_id: null }, "knowledge domain"],
      [{ last_reviewed_at: "" }, "last reviewed date"],
      [{ written_content: "" }, "main media or written content"],
      [{ main_media_kind: "youtube", written_content: "" }, "main media or written content"],
      [{ expert_review_required: true }, "expert reviewer name"],
      [{ summary: "Now [REVIEW NEEDED]" }, "text still marked [REVIEW NEEDED] in summary"]
    ];
    for (const [fields, gap] of refusals) {
      const result = await ctx.service.saveModule(STAFF, mod.id, { fields });
      assert.equal(result.status, 400, JSON.stringify(fields));
      assert.equal(result.body.error, "edit_refused", JSON.stringify(fields));
      assert.ok(result.body.missing.includes(gap), JSON.stringify(result.body.missing));
      assert.match(result.body.message, /^Cannot save this change while the module is published\. Missing: /);
    }
    const unlink = await ctx.service.setLinks(STAFF, mod.id, { dimension_ids: [] });
    assert.equal(unlink.body.error, "edit_refused");
    assert.deepEqual(unlink.body.missing, ["at least one HOS dimension"]);

    const after = await ctx.service.getModule(mod.id);
    assert.equal(after.body.module.content_version, 3, "refused edits change nothing");
    assert.equal((await ctx.store.listKnowledgeRevisions(mod.id)).length, 2);
  });

  test("published: a valid edit bumps content_version and writes a content-only revision", async () => {
    const ctx = makeService();
    const mod = await publishedModule(ctx, "zz Published Edit");
    const result = await ctx.service.saveModule(STAFF, mod.id, {
      fields: { summary: "Updated " + SECRET_TEXT },
      change_summary: "Clarified the summary"
    });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.equal(result.body.module.content_version, 4);
    assert.equal(result.body.module.publication_status, "published");
    assert.equal(result.body.module.approved_by, STAFF_ID, "approval is kept on published edits");

    const rev = ctx.store._knowledgeRevisions.find((r) => r.learning_item_id === mod.id && r.version === 4);
    assert.equal(rev.change_summary, "Clarified the summary");
    assert.equal(rev.edited_by, STAFF_ID);
    assert.equal(rev.approved_by, null);
    assert.equal(rev.snapshot.summary, "Updated " + SECRET_TEXT);
    assert.equal(rev.snapshot.content_version, 4);
    for (const key of ["approved_by", "approved_at", "id", "created_at", "updated_at", "published_at", "is_published", "metadata"]) {
      assert.equal(key in rev.snapshot, false, "snapshot must not hold " + key);
    }
    assert.ok(Array.isArray(rev.snapshot.dimension_ids) && rev.snapshot.dimension_ids.length === 1);

    const linkEdit = await ctx.service.setLinks(STAFF, mod.id, { related_ids: [] , practice_ids: [] , dimension_ids: (await taxonomy(ctx.store)).dimensions.slice(0, 2).map((d) => d.id) });
    assert.equal(linkEdit.status, 200, JSON.stringify(linkEdit.body));
    assert.equal(linkEdit.body.module.content_version, 5);
    const rev5 = ctx.store._knowledgeRevisions.find((r) => r.learning_item_id === mod.id && r.version === 5);
    assert.equal(rev5.change_summary, "Links changed while published");
    assert.equal(rev5.snapshot.dimension_ids.length, 2);

    const fetched = await ctx.service.getModule(mod.id);
    assert.deepEqual(fetched.body.revisions.map((r) => r.version), [5, 4, 3, 2]);
    assert.equal("snapshot" in fetched.body.revisions[0], false);
    assert.doesNotMatch(JSON.stringify(ctx.audits), new RegExp(SECRET_TEXT));
    assert.doesNotMatch(JSON.stringify(ctx.logs), new RegExp(SECRET_TEXT));
  });

  test("in_review: required fields are re-checked but no revision is written", async () => {
    const ctx = makeService();
    const mod = await readyDraft(ctx, "zz In Review Edit");
    await ctx.service.submitForReview(STAFF, mod.id, {});
    const refused = await ctx.service.saveModule(STAFF, mod.id, { fields: { author_name: "" } });
    assert.equal(refused.body.error, "edit_refused");
    assert.match(refused.body.message, /while the module is in review\. Missing: author\./);
    const okEdit = await ctx.service.saveModule(STAFF, mod.id, { fields: { daily_action: "A new synthetic action." } });
    assert.equal(okEdit.status, 200);
    assert.equal(okEdit.body.module.content_version, 2);
    assert.equal((await ctx.store.listKnowledgeRevisions(mod.id)).length, 1);
  });

  test("draft edits are free (no re-check)", async () => {
    const ctx = makeService();
    const mod = await readyDraft(ctx, "zz Draft Free");
    const result = await ctx.service.saveModule(STAFF, mod.id, { fields: { author_name: "", rights_confirmed: false } });
    assert.equal(result.status, 200);
    assert.deepEqual(result.body.module.missing, ["author", "rights confirmation"]);
  });
});

describe("revisions and failure handling", () => {
  test("the store refuses a second revision with the same version (append-only, unique)", async () => {
    const { store } = makeService();
    const row = { learning_item_id: STAFF_ID, version: 2, snapshot: {}, edited_by: STAFF_ID };
    await store.insertKnowledgeRevision(row);
    await assert.rejects(() => store.insertKnowledgeRevision(row), (err) => err.code === "23505");
    assert.equal(typeof store.updateKnowledgeRevision, "undefined");
    assert.equal(typeof store.deleteKnowledgeRevision, "undefined");
  });

  test("a failed revision insert returns 500 revision_failed and logs a short code only", async () => {
    const ctx = makeService();
    const mod = await publishedModule(ctx, "zz Rev Fail");
    ctx.store.insertKnowledgeRevision = async () => {
      const err = new Error("insert failed for " + SECRET_TEXT);
      err.code = "42501";
      throw err;
    };
    const result = await ctx.service.saveModule(STAFF, mod.id, { fields: { summary: "Edit " + SECRET_TEXT } });
    assert.equal(result.status, 500);
    assert.equal(result.body.error, "revision_failed");
    assert.deepEqual(ctx.logs, [
      { event: "admin_modules:fail", details: { reason: "revision_insert_failed", db_code: "42501" } }
    ]);
    const audit = ctx.audits.filter((a) => a.action === "module_edit").pop();
    assert.equal(audit.details.revision_failed, true);
    assert.doesNotMatch(JSON.stringify(ctx.audits), new RegExp(SECRET_TEXT));
  });

  test("a concurrent change returns 409 stale and saves nothing", async () => {
    const ctx = makeService();
    const mod = await createDraft(ctx.service, "zz Stale");
    const realGet = ctx.store.getModuleById.bind(ctx.store);
    ctx.store.getModuleById = async (id) => Object.assign(await realGet(id), { content_version: 99 });
    const result = await ctx.service.saveModule(STAFF, mod.id, { fields: { title: "Changed" } });
    ctx.store.getModuleById = realGet;
    assert.equal(result.status, 409);
    assert.equal(result.body.error, "stale");
    assert.equal((await ctx.store.getModuleById(mod.id)).title, "zz Stale");
  });

  test("unexpected store errors are rethrown (the route turns them into a 500)", async () => {
    const ctx = makeService();
    const mod = await createDraft(ctx.service, "zz Throw");
    ctx.store.updateModule = async () => {
      throw new Error("connection reset " + SECRET_TEXT);
    };
    await assert.rejects(() => ctx.service.saveModule(STAFF, mod.id, { fields: { title: "x" } }));
    assert.deepEqual(ctx.logs, [
      { event: "admin_modules:fail", details: { reason: "module_update_failed", db_code: "unknown" } }
    ]);
  });
});

describe("reads", () => {
  test("list filters by status and domain (id or slug); get returns links and revisions", async () => {
    const ctx = makeService();
    const { domains } = await taxonomy(ctx.store);
    const pub = await publishedModule(ctx, "zz Listed Published");
    await createDraft(ctx.service, "zz Listed Draft", { knowledge_domain_id: domains[1].id });

    const all = await ctx.service.listModules({});
    assert.equal(all.status, 200);
    assert.equal(all.body.modules.length, 2);
    assert.equal(all.body.domains.length, 5);
    assert.equal(all.body.dimensions.length, 9);
    assert.equal("written_content" in all.body.modules[0], false, "list rows are light");

    assert.deepEqual((await ctx.service.listModules({ status: "published" })).body.modules.map((m) => m.id), [pub.id]);
    assert.equal((await ctx.service.listModules({ domain: domains[1].slug })).body.modules.length, 1);
    assert.equal((await ctx.service.listModules({ domain: domains[1].id })).body.modules.length, 1);
    assert.equal((await ctx.service.listModules({ status: "live" })).body.error, "invalid_status");
    assert.equal((await ctx.service.listModules({ domain: "no-such-domain" })).body.error, "invalid_domain");

    const got = await ctx.service.getModule(pub.id);
    assert.equal(got.status, 200);
    assert.equal(got.body.module.dimension_ids.length, 1);
    assert.deepEqual(got.body.revisions.map((r) => r.version), [3, 2]);
    assert.equal((await ctx.service.getModule("bad")).status, 400);
    assert.equal((await ctx.service.getModule("11111111-1111-4111-8111-111111111111")).status, 404);
    const articleId = seedArticle(ctx.store, "zz-not-module");
    assert.equal((await ctx.service.getModule(articleId)).status, 404, "articles are not modules");
  });

  test("requiredGaps treats an invalid YouTube id or invalid markdown as missing media", () => {
    const base = {
      title: "t",
      knowledge_domain_id: STAFF_ID,
      language: "en",
      author_name: "a",
      reviewer_name: "r",
      last_reviewed_at: NOW.toISOString(),
      rights_confirmed: true
    };
    const links = { dimension_ids: [STAFF_ID] };
    assert.deepEqual(requiredGaps(Object.assign({}, base, { main_media_kind: "youtube", youtube_video_id: "bad" }), links), [
      "main media or written content"
    ]);
    assert.deepEqual(requiredGaps(Object.assign({}, base, { written_content: "<b>x</b>" }), links), [
      "written content that passes the formatting check"
    ]);
    assert.deepEqual(requiredGaps(Object.assign({}, base, { written_content: "ok" }), links), []);
  });
});

// ---------------------------------------------------------------------------
// HTTP: permission before data, CSRF, no-store, routing.

const MODULE_STORE_METHODS = [
  "getModuleById",
  "listModulesAdmin",
  "listModuleLinks",
  "listKnowledgeRevisions",
  "listKnowledgeDomains",
  "listHosDimensions",
  "createModule",
  "updateModule",
  "insertKnowledgeRevision",
  "replaceModuleLinkSet",
  "getMaxSequenceNumber",
  "findLearningItemBySlug",
  "findLearningItemBySequence",
  "findLearningItemByModuleCode",
  "listPracticePublicationByIds",
  "listLearningItemKindsByIds",
  "listModuleLinkOptions",
  "findLearningItemsForImport",
  "listModuleIdsWithDimensions",
  "listCheckinAreaRowsForModule",
  "replaceCheckinAreaRowsForModule"
];

async function httpHarness() {
  const store = createMemoryAuthStore();
  let lastCode = null;
  const now = Date.UTC(2026, 11, 19, 10, 0, 0);
  const env = {
    otpPepper: "test-pepper",
    sessionSecret: "test-session-secret-modules",
    csrfSecret: "test-csrf-modules",
    sessionDays: 60,
    staffSessionHours: 8,
    reauthMinutes: 15,
    cookieSecure: false,
    supportEmail: "curesoullife@gmail.com",
    supportUrl: "/contact"
  };
  const runtime = resetRuntimeForTests({
    store,
    env,
    skipProductionAssert: true,
    now: () => now,
    randomDigits: () => "424242",
    ipLimiter: createRateLimiter({ windowMs: 60000, max: 1000 }),
    accountLimiter: createRateLimiter({ windowMs: 60000, max: 1000 }),
    deliverOtp: async (payload) => {
      lastCode = payload.code;
      return { ok: true };
    }
  });
  const auth = runtime.auth;
  const device = { userAgent: "Mozilla/5.0", clientDeviceId: "dev-m" };

  async function login(email, intent) {
    const start = await auth.requestCode({ email, intent, ip: "1.1.1.1" });
    return auth.verifyCode(
      Object.assign(
        { email, intent, code: lastCode, challenge_id: start.body.challenge_id, ip: "1.1.1.1" },
        intent === "register" ? { display_name: "Pat" } : {},
        device
      )
    );
  }

  async function user(email, role, mfa) {
    const reg = await login(email, "register");
    if (!role) return reg.sessionToken;
    const userId = (await store.findVerifiedContactByEmail(email)).user_id;
    await store.grantRole(userId, role, null);
    const session = await login(email, "login");
    if (mfa) {
      const enroll = await auth.startMfaEnrollment(session.sessionToken, device);
      await auth.confirmMfaEnrollment(
        session.sessionToken,
        { secret: enroll.body.secret, code: totp(enroll.body.secret, now) },
        device
      );
    }
    return session.sessionToken;
  }

  const calls = [];
  for (const name of MODULE_STORE_METHODS) {
    const real = store[name].bind(store);
    store[name] = async (...args) => {
      calls.push(name);
      return real(...args);
    };
  }

  function res() {
    return {
      statusCode: 200,
      headers: {},
      setHeader(k, v) {
        this.headers[k.toLowerCase()] = v;
      },
      getHeader(k) {
        return this.headers[k.toLowerCase()];
      },
      end(body) {
        this.body = body;
      }
    };
  }

  async function call(opts) {
    const headers = {
      "user-agent": "Mozilla/5.0",
      "x-csl-device-id": "dev-m"
    };
    const cookies = [];
    if (opts.token) cookies.push(SESSION_COOKIE + "=" + opts.token);
    if (opts.method === "POST" && opts.csrf !== false) {
      const csrf = issueCsrf(env.csrfSecret);
      cookies.push(CSRF_COOKIE + "=" + csrf);
      headers[CSRF_HEADER] = csrf;
      headers["content-type"] = "application/json";
    }
    if (cookies.length) headers.cookie = cookies.join("; ");
    if (opts.bodyText != null) headers["content-length"] = String(Buffer.byteLength(opts.bodyText));
    const response = res();
    await adminRouter(
      {
        method: opts.method || "GET",
        url: opts.url || "/api/admin/modules",
        query: opts.query || { path: ["modules"] },
        headers,
        body: opts.body
      },
      response
    );
    let parsed = null;
    try {
      parsed = JSON.parse(response.body || "null");
    } catch (_e) {
      parsed = null;
    }
    return { status: response.statusCode, body: parsed, headers: response.headers };
  }

  return { store, user, call, calls, env };
}

describe("HTTP /api/admin/modules — permission before data", () => {
  test("signed out 401, member 403, expert 403, staff without MFA 403 — no module data read", async () => {
    const h = await httpHarness();
    const member = await h.user("member.modules@curesoullife.test", null, false);
    const expert = await h.user("expert.modules@curesoullife.test", "expert", true);
    const staffNoMfa = await h.user("staff.nomfa.modules@curesoullife.test", "staff", false);

    const signedOut = await h.call({ method: "GET" });
    assert.equal(signedOut.status, 401);
    const signedOutPost = await h.call({ method: "POST", body: { action: "create", fields: { title: "x", language: "en" } } });
    assert.equal(signedOutPost.status, 401);

    for (const method of ["GET", "POST"]) {
      const body = method === "POST" ? { action: "create", fields: { title: "x", language: "en" } } : undefined;
      const m = await h.call({ method, token: member, body });
      assert.equal(m.status, 403, method + " member");
      assert.equal(m.body.error, "forbidden");
      const e = await h.call({ method, token: expert, body });
      assert.equal(e.status, 403, method + " expert");
      const s = await h.call({ method, token: staffNoMfa, body });
      assert.equal(s.status, 403, method + " staff without MFA");
      assert.equal(s.body.error, "mfa_required");
      assert.match(String(s.headers["cache-control"]), /no-store/);
    }
    assert.deepEqual(h.calls, [], "no module store method may run before the permission check");
  });

  test("staff with MFA but without the action's permission gets 403 and nothing is read", async () => {
    const h = await httpHarness();
    const staff = await h.user("staff.perm.modules@curesoullife.test", "staff", true);
    const created = await h.call({ method: "POST", token: staff, body: { action: "create", fields: { title: "zz HTTP", language: "en" } } });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const id = created.body.module.id;

    const saved = roles.PERMISSIONS["module:publish"];
    roles.PERMISSIONS["module:publish"] = ["admin"];
    try {
      h.calls.length = 0;
      for (const action of ["publish", "unpublish", "archive"]) {
        const denied = await h.call({ method: "POST", token: staff, body: { action, id } });
        assert.equal(denied.status, 403, action);
        assert.equal(denied.body.error, "forbidden");
      }
      assert.deepEqual(h.calls, [], "permission is checked before the module is loaded");
    } finally {
      roles.PERMISSIONS["module:publish"] = saved;
    }

    const savedAll = {};
    for (const perm of ["module:edit", "module:review", "module:publish"]) {
      savedAll[perm] = roles.PERMISSIONS[perm];
      roles.PERMISSIONS[perm] = ["admin"];
    }
    try {
      h.calls.length = 0;
      const list = await h.call({ method: "GET", token: staff });
      assert.equal(list.status, 403);
      const one = await h.call({ method: "GET", token: staff, url: "/api/admin/modules?id=" + id, query: { path: ["modules"], id } });
      assert.equal(one.status, 403);
      assert.deepEqual(h.calls, []);
    } finally {
      Object.assign(roles.PERMISSIONS, savedAll);
    }
  });

  test("staff with MFA: GET list and one, POST actions with CSRF, no-store, unknown action 400", async () => {
    const h = await httpHarness();
    const staff = await h.user("staff.ok.modules@curesoullife.test", "staff", true);

    const list = await h.call({ method: "GET", token: staff });
    assert.equal(list.status, 200, JSON.stringify(list.body));
    assert.match(String(list.headers["cache-control"]), /no-store/);
    assert.equal(list.body.domains.length, 5);

    const noCsrf = await h.call({ method: "POST", token: staff, csrf: false, body: { action: "create", fields: { title: "x", language: "en" } } });
    assert.equal(noCsrf.status, 403);
    assert.equal(h.calls.includes("createModule"), false);

    const unknown = await h.call({ method: "POST", token: staff, body: { action: "delete", id: "x" } });
    assert.equal(unknown.status, 400);
    assert.equal(unknown.body.error, "unknown_action");
    assert.ok(unknown.body.allowed.includes("publish"));
    const missing = await h.call({ method: "POST", token: staff, body: {} });
    assert.equal(missing.body.error, "unknown_action");

    const put = await h.call({ method: "PUT", token: staff });
    assert.equal(put.status, 405);

    const created = await h.call({ method: "POST", token: staff, body: { action: "create", fields: { title: "zz HTTP Module", language: "hi" } } });
    assert.equal(created.status, 201);
    assert.match(String(created.headers["cache-control"]), /no-store/);
    const id = created.body.module.id;

    const hindi = "ध्यान ".repeat(3300).trim();
    assert.ok(hindi.length <= 20000 && Buffer.byteLength(hindi) > 16000);
    const bigBody = { action: "save", id, fields: { written_content: hindi } };
    const big = await h.call({ method: "POST", token: staff, body: bigBody, bodyText: JSON.stringify(bigBody) });
    assert.equal(big.status, 200, JSON.stringify(big.body).slice(0, 200));

    const tooBigBody = { action: "save", id, fields: { written_content: "x".repeat(170000) } };
    const tooBig = await h.call({ method: "POST", token: staff, body: tooBigBody, bodyText: JSON.stringify(tooBigBody) });
    assert.equal(tooBig.status, 413);

    const one = await h.call({ method: "GET", token: staff, url: "/api/admin/modules?id=" + id, query: { path: ["modules"], id } });
    assert.equal(one.status, 200);
    assert.equal(one.body.module.written_content, hindi);

    const submit = await h.call({ method: "POST", token: staff, body: { action: "submit_for_review", id } });
    assert.equal(submit.status, 400);
    assert.equal(submit.body.error, "submit_blocked");

    const filtered = await h.call({ method: "GET", token: staff, url: "/api/admin/modules?status=draft", query: { path: ["modules"], status: "draft" } });
    assert.equal(filtered.body.modules.length, 1);
  });

  test("a store failure returns a 500 with no detail and logs a short code only", async () => {
    const h = await httpHarness();
    const staff = await h.user("staff.err.modules@curesoullife.test", "staff", true);
    h.store.listModulesAdmin = async () => {
      const err = new Error("boom " + SECRET_TEXT);
      err.code = "XX000";
      throw err;
    };
    const lines = [];
    const saved = { info: console.info, warn: console.warn, log: console.log, error: console.error };
    console.info = console.warn = console.log = console.error = (...args) =>
      lines.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
    let result;
    try {
      result = await h.call({ method: "GET", token: staff });
    } finally {
      Object.assign(console, saved);
    }
    assert.ok(lines.some((l) => l.includes("admin_modules:error") && l.includes('"error_code":"XX000"')), lines.join("\n"));
    assert.equal(result.status, 500);
    assert.equal(result.body.error, "server_error");
    assert.doesNotMatch(JSON.stringify(result.body), new RegExp(SECRET_TEXT));
    assert.doesNotMatch(lines.join("\n"), new RegExp(SECRET_TEXT));
  });
});

describe("Vercel-style routing for /api/admin/modules", () => {
  test("one segment after /api/admin: no vercel.json rewrite is needed or present", () => {
    const vercel = JSON.parse(fs.readFileSync(path.join(root, "vercel.json"), "utf8"));
    const rewrites = vercel.rewrites || [];
    for (const r of rewrites) {
      assert.equal(/^\/api\/admin\/modules/.test(r.source), false, "unexpected rewrite " + r.source);
      const re = new RegExp("^" + String(r.source).replace(/:[a-z_]+\*/gi, ".*").replace(/:[a-z_]+/gi, "[^/]+") + "$");
      assert.equal(re.test("/api/admin/modules"), false, "a rewrite would capture /api/admin/modules: " + r.source);
    }
    assert.equal("buildCommand" in vercel, false);
  });

  test("original req.url kept; query.path as array, string or absent all reach the modules route", async () => {
    const h = await httpHarness();
    const staff = await h.user("staff.route.modules@curesoullife.test", "staff", true);
    const created = await h.call({ method: "POST", token: staff, body: { action: "create", fields: { title: "zz Route", language: "en" } } });
    const id = created.body.module.id;
    const url = "/api/admin/modules?id=" + id;
    for (const query of [{ path: ["modules"], id }, { path: "modules", id }, { id }]) {
      const result = await h.call({ method: "GET", token: staff, url, query });
      assert.equal(result.status, 200, JSON.stringify(query) + " " + JSON.stringify(result.body));
      assert.equal(result.body.module.id, id);
    }
    const deeper = await h.call({ method: "GET", token: staff, url: "/api/admin/modules/extra", query: { path: ["modules", "extra"] } });
    assert.equal(deeper.status, 404);
  });

  test("the admin function keeps maxDuration 120 (CSV import makes about 3 calls per row) and the other entries are untouched", () => {
    const vercel = JSON.parse(fs.readFileSync(path.join(root, "vercel.json"), "utf8"));
    const fns = vercel.functions || {};
    assert.ok(fns["api/admin/[...path].js"], "api/admin/[...path].js must stay in the functions block");
    assert.equal(fns["api/admin/[...path].js"].maxDuration, 120);
    assert.deepEqual(Object.keys(fns["api/admin/[...path].js"]), ["maxDuration"]);
    assert.equal(fns["api/checkin/[...path].js"].includeFiles, "assets/{fonts/**,logo.png}");
    assert.equal(fns["api/checkout/[...path].js"].includeFiles, "assets/{fonts/**,logo.png}");
    assert.equal("buildCommand" in vercel, false);
    assert.ok(fs.existsSync(path.join(root, "api/admin/[...path].js")), "the configured file exists");
  });

  test("function count stays at 9 (limit 12)", () => {
    const apiDir = path.join(root, "api");
    const found = [];
    (function walk(dir) {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name.startsWith("_") || entry.name.startsWith(".")) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(m?js|ts)$/.test(entry.name)) found.push(path.relative(apiDir, full).replace(/\\/g, "/"));
      }
    })(apiDir);
    assert.ok(found.length <= 12, found.join(", "));
    assert.equal(found.length, 9, found.join(", "));
    assert.ok(found.includes("admin/[...path].js"));
    assert.equal(found.some((f) => /modules/.test(f)), false, "modules lives in the admin catch-all, not its own function");
  });
});

// ---------------------------------------------------------------------------
// Step 2B server additions: preview, link options, stale detection, permissions.

describe("preview action (stores nothing)", () => {
  test("returns sanitised HTML and problems; nothing written, audited or logged", async () => {
    const ctx = makeService();
    const calls = [];
    for (const name of MODULE_STORE_METHODS) {
      const real = ctx.store[name].bind(ctx.store);
      ctx.store[name] = async (...args) => {
        calls.push(name);
        return real(...args);
      };
    }
    const result = await ctx.service.preview({
      written_content: "## Title\n\n<script>alert(1)</script> **bold** [x](https://example.org/a) [bad](javascript:alert(1))"
    });
    assert.equal(result.status, 200);
    assert.match(result.body.html, /<h2>Title<\/h2>/);
    assert.match(result.body.html, /<strong>bold<\/strong>/);
    assert.match(result.body.html, /<a href="https:\/\/example\.org\/a" rel="noopener noreferrer nofollow">x<\/a>/);
    assert.doesNotMatch(result.body.html, /<script/i);
    assert.doesNotMatch(result.body.html, /href="javascript/i);
    assert.ok(result.body.problems.length >= 1, "raw HTML and unsafe links are reported");
    assert.deepEqual(calls, []);
    assert.equal(ctx.audits.length, 0);
    assert.equal(ctx.logs.length, 0);
  });

  test("refuses non-text and over-long content", async () => {
    const { service } = makeService();
    assert.equal(service.preview({ written_content: 5 }).body.error, "invalid_field");
    assert.equal(service.preview({ written_content: "x".repeat(20001) }).body.error, "too_long");
    assert.equal(service.preview({}).status, 200);
  });

  test("preview needs module:edit", () => {
    assert.equal(modulesRoute.ACTION_PERMISSIONS.preview, "module:edit");
  });
});

describe("stale editor detection (expected_updated_at)", () => {
  test("save, set_links and every status action refuse a stale updated_at with 409", async () => {
    const ctx = makeService();
    const { dimension } = await taxonomy(ctx.store);
    const mod = await readyDraft(ctx, "zz Stale");
    const stale = { expected_updated_at: "2000-01-01T00:00:00.000Z" };
    const attempts = [
      () => ctx.service.saveModule(STAFF, mod.id, Object.assign({ fields: { summary: "Changed" } }, stale)),
      () => ctx.service.setLinks(STAFF, mod.id, Object.assign({ dimension_ids: [dimension.id] }, stale)),
      () => ctx.service.submitForReview(STAFF, mod.id, stale),
      () => ctx.service.publish(STAFF, mod.id, stale),
      () => ctx.service.unpublish(STAFF, mod.id, stale),
      () => ctx.service.archive(STAFF, mod.id, stale),
      () => ctx.service.backToDraft(STAFF, mod.id, stale)
    ];
    for (const attempt of attempts) {
      const result = await attempt();
      assert.equal(result.status, 409, JSON.stringify(result.body));
      assert.equal(result.body.error, "stale");
    }
    const unchanged = await ctx.store.getModuleById(mod.id);
    assert.equal(unchanged.summary, mod.summary);

    const fresh = await ctx.service.saveModule(STAFF, mod.id, {
      fields: { summary: "Changed with a fresh token" },
      expected_updated_at: unchanged.updated_at
    });
    assert.equal(fresh.status, 200, JSON.stringify(fresh.body));
    const noToken = await ctx.service.submitForReview(STAFF, mod.id, {});
    assert.equal(noToken.status, 200, "the check is skipped when no token is sent");
  });
});

describe("link options for the pickers", () => {
  test("published practices only; other modules only; id, title and code or slug only", async () => {
    const ctx = makeService();
    const { store, service } = ctx;
    const a = await createDraft(service, "zz Picker A");
    const b = await createDraft(service, "zz Picker B");
    const pub = await store.createPractice({ slug: "zz-pick-pub", title: "Picker Published", publication_status: "published", is_published: true, description: SECRET_TEXT });
    await store.createPractice({ slug: "zz-pick-draft", title: "Picker Draft" });
    seedArticle(store, "zz-pick-article");

    const result = await service.linkOptions({ exclude: a.id });
    assert.equal(result.status, 200);
    assert.deepEqual(result.body.practices, [{ id: pub.id, title: "Picker Published", slug: "zz-pick-pub" }]);
    assert.deepEqual(result.body.modules.map((m) => m.id), [b.id]);
    assert.deepEqual(Object.keys(result.body.modules[0]).sort(), ["id", "module_code", "slug", "title"]);
    assert.match(result.body.modules[0].module_code, /^CSL-KM-\d{3}$/);
    assert.doesNotMatch(JSON.stringify(result.body), new RegExp(SECRET_TEXT));
    assert.equal((await service.linkOptions({})).body.modules.length, 2);
  });
});

describe("HTTP GET ?view=link_options and permissions", () => {
  test("signed out, member, expert and staff without MFA are refused before any data is read", async () => {
    const h = await httpHarness();
    const member = await h.user("member.links.modules@curesoullife.test", null, false);
    const expert = await h.user("expert.links.modules@curesoullife.test", "expert", true);
    const staffNoMfa = await h.user("staff.nomfa.links.modules@curesoullife.test", "staff", false);
    const view = { url: "/api/admin/modules?view=link_options", query: { path: ["modules"], view: "link_options" } };
    h.calls.length = 0;
    assert.equal((await h.call(Object.assign({ method: "GET" }, view))).status, 401);
    for (const token of [member, expert, staffNoMfa]) {
      const result = await h.call(Object.assign({ method: "GET", token }, view));
      assert.equal(result.status, 403);
      assert.match(String(result.headers["cache-control"]), /no-store/);
    }
    assert.deepEqual(h.calls, [], "no store method may run before the permission check");
  });

  test("staff with MFA gets the options with no-store; unknown view is 400; GET includes permissions", async () => {
    const h = await httpHarness();
    const staff = await h.user("staff.links.modules@curesoullife.test", "staff", true);
    const created = await h.call({ method: "POST", token: staff, body: { action: "create", fields: { title: "zz Links HTTP", language: "en" } } });
    const id = created.body.module.id;
    const other = await h.call({ method: "POST", token: staff, body: { action: "create", fields: { title: "zz Links Other", language: "en" } } });

    const url = "/api/admin/modules?view=link_options&exclude=" + id;
    const result = await h.call({ method: "GET", token: staff, url, query: { path: ["modules"], view: "link_options", exclude: id } });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.match(String(result.headers["cache-control"]), /no-store/);
    assert.deepEqual(result.body.modules.map((m) => m.id), [other.body.module.id]);
    assert.ok(Array.isArray(result.body.practices));

    const unknown = await h.call({ method: "GET", token: staff, url: "/api/admin/modules?view=everything", query: { path: ["modules"], view: "everything" } });
    assert.equal(unknown.status, 400);
    assert.equal(unknown.body.error, "unknown_view");

    const list = await h.call({ method: "GET", token: staff });
    assert.deepEqual(list.body.permissions, { edit: true, review: true, publish: true });
    const one = await h.call({ method: "GET", token: staff, url: "/api/admin/modules?id=" + id, query: { path: ["modules"], id } });
    assert.deepEqual(one.body.permissions, { edit: true, review: true, publish: true });

    const saved = roles.PERMISSIONS["module:publish"];
    roles.PERMISSIONS["module:publish"] = ["admin"];
    try {
      const limited = await h.call({ method: "GET", token: staff });
      assert.deepEqual(limited.body.permissions, { edit: true, review: true, publish: false });
    } finally {
      roles.PERMISSIONS["module:publish"] = saved;
    }

    const preview = await h.call({ method: "POST", token: staff, body: { action: "preview", written_content: "**hi** <img src=x onerror=alert(1)>" } });
    assert.equal(preview.status, 200);
    assert.match(preview.body.html, /<strong>hi<\/strong>/);
    assert.doesNotMatch(preview.body.html, /<img/);
    assert.match(String(preview.headers["cache-control"]), /no-store/);
  });

  test("Vercel-style: original url kept, rewrite-free query (path array, string or absent) reaches link_options", async () => {
    const h = await httpHarness();
    const staff = await h.user("staff.route.links.modules@curesoullife.test", "staff", true);
    const url = "/api/admin/modules?view=link_options";
    for (const query of [{ path: ["modules"], view: "link_options" }, { path: "modules", view: "link_options" }, { view: "link_options" }]) {
      const result = await h.call({ method: "GET", token: staff, url, query });
      assert.equal(result.status, 200, JSON.stringify(query) + " " + JSON.stringify(result.body));
      assert.ok(Array.isArray(result.body.modules) && Array.isArray(result.body.practices));
    }
  });
});

// ---------------------------------------------------------------------------
// Step 3: CSV bulk import (import_check / import_commit).

const GOOD_CSV = fs.readFileSync(path.join(root, "tests/fixtures/module-import-test-good.csv"), "utf8");
const BAD_CSV = fs.readFileSync(path.join(root, "tests/fixtures/module-import-test-bad.csv"), "utf8");
const UNTERMINATED_CSV = fs.readFileSync(path.join(root, "tests/fixtures/module-import-test-unterminated.csv"), "utf8");
const IMPORT_HEADER = "sequence_number,title,language,knowledge_domain,hos_dimensions";
const WRITE_METHODS = ["createModule", "updateModule", "replaceModuleLinkSet", "insertKnowledgeRevision"];

function spyStore(store) {
  const calls = [];
  for (const name of MODULE_STORE_METHODS.concat(["writeAuditLog"])) {
    const real = store[name].bind(store);
    store[name] = async (...args) => {
      calls.push(name);
      return real(...args);
    };
  }
  return calls;
}

describe("CSV import: check is a dry run", () => {
  test("the good fixture checks clean and nothing is written, audited or logged", async () => {
    const ctx = makeService();
    const calls = spyStore(ctx.store);
    const result = await ctx.service.importCheck({ csv_text: GOOD_CSV });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.equal(result.body.valid, true);
    assert.deepEqual(result.body.counts, { rows: 5, will_create: 5, already_imported: 0, links_to_complete: 0, errors: 0, rows_with_errors: 0 });
    assert.deepEqual(result.body.problems, []);
    assert.equal(calls.some((c) => WRITE_METHODS.includes(c) || c === "writeAuditLog"), false, calls.join(","));
    assert.equal(ctx.audits.length, 0);
    assert.equal(ctx.logs.length, 0);
  });

  test("the bad fixture lists every problem with its line and column", async () => {
    const { service } = makeService();
    const result = await service.importCheck({ csv_text: BAD_CSV });
    assert.equal(result.body.valid, false);
    assert.deepEqual(
      result.body.problems.map((p) => [p.row, p.column]),
      [[3, "sequence_number"], [4, "knowledge_domain"], [5, "hos_dimensions"], [6, "title"], [7, "language"]]
    );
    const text = result.body.problems.map((p) => p.message).join(" | ");
    assert.match(text, /Sequence number 921 is also used on line 2/);
    assert.match(text, /Unknown knowledge domain "not-a-domain"/);
    assert.match(text, /Unknown HOS dimension key: spirit/);
    assert.match(text, /Title is required/);
    assert.match(text, /Language must be en or hi/);
    assert.equal(result.body.counts.errors, 5);
    assert.equal(result.body.counts.will_create, 1);
  });

  test("every row rule is collected, not only the first", async () => {
    const { service } = makeService();
    const csv =
      IMPORT_HEADER + ",summary,estimated_minutes,slug\n" +
      "0,,xx,nope,,,," + "\n" +
      '1000,"' + "t".repeat(121) + '",hi,living-well,body;nope;zz,"' + "s".repeat(301) + '",601,Bad Slug\n' +
      "abc,zz-Import Test Ok,en,living-well,body,,0,-bad-\n" +
      "5,zz-Import Test Dup,en,living-well,body,,,zz-same\n" +
      "6,ZZ-IMPORT TEST DUP,en,living-well,mind,,,zz-same\n";
    const result = await service.importCheck({ csv_text: csv });
    const pairs = result.body.problems.map((p) => p.row + ":" + p.column);
    assert.deepEqual(pairs, [
      "2:sequence_number", "2:title", "2:language", "2:knowledge_domain", "2:hos_dimensions",
      "3:sequence_number", "3:title", "3:hos_dimensions", "3:summary", "3:estimated_minutes", "3:slug",
      "4:sequence_number", "4:estimated_minutes", "4:slug",
      "6:title", "6:slug"
    ]);
    assert.match(result.body.problems.find((p) => p.row === 3 && p.column === "hos_dimensions").message, /keys: nope, zz\./);
  });

  test("problems are capped at 100 with the true total", async () => {
    const { service } = makeService();
    const rows = Array.from({ length: 150 }, (_v, i) => (i + 1) + ",zz-Import Test Cap " + i + ",xx,living-well,body");
    const result = await service.importCheck({ csv_text: IMPORT_HEADER + "\n" + rows.join("\n") });
    assert.equal(result.body.problems.length, 100);
    assert.equal(result.body.problem_total, 150);
    assert.equal(result.body.counts.errors, 150);
  });

  test("file-level refusals: missing text, too big, too many rows, header-only, unterminated quote", async () => {
    const { service } = makeService();
    assert.equal((await service.importCheck({})).body.error, "csv_required");
    assert.equal((await service.importCheck({ csv_text: 42 })).body.error, "csv_required");
    const big = await service.importCheck({ csv_text: "x".repeat(300001) });
    assert.equal(big.status, 413);
    const many = await service.importCheck({ csv_text: IMPORT_HEADER + "\n" + "1,t,en,living-well,body\n".repeat(501) });
    assert.equal(many.body.error, "too_many_rows");
    const headerOnly = await service.importCheck({ csv_text: IMPORT_HEADER + "\n" });
    assert.equal(headerOnly.body.valid, false);
    assert.match(headerOnly.body.problems[0].message, /no data rows/);
    const broken = await service.importCheck({ csv_text: UNTERMINATED_CSV });
    assert.equal(broken.body.valid, false);
    assert.equal(broken.body.problems[0].row, 2);
    assert.match(broken.body.problems[0].message, /never closed/);
    const unknown = await service.importCheck({ csv_text: "sequence_number,title,colour\n1,a,b" });
    assert.match(unknown.body.problems.map((p) => p.message).join(" "), /Unknown column name: colour/);
  });
});

describe("CSV import: commit", () => {
  test("creates drafts only, with dimensions, codes, summary and minutes; one audit row with counts only", async () => {
    const ctx = makeService();
    const { store, service } = ctx;
    const result = await service.importCommit(STAFF, { csv_text: GOOD_CSV });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.deepEqual(result.body.counts, { rows: 5, created: 5, already_imported: 0, links_completed: 0, not_created: 0, failed: 0 });
    assert.deepEqual(result.body.created.map((c) => [c.row, c.module_code]), [
      [2, "CSL-KM-911"], [3, "CSL-KM-912"], [4, "CSL-KM-913"], [5, "CSL-KM-914"], [6, "CSL-KM-915"]
    ]);
    const { dimensions } = await taxonomy(store);
    const keyOf = new Map(dimensions.map((d) => [d.id, d.key]));
    const domains = await store.listKnowledgeDomains();
    const slugOf = new Map(domains.map((d) => [d.id, d.slug]));
    const rows = [];
    for (const c of result.body.created) {
      const item = await store.getModuleById(c.id);
      const links = await store.listModuleLinks(c.id);
      rows.push({ item, keys: links.dimension_ids.map((id) => keyOf.get(id)).sort() });
    }
    for (const { item } of rows) {
      assert.equal(item.item_kind, "module");
      assert.equal(item.publication_status, "draft");
      assert.equal(item.is_published, false);
      assert.equal(item.access_level, "free_member");
      assert.equal(item.approved_by, null);
      assert.equal(item.approved_at, null);
      assert.ok(item.title.startsWith("zz-Import Test"));
    }
    assert.equal(rows[0].item.summary, "Fake test row, with a comma in the summary.");
    assert.equal(rows[0].item.estimated_minutes, 10);
    assert.deepEqual(rows[0].keys, ["body", "mind"]);
    assert.equal(slugOf.get(rows[0].item.knowledge_domain_id), "understanding-the-human-being");
    assert.equal(rows[2].item.title, "zz-Import Test हिंदी परीक्षण");
    assert.equal(rows[2].item.language, "hi");
    assert.deepEqual(rows[2].keys, ["consciousness", "purpose"]);
    assert.equal(rows[3].item.summary, 'Fake test row with "quoted" words.');
    assert.equal(rows[4].item.summary, "Fake test row on two lines.");
    assert.equal(rows[4].item.slug, "zz-import-test-five");
    assert.equal(rows[0].item.slug, "zz-import-test-one");
    assert.equal(new Set(rows.map((r) => r.item.slug)).size, 5);

    assert.equal(ctx.audits.length, 1);
    assert.equal(ctx.audits[0].action, "module_import");
    assert.deepEqual(ctx.audits[0].details, result.body.counts);
    assert.doesNotMatch(JSON.stringify(ctx.audits), /zz-Import|Fake test|परीक्षण/);
    assert.equal(ctx.logs.length, 0);
  });

  test("a repeated run skips everything already imported and creates nothing", async () => {
    const ctx = makeService();
    await ctx.service.importCommit(STAFF, { csv_text: GOOD_CSV });
    const check = await ctx.service.importCheck({ csv_text: GOOD_CSV });
    assert.equal(check.body.valid, true);
    assert.equal(check.body.counts.already_imported, 5);
    assert.equal(check.body.counts.will_create, 0);
    assert.deepEqual(check.body.already_imported.map((a) => a.module_code), ["CSL-KM-911", "CSL-KM-912", "CSL-KM-913", "CSL-KM-914", "CSL-KM-915"]);
    const again = await ctx.service.importCommit(STAFF, { csv_text: GOOD_CSV });
    assert.equal(again.status, 200);
    assert.equal(again.body.counts.created, 0);
    assert.equal(again.body.counts.already_imported, 5);
    assert.equal((await ctx.store.listModulesAdmin({ limit: 500 })).length, 5);
    assert.equal(ctx.audits.length, 2);
  });

  test("commit refuses on any problem and never trusts a client 'valid' flag", async () => {
    const ctx = makeService();
    const calls = spyStore(ctx.store);
    const result = await ctx.service.importCommit(STAFF, { csv_text: BAD_CSV, valid: true, checked: true, problems: [] });
    assert.equal(result.status, 400);
    assert.equal(result.body.error, "import_has_errors");
    assert.match(result.body.message, /Nothing was imported\. Fix the 5 problems/);
    assert.equal(result.body.problems.length, 5);
    assert.equal(calls.some((c) => WRITE_METHODS.includes(c)), false);
    assert.equal(ctx.audits.length, 0);
    assert.equal((await ctx.service.importCommit(STAFF, { csv_text: UNTERMINATED_CSV })).body.error, "import_has_errors");
  });

  test("database clashes: sequence or code used, slug used; same sequence + title + domain is already imported", async () => {
    const ctx = makeService();
    const { domains } = await taxonomy(ctx.store);
    const living = domains.find((d) => d.slug === "living-well");
    await createDraft(ctx.service, "zz-Import Test Existing", { sequence_number: 941, knowledge_domain_id: living.id, slug: "zz-taken" });
    await createDraft(ctx.service, "zz-Import Test Other", { sequence_number: 942, knowledge_domain_id: living.id });
    seedArticle(ctx.store, "zz-article-slug");
    const csv =
      IMPORT_HEADER + ",slug\n" +
      "941,zz-Import Test Existing,en,living-well,body,\n" +
      "942,zz-Import Test Different Title,en,living-well,body,\n" +
      "943,zz-Import Test Slug Clash,en,living-well,body,zz-article-slug\n" +
      "944,zz-Import Test Fine,en,living-well,body,\n";
    const check = await ctx.service.importCheck({ csv_text: csv });
    assert.deepEqual(check.body.problems.map((p) => [p.row, p.column]), [[3, "sequence_number"], [4, "slug"]]);
    assert.match(check.body.problems[0].message, /942 \(CSL-KM-942\) is already used/);
    assert.equal(check.body.counts.already_imported, 1);
    assert.equal(check.body.counts.will_create, 1);

    const otherDomain = IMPORT_HEADER + "\n941,zz-Import Test Existing,en,future-and-contribution,body\n";
    const moved = await ctx.service.importCheck({ csv_text: otherDomain });
    assert.equal(moved.body.counts.already_imported, 0, "a different domain is not the same module");
    assert.equal(moved.body.problems[0].column, "sequence_number");
  });

  test("an auto slug that is taken gets a suffix and never steals a later row's own slug", async () => {
    const ctx = makeService();
    seedArticle(ctx.store, "zz-import-test-same");
    const csv =
      IMPORT_HEADER + ",slug\n" +
      "951,zz-Import Test Same,en,living-well,body,\n" +
      "952,zz-Import Test Other,en,living-well,body,zz-import-test-same-2\n";
    const result = await ctx.service.importCommit(STAFF, { csv_text: csv });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    const slugs = [];
    for (const c of result.body.created) slugs.push((await ctx.store.getModuleById(c.id)).slug);
    assert.deepEqual(slugs, ["zz-import-test-same-3", "zz-import-test-same-2"]);
  });

  test("a failure mid-way reports created and not created rows; a re-run continues", async () => {
    const ctx = makeService();
    const realCreate = ctx.store.createModule.bind(ctx.store);
    let n = 0;
    ctx.store.createModule = async (row) => {
      n += 1;
      if (n === 3) {
        const err = new Error("boom " + row.title);
        err.code = "08006";
        throw err;
      }
      return realCreate(row);
    };
    const failed = await ctx.service.importCommit(STAFF, { csv_text: GOOD_CSV });
    assert.equal(failed.status, 500);
    assert.equal(failed.body.error, "import_incomplete");
    assert.equal(failed.body.failed_row, 4);
    assert.deepEqual(failed.body.created.map((c) => c.row), [2, 3]);
    assert.deepEqual(failed.body.not_created, [4, 5, 6]);
    assert.match(failed.body.message, /stopped at line 4\. 2 modules were created/);
    assert.deepEqual(ctx.logs.map((l) => l.details), [{ reason: "import_create_failed", db_code: "08006" }]);
    assert.doesNotMatch(JSON.stringify(ctx.logs), /zz-Import/);
    assert.equal(ctx.audits.length, 1);
    assert.deepEqual(ctx.audits[0].details, { rows: 5, created: 2, already_imported: 0, links_completed: 0, not_created: 3, failed: 1 });

    ctx.store.createModule = realCreate;
    const rerun = await ctx.service.importCommit(STAFF, { csv_text: GOOD_CSV });
    assert.equal(rerun.status, 200, JSON.stringify(rerun.body));
    assert.equal(rerun.body.counts.already_imported, 2);
    assert.equal(rerun.body.counts.created, 3);
    assert.equal((await ctx.store.listModulesAdmin({ limit: 500 })).length, 5);
  });

  test("a module created without its dimensions is completed by the re-run", async () => {
    const ctx = makeService();
    const realLinks = ctx.store.replaceModuleLinkSet.bind(ctx.store);
    let n = 0;
    ctx.store.replaceModuleLinkSet = async (...args) => {
      n += 1;
      if (n === 2) throw Object.assign(new Error("links"), { code: "57014" });
      return realLinks(...args);
    };
    const failed = await ctx.service.importCommit(STAFF, { csv_text: GOOD_CSV });
    assert.equal(failed.body.error, "import_incomplete");
    assert.deepEqual(failed.body.created.map((c) => [c.row, c.links_saved !== false]), [[2, true], [3, false]]);
    assert.deepEqual(failed.body.not_created, [4, 5, 6]);

    ctx.store.replaceModuleLinkSet = realLinks;
    const check = await ctx.service.importCheck({ csv_text: GOOD_CSV });
    assert.equal(check.body.counts.links_to_complete, 1);
    const rerun = await ctx.service.importCommit(STAFF, { csv_text: GOOD_CSV });
    assert.equal(rerun.status, 200, JSON.stringify(rerun.body));
    assert.deepEqual(rerun.body.links_completed.map((c) => c.module_code), ["CSL-KM-912"]);
    assert.equal(rerun.body.counts.created, 3);
    const second = await ctx.store.getModuleById(failed.body.created[1].id);
    assert.equal((await ctx.store.listModuleLinks(second.id)).dimension_ids.length, 1);
  });
});

describe("HTTP CSV import: permission before data, limits", () => {
  test("signed out, member, expert, staff without MFA and staff without module:edit: no store method runs", async () => {
    const h = await httpHarness();
    const member = await h.user("member.import.modules@curesoullife.test", null, false);
    const expert = await h.user("expert.import.modules@curesoullife.test", "expert", true);
    const staffNoMfa = await h.user("staff.nomfa.import.modules@curesoullife.test", "staff", false);
    const staff = await h.user("staff.noedit.import.modules@curesoullife.test", "staff", true);
    h.calls.length = 0;
    for (const action of ["import_check", "import_commit"]) {
      const body = { action, csv_text: GOOD_CSV };
      assert.equal((await h.call({ method: "POST", body })).status, 401, action);
      for (const token of [member, expert, staffNoMfa]) {
        const result = await h.call({ method: "POST", token, body });
        assert.equal(result.status, 403, action);
      }
    }
    const saved = roles.PERMISSIONS["module:edit"];
    roles.PERMISSIONS["module:edit"] = ["admin"];
    try {
      for (const action of ["import_check", "import_commit"]) {
        const result = await h.call({ method: "POST", token: staff, body: { action, csv_text: GOOD_CSV } });
        assert.equal(result.status, 403, action);
        assert.equal(result.body.error, "forbidden");
      }
    } finally {
      roles.PERMISSIONS["module:edit"] = saved;
    }
    assert.deepEqual(h.calls, [], "no store method may run before the permission check");
  });

  test("staff with MFA: check then commit over HTTP with CSRF and no-store", async () => {
    const h = await httpHarness();
    const staff = await h.user("staff.import.modules@curesoullife.test", "staff", true);
    const noCsrf = await h.call({ method: "POST", token: staff, csrf: false, body: { action: "import_commit", csv_text: GOOD_CSV } });
    assert.equal(noCsrf.status, 403);
    assert.equal(h.calls.includes("createModule"), false);
    const check = await h.call({ method: "POST", token: staff, body: { action: "import_check", csv_text: GOOD_CSV } });
    assert.equal(check.status, 200, JSON.stringify(check.body));
    assert.match(String(check.headers["cache-control"]), /no-store/);
    assert.equal(check.body.counts.will_create, 5);
    assert.equal(h.calls.includes("createModule"), false, "check writes nothing");
    const commit = await h.call({ method: "POST", token: staff, body: { action: "import_commit", csv_text: GOOD_CSV } });
    assert.equal(commit.status, 200, JSON.stringify(commit.body));
    assert.equal(commit.body.counts.created, 5);
    const list = await h.call({ method: "GET", token: staff });
    assert.equal(list.body.modules.length, 5);
    assert.ok(list.body.modules.every((m) => m.publication_status === "draft"));
  });

  test("import gets the larger body limit; every other action keeps 160,000", async () => {
    assert.equal(modulesRoute.MODULE_BODY_LIMIT, 160000);
    assert.equal(modulesRoute.IMPORT_BODY_LIMIT, 920000);
    const h = await httpHarness();
    const staff = await h.user("staff.limit.import.modules@curesoullife.test", "staff", true);
    const rows = Array.from(
      { length: 450 },
      (_v, i) => (i + 1) + ",zz-Import Test " + "ध्यान".repeat(20) + " " + i + ",hi,living-well,body," + "ध्यान".repeat(18)
    );
    const csvText = IMPORT_HEADER + ",summary\n" + rows.join("\n");
    const importBody = { action: "import_check", csv_text: csvText };
    const importText = JSON.stringify(importBody);
    assert.ok(Buffer.byteLength(importText) > 160000 && csvText.length <= 300000);
    const check = await h.call({ method: "POST", token: staff, body: importBody, bodyText: importText });
    assert.equal(check.status, 200, JSON.stringify(check.body).slice(0, 300));
    assert.equal(check.body.counts.will_create, 450);

    const saveBody = { action: "save", id: "11111111-1111-4111-8111-111111111111", fields: { summary: csvText } };
    const save = await h.call({ method: "POST", token: staff, body: saveBody, bodyText: JSON.stringify(saveBody) });
    assert.equal(save.status, 413, "save keeps the 160,000 limit");

    const hugeBody = { action: "import_commit", csv_text: "ध".repeat(310000) };
    const huge = await h.call({ method: "POST", token: staff, body: hugeBody, bodyText: JSON.stringify(hugeBody) });
    assert.equal(huge.status, 413);
    assert.match(huge.body.message, /300,000 characters and 500 rows/);
    assert.equal(h.calls.includes("createModule"), false);
  });

  test("Vercel-style: the import reaches the route with the original url and path as array, string or absent", async () => {
    const h = await httpHarness();
    const staff = await h.user("staff.route.import.modules@curesoullife.test", "staff", true);
    for (const query of [{ path: ["modules"] }, { path: "modules" }, {}]) {
      const result = await h.call({ method: "POST", token: staff, url: "/api/admin/modules", query, body: { action: "import_check", csv_text: GOOD_CSV } });
      assert.equal(result.status, 200, JSON.stringify(query) + " " + JSON.stringify(result.body));
    }
  });
});

// ---------------------------------------------------------------------------
// Step 7: check-in areas (recommendation_map tag 'checkin:<area>' -> module slug).

const AREAS = ["thinking", "emotional", "rest", "relationships", "intention", "decisions"];

function mapRows(store) {
  return Array.from((store._recommendationMap || new Map()).values()).map((r) => ({
    map_key: r.map_key,
    source_kind: r.source_kind,
    source_value: r.source_value,
    target_kind: r.target_kind,
    target_ref: r.target_ref
  }));
}

function checkinRowsFor(store, slug) {
  return mapRows(store)
    .filter((r) => r.target_ref === slug && r.source_kind === "tag" && r.target_kind === "learning_item" && r.source_value.startsWith("checkin:"))
    .map((r) => r.map_key + "|" + r.source_value)
    .sort();
}

describe("check-in areas: service", () => {
  test("get and set use only the six areas, replace only this module's check-in rows, and audit counts only", async () => {
    const ctx = makeService();
    const mod = await createDraft(ctx.service, "zz Areas Module");
    const keep = [
      { map_key: "tag_rest_learn", source_kind: "tag", source_value: "rest", target_kind: "learning_item", target_ref: mod.slug },
      { map_key: "checkin_module", source_kind: "tag", source_value: "checkin:rest", target_kind: "learning_item", target_ref: "zz-other-module" },
      { map_key: "interest_rest", source_kind: "interest", source_value: "checkin:rest", target_kind: "learning_item", target_ref: mod.slug },
      { map_key: "org_general_1", source_kind: "segment", source_value: "general", target_kind: "practice", target_ref: mod.slug }
    ];
    for (const row of keep) await ctx.store.upsertRecommendationMap(row);
    // Same module, another map_key: replaced by a save like any other check-in row.
    await ctx.store.upsertRecommendationMap({ map_key: "seed_checkin", source_kind: "tag", source_value: "checkin:decisions", target_kind: "learning_item", target_ref: mod.slug });

    const before = await ctx.service.getCheckinAreas(mod.id);
    assert.equal(before.status, 200);
    assert.deepEqual(before.body.areas, ["decisions"]);
    assert.deepEqual(before.body.allowed, AREAS);

    const set = await ctx.service.setCheckinAreas(STAFF, mod.id, { areas: ["rest", "thinking", "rest"] });
    assert.equal(set.status, 200, JSON.stringify(set.body));
    assert.deepEqual(set.body.areas, ["thinking", "rest"], "kept in area order, duplicates dropped");
    assert.deepEqual(checkinRowsFor(ctx.store, mod.slug), ["checkin_module|checkin:rest", "checkin_module|checkin:thinking"]);
    for (const row of keep) assert.ok(mapRows(ctx.store).some((r) => JSON.stringify(r) === JSON.stringify(row)), row.map_key + " untouched");
    assert.deepEqual((await ctx.service.getCheckinAreas(mod.id)).body.areas, ["thinking", "rest"]);

    const audit = ctx.audits[ctx.audits.length - 1];
    assert.equal(audit.action, "module_checkin_areas");
    assert.equal(audit.resource_type, "learning_module");
    assert.equal(audit.resource_id, mod.id);
    assert.deepEqual(audit.details, { area_count: 2, added_count: 2, removed_count: 1 });
    assert.doesNotMatch(JSON.stringify(audit), /zz Areas Module|zz-areas-module|checkin:/);

    const cleared = await ctx.service.setCheckinAreas(STAFF, mod.id, { areas: [] });
    assert.deepEqual(cleared.body.areas, []);
    assert.deepEqual(checkinRowsFor(ctx.store, mod.slug), []);
    assert.deepEqual(ctx.audits[ctx.audits.length - 1].details, { area_count: 0, added_count: 0, removed_count: 2 });
    for (const row of keep) assert.ok(mapRows(ctx.store).some((r) => JSON.stringify(r) === JSON.stringify(row)), row.map_key + " still untouched");
    assert.equal(ctx.logs.length, 0);
  });

  test("anything but the six area values is refused before any read or write", async () => {
    const ctx = makeService();
    const mod = await createDraft(ctx.service, "zz Areas Refuse");
    const calls = spyStore(ctx.store);
    const bad = [
      ["sleep"],
      ["Rest"],
      ["rest "],
      ["checkin:rest"],
      ["emotions"],
      [""],
      [null],
      [1],
      [["rest"]],
      ["__proto__"],
      ["rest", "anxiety"],
      Array(7).fill("rest"),
      "rest",
      { rest: true },
      null,
      undefined
    ];
    for (const areas of bad) {
      const result = await ctx.service.setCheckinAreas(STAFF, mod.id, { areas });
      assert.equal(result.status, 400, JSON.stringify(areas));
      assert.equal(result.body.error, "invalid_area");
      assert.deepEqual(result.body.allowed, AREAS);
    }
    assert.deepEqual(calls, [], "no store call for a refused area list");
    assert.equal(ctx.audits.length, 1, "only the create audit");
    const unknown = await ctx.service.setCheckinAreas(STAFF, "11111111-1111-4111-8111-111111111111", { areas: ["rest"] });
    assert.equal(unknown.status, 404);
    const notUuid = await ctx.service.getCheckinAreas("zz-areas-refuse");
    assert.equal(notUuid.status, 400);
  });
});

describe("HTTP check-in areas: permission before data, CSRF, routing", () => {
  test("signed out, member, expert, staff without MFA and staff without module:edit: no store method runs", async () => {
    const h = await httpHarness();
    const member = await h.user("member.areas.modules@curesoullife.test", null, false);
    const expert = await h.user("expert.areas.modules@curesoullife.test", "expert", true);
    const staffNoMfa = await h.user("staff.nomfa.areas.modules@curesoullife.test", "staff", false);
    const staff = await h.user("staff.noedit.areas.modules@curesoullife.test", "staff", true);
    h.calls.length = 0;
    const id = "11111111-1111-4111-8111-111111111111";
    for (const action of ["get_checkin_areas", "set_checkin_areas"]) {
      const body = { action, id, areas: ["rest"] };
      assert.equal((await h.call({ method: "POST", body })).status, 401, action);
      for (const token of [member, expert, staffNoMfa]) {
        assert.equal((await h.call({ method: "POST", token, body })).status, 403, action);
      }
    }
    const saved = roles.PERMISSIONS["module:edit"];
    roles.PERMISSIONS["module:edit"] = ["admin"];
    try {
      for (const action of ["get_checkin_areas", "set_checkin_areas"]) {
        const result = await h.call({ method: "POST", token: staff, body: { action, id, areas: ["rest"] } });
        assert.equal(result.status, 403, action);
        assert.equal(result.body.error, "forbidden");
      }
    } finally {
      roles.PERMISSIONS["module:edit"] = saved;
    }
    assert.deepEqual(h.calls, [], "no store method may run before the permission check");
  });

  test("staff with MFA: CSRF required, set then get, no-store, bad values refused", async () => {
    const h = await httpHarness();
    const staff = await h.user("staff.areas.modules@curesoullife.test", "staff", true);
    const created = await h.call({ method: "POST", token: staff, body: { action: "create", fields: { title: "zz Areas HTTP", language: "en" } } });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const id = created.body.module.id;
    h.calls.length = 0;

    const noCsrf = await h.call({ method: "POST", token: staff, csrf: false, body: { action: "set_checkin_areas", id, areas: ["rest"] } });
    assert.equal(noCsrf.status, 403);
    assert.equal(h.calls.includes("replaceCheckinAreaRowsForModule"), false);

    const set = await h.call({ method: "POST", token: staff, body: { action: "set_checkin_areas", id, areas: ["rest", "decisions"] } });
    assert.equal(set.status, 200, JSON.stringify(set.body));
    assert.match(String(set.headers["cache-control"]), /no-store/);
    assert.deepEqual(set.body.areas, ["rest", "decisions"]);

    for (const query of [{ path: ["modules"] }, { path: "modules" }, {}]) {
      const got = await h.call({ method: "POST", token: staff, url: "/api/admin/modules", query, body: { action: "get_checkin_areas", id } });
      assert.equal(got.status, 200, JSON.stringify(query));
      assert.deepEqual(got.body.areas, ["rest", "decisions"]);
      assert.match(String(got.headers["cache-control"]), /no-store/);
    }

    const bad = await h.call({ method: "POST", token: staff, body: { action: "set_checkin_areas", id, areas: ["rest", "worry"] } });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error, "invalid_area");
    assert.deepEqual(checkinRowsFor(h.store, created.body.module.slug), ["checkin_module|checkin:decisions", "checkin_module|checkin:rest"]);
  });
});
