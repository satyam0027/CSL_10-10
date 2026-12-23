/**
 * Part 7 Step 10 — anonymous learning events through the real member catch-all
 * (/api/member/activity, real session and CSRF) over the memory store:
 * how each of the five events is triggered and deduplicated, what a row holds,
 * refusals, the missing-secret rule, and that nothing reaches a tag manager.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { httpHarness } from "../helpers/admin-http.mjs";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { createMemoryAuthStore } = require("../../api/_lib/auth-store-memory.js");
const { createActivityService } = require("../../api/_lib/activity-service.js");
const analytics = require("../../api/_lib/learning-analytics-service.js");
const CSLAnalytics = require("../../js/csl-analytics.js");

const ROW_KEYS = ["anon_id", "event_date", "event_name", "learning_item_id"];

async function seedModule(store, seq, status, extra) {
  const domain = (await store.listKnowledgeDomains())[0];
  const row = await store.createModule(
    Object.assign(
      {
        slug: "zz-ev-" + seq,
        title: "zz Event Module " + seq,
        language: "en",
        knowledge_domain_id: domain.id,
        sequence_number: seq,
        module_code: "CSL-KM-" + String(seq).padStart(3, "0"),
        estimated_minutes: 10
      },
      extra || {}
    )
  );
  if (status !== "draft") await store.updateModule(row.id, { publication_status: status || "published" });
  return row;
}

async function setup() {
  const h = await httpHarness();
  const mod = await seedModule(h.store, 911);
  const draft = await seedModule(h.store, 912, "draft");
  const linked = await h.store.createPractice({ slug: "zz-calm-breath", title: "zz Calm Breath", publication_status: "published", is_published: true });
  const hidden = await h.store.createPractice({ slug: "zz-hidden-breath", title: "zz Hidden", publication_status: "draft", is_published: false });
  const other = await h.store.createPractice({ slug: "zz-other-breath", title: "zz Other", publication_status: "published", is_published: true });
  await h.store.replaceModuleLinkSet(mod.id, "practices", [linked.id, hidden.id]);
  h.store._learningItems.set("33333333-3333-4333-8333-333333333333", {
    id: "33333333-3333-4333-8333-333333333333",
    slug: "test-learn-article",
    title: "test learn article",
    item_kind: "article",
    is_published: true,
    publication_status: "published"
  });
  const a = await h.user("zz-learner-a@curesoullife.test", null, false);
  const b = await h.user("zz-learner-b@curesoullife.test", null, false);
  return { h, mod, draft, linked, hidden, other, a, b };
}

function post(h, token, body, extra) {
  return h.call(Object.assign({ method: "POST", token, url: "/api/member/activity", query: { path: ["activity"] }, body, router: "member" }, extra || {}));
}

function rows(h, name) {
  return (h.store._learningAnalytics || []).filter((r) => !name || r.event_name === name);
}

describe("the five learning events: trigger and dedupe", () => {
  test("module_start only on the FIRST ever open; later opens of an unfinished module are learning_resume (once per day)", async () => {
    const { h, mod, a } = await setup();
    const first = await post(h, a.token, { action: "module_open", item_key: mod.slug });
    assert.equal(first.status, 200);
    assert.equal(first.body.first_open, true);
    assert.equal(rows(h, "module_start").length, 1);
    assert.equal(rows(h, "learning_resume").length, 0);

    for (let i = 0; i < 3; i += 1) await post(h, a.token, { action: "module_open", item_key: mod.slug });
    assert.equal(rows(h, "module_start").length, 1, "reloads never add a start");
    assert.equal(rows(h, "learning_resume").length, 1, "one resume per module, learner and day");

    // A later day: move the existing rows back in time, then open again.
    rows(h).forEach((r) => (r.event_date = "2026-11-02"));
    await post(h, a.token, { action: "module_open", item_key: mod.slug });
    assert.equal(rows(h, "module_start").length, 1, "module_start is not once per day: the lesson_start dedupe has no date");
    assert.equal(rows(h, "learning_resume").length, 2, "a resume on a new day counts");
  });

  test("an open after the member marked the module completed is not a resume", async () => {
    const { h, mod, a } = await setup();
    await post(h, a.token, { action: "module_open", item_key: mod.slug });
    await post(h, a.token, { action: "module_complete", item_key: mod.slug });
    await post(h, a.token, { action: "module_open", item_key: mod.slug });
    assert.equal(rows(h, "learning_resume").length, 0);
  });

  test("module_complete on each move to completed, at most once per module, learner and day; a later-day re-completion counts again", async () => {
    const { h, mod, a } = await setup();
    await post(h, a.token, { action: "module_complete", item_key: mod.slug });
    await post(h, a.token, { action: "module_complete", item_key: mod.slug });
    assert.equal(rows(h, "module_complete").length, 1, "repeating Mark as completed changes nothing");
    await post(h, a.token, { action: "module_uncomplete", item_key: mod.slug });
    await post(h, a.token, { action: "module_complete", item_key: mod.slug });
    assert.equal(rows(h, "module_complete").length, 1, "same-day re-completion is the same row");
    rows(h).forEach((r) => (r.event_date = "2026-11-02"));
    await post(h, a.token, { action: "module_uncomplete", item_key: mod.slug });
    await post(h, a.token, { action: "module_complete", item_key: mod.slug });
    assert.equal(rows(h, "module_complete").length, 2, "known issue: a re-completion on a later day counts twice");
  });

  test("module_saved when a member saves a published module (once per day); saving an article or a practice records nothing", async () => {
    const { h, mod, linked, a } = await setup();
    await post(h, a.token, { action: "save", item_kind: "learning_item", item_key: mod.slug });
    await post(h, a.token, { action: "unsave", item_kind: "learning_item", item_key: mod.slug });
    await post(h, a.token, { action: "save", item_kind: "learning_item", item_key: mod.slug });
    assert.equal(rows(h, "module_saved").length, 1);
    const art = await post(h, a.token, { action: "save", item_kind: "learning_item", item_key: "test-learn-article" });
    assert.equal(art.status, 200);
    await post(h, a.token, { action: "save", item_kind: "practice", item_key: linked.slug });
    assert.equal(rows(h, "module_saved").length, 1);
    assert.equal(rows(h).length, 1);
  });

  test("related_practice_open only for a published practice linked to the module (once per day); the practice is not stored", async () => {
    const { h, mod, linked, hidden, other, a } = await setup();
    const ok = await post(h, a.token, { action: "module_practice_open", item_key: mod.slug, practice_key: linked.slug });
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.body, { ok: true });
    await post(h, a.token, { action: "module_practice_open", item_key: mod.slug, practice_key: linked.slug });
    assert.equal(rows(h, "related_practice_open").length, 1);
    for (const key of [hidden.slug, other.slug, "zz-none", "", "BAD SLUG", "../x"]) {
      const r = await post(h, a.token, { action: "module_practice_open", item_key: mod.slug, practice_key: key });
      assert.equal(r.status, 404, key);
      assert.deepEqual(r.body, { ok: false, error: "not_found" }, key);
    }
    assert.equal(rows(h, "related_practice_open").length, 1);
    assert.equal(JSON.stringify(rows(h)).includes(linked.id), false);
    assert.equal(JSON.stringify(rows(h)).includes(linked.slug), false);
    const memberEvents = Array.from((h.store._activityEvents || new Map()).values());
    assert.equal(memberEvents.length, 0, "a referral click writes nothing to the member's own activity");
  });
});

describe("refusals: signed out, unpublished module, no CSRF", () => {
  test("signed-out visitors get 401 and nothing is recorded", async () => {
    const { h, mod, linked } = await setup();
    for (const body of [
      { action: "module_open", item_key: mod.slug },
      { action: "module_complete", item_key: mod.slug },
      { action: "save", item_kind: "learning_item", item_key: mod.slug },
      { action: "module_practice_open", item_key: mod.slug, practice_key: linked.slug }
    ]) {
      const r = await post(h, null, body);
      assert.equal(r.status, 401, body.action);
    }
    assert.equal(rows(h).length, 0);
  });

  test("draft, unknown and malformed modules get the same 404 and nothing is recorded", async () => {
    const { h, draft, linked, a } = await setup();
    for (const slug of [draft.slug, "zz-missing", "ZZ BAD", ""]) {
      for (const body of [
        { action: "module_open", item_key: slug },
        { action: "module_complete", item_key: slug },
        { action: "module_practice_open", item_key: slug, practice_key: linked.slug }
      ]) {
        const r = await post(h, a.token, body);
        assert.equal(r.status, 404, body.action + " " + slug);
      }
      if (slug) {
        const saved = await post(h, a.token, { action: "save", item_kind: "learning_item", item_key: slug });
        assert.equal(saved.status, 422, "save of an unpublished module is refused: " + slug);
      }
    }
    assert.equal(rows(h).length, 0);
  });

  test("a POST without the CSRF token is refused before anything is recorded", async () => {
    const { h, mod, linked, a } = await setup();
    const r = await post(h, a.token, { action: "module_practice_open", item_key: mod.slug, practice_key: linked.slug }, { csrf: false });
    assert.equal(r.status, 403);
    assert.equal(rows(h).length, 0);
  });
});

describe("privacy of a learning analytics row", () => {
  test("a row holds only event name, module id, anonymous id and UTC date; nothing about the member", async () => {
    const { h, mod, linked, a, b } = await setup();
    await post(h, a.token, { action: "module_open", item_key: mod.slug, display_name: "Pat", email: "zz-learner-a@curesoullife.test", search: "anxiety", reflection: "my answer", metadata: { health: "x" } });
    await post(h, a.token, { action: "module_complete", item_key: mod.slug, note: "free text" });
    await post(h, a.token, { action: "module_practice_open", item_key: mod.slug, practice_key: linked.slug, answers: [1, 2] });
    await post(h, b.token, { action: "module_open", item_key: mod.slug });
    const all = rows(h);
    assert.equal(all.length, 4);
    const today = new Date().toISOString().slice(0, 10);
    for (const r of all) {
      assert.deepEqual(Object.keys(r).sort(), ROW_KEYS);
      assert.match(r.anon_id, /^[a-f0-9]{32}$/);
      assert.equal(r.learning_item_id, mod.id);
      assert.match(r.event_date, /^\d{4}-\d{2}-\d{2}$/);
      assert.equal(r.event_date, today);
    }
    const text = JSON.stringify(all);
    for (const banned of [a.id, b.id, "zz-learner-a", "Pat", "anxiety", "my answer", "free text", "health"]) {
      assert.equal(text.includes(banned), false, banned);
    }
    assert.equal(new Set(all.slice(0, 3).map((r) => r.anon_id)).size, 1, "same learner, same code (pseudonymous)");
    assert.notEqual(all[3].anon_id, all[0].anon_id, "different learners, different codes");
  });

  test("the anonymous id: HMAC keyed from SESSION_SECRET with its own label, never the raw member id", () => {
    const env = { sessionSecret: "zz-test-secret-not-dev" };
    const id = analytics.learningAnonId(env, "11111111-1111-4111-8111-111111111111");
    assert.match(id, /^[a-f0-9]{32}$/);
    assert.equal(id, analytics.learningAnonId(env, "11111111-1111-4111-8111-111111111111"));
    assert.notEqual(id, analytics.learningAnonId({ sessionSecret: "another-secret" }, "11111111-1111-4111-8111-111111111111"));
    assert.equal(analytics.ANON_LABEL, "learning-analytics-v1");
    for (const bad of [{}, { sessionSecret: "" }, { sessionSecret: "dev-session-secret-change-me" }, null, undefined]) {
      assert.equal(analytics.learningAnonId(bad, "11111111-1111-4111-8111-111111111111"), null, JSON.stringify(bad));
    }
    assert.equal(analytics.learningAnonId(env, ""), null);
    assert.equal(analytics.learningAnonId(env, null), null);
  });

  test("with no usable secret the module page keeps working and nothing is recorded (no crash, no raw member id)", async () => {
    for (const env of [{}, { sessionSecret: "" }, { sessionSecret: "dev-session-secret-change-me" }, undefined]) {
      const store = createMemoryAuthStore();
      const mod = await seedModule(store, 913);
      const activity = createActivityService({ store, env });
      const opened = await activity.openModule("11111111-1111-4111-8111-111111111111", { item_key: mod.slug });
      assert.equal(opened.status, 200);
      const done = await activity.setModuleCompletion("11111111-1111-4111-8111-111111111111", { item_key: mod.slug }, true);
      assert.equal(done.status, 200);
      const saved = await activity.saveItem("11111111-1111-4111-8111-111111111111", { item_kind: "learning_item", item_key: mod.slug });
      assert.equal(saved.status, 200);
      assert.equal((store._learningAnalytics || []).length, 0, JSON.stringify(env));
    }
  });

  test("a failing analytics write never breaks the member's action", async () => {
    const store = createMemoryAuthStore();
    const mod = await seedModule(store, 914);
    store.insertLearningAnalyticsEvent = async () => {
      throw new Error("database down");
    };
    const activity = createActivityService({ store, env: { sessionSecret: "zz-test-secret-not-dev" } });
    const opened = await activity.openModule("11111111-1111-4111-8111-111111111111", { item_key: mod.slug });
    assert.equal(opened.status, 200);
    assert.equal(opened.body.first_open, true);
    const recorder = analytics.createLearningAnalytics({ store, env: { sessionSecret: "zz-test-secret-not-dev" } });
    assert.equal(await recorder.record("u1", mod.id, "module_start"), false);
    assert.equal(await recorder.record("u1", mod.id, "module_viewed"), false, "unknown event names are refused");
    assert.equal(await recorder.record("u1", "not-a-uuid", "module_start"), false);
  });
});

describe("nothing goes to Google Tag Manager, the dataLayer or an ad platform", () => {
  test("the module page, member-activity client and report screen never touch the dataLayer, gtag or GTM", () => {
    for (const file of ["js/learn-module.js", "js/member-activity.js", "js/admin-learning-report.js", "api/_lib/learning-analytics-service.js"]) {
      const src = fs.readFileSync(path.join(root, file), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "");
      assert.doesNotMatch(src, /dataLayer|gtag|googletagmanager|GTM-|CSLAnalytics|fbq|_hsq/, file);
    }
  });

  test("the consent-denied GA allow-list holds no learning event; ad consent stays denied", () => {
    const names = analytics.EVENT_NAMES.concat(["module_practice_open", "module_open", "module_complete", "lesson_start", "lesson_complete"]);
    for (const name of names) assert.equal(!!CSLAnalytics.GA_GENERAL_EVENTS[name], false, name);
    const src = fs.readFileSync(path.join(root, "js/csl-analytics.js"), "utf8");
    assert.match(src, /ad_storage: "denied"/);
    assert.match(src, /ad_user_data: "denied"/);
    assert.match(src, /ad_personalization: "denied"/);
  });

  test("the related-practice click sends only the module slug and practice slug, with keepalive, through the member activity path", async () => {
    const sent = [];
    const g = globalThis;
    const before = g.CSLAuthApi;
    g.CSLAuthApi = {
      postMemberActivity: async (payload, opts) => {
        sent.push({ payload, opts });
        return { ok: true, status: 200, data: { ok: true } };
      }
    };
    try {
      const client = require("../../js/member-activity.js");
      await client.relatedPracticeOpen("zz-ev-911", "zz-calm-breath");
    } finally {
      g.CSLAuthApi = before;
    }
    assert.deepEqual(sent, [
      { payload: { action: "module_practice_open", item_key: "zz-ev-911", practice_key: "zz-calm-breath" }, opts: { keepalive: true } }
    ]);
  });
});
