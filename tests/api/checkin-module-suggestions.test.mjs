/**
 * Part 7 Step 7 — check-in result "Learn more" modules from recommendation_map
 * ('tag' / 'checkin:<area>' -> learning_item slug), the published-module rule on
 * every learning suggestion (check-in result, report, Home), and the Supabase
 * store reads and writes against a PostgREST double built from the migrations.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { COLUMNS, createPostgrestDouble } from "../helpers/postgrest-double.mjs";
import { buildDocument, tick } from "../helpers/fake-dom.mjs";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { createSupabaseAuthStore } = require("../../api/_lib/auth-store-supabase.js");
const { createMemoryAuthStore } = require("../../api/_lib/auth-store-memory.js");
const rec = require("../../api/_lib/recommendations.js");
const checkinResult = require("../../api/_lib/checkin-result.js");
const { SUGGESTED_MODULE_KEYS } = require("../../api/_lib/learning-library-service.js");
const { CHECKIN_SOURCE_VALUES } = require("../../api/_lib/admin-modules-service.js");
const { buildHomeDashboard } = require("../../api/_lib/dashboard-home.js");

const USER_A = "aaaaaaaa-0000-4000-8000-00000000000a";
const USER_B = "bbbbbbbb-0000-4000-8000-00000000000b";
const APPROVER = "cccccccc-0000-4000-8000-00000000000c";
const AREAS = ["thinking", "emotional", "rest", "relationships", "intention", "decisions"];
const LEAK = /SECRET|zz Reviewer|zz-staff-note|zz summary|approved|rights_confirmed|written_content/;

// Older Part 3/4 member reads that still use select("*").
const OLDER_STAR_TABLES = new Set(["content_progress", "recently_viewed", "saved_items", "practices"]);

function assertOpsAgainstMigrations(d) {
  assert.ok(d.ops.length > 0);
  d.ops.forEach((o) => {
    assert.equal(o.error, null, o.table + " " + o.op + ": " + JSON.stringify(o.error));
    if (o.select === "*") {
      assert.ok(OLDER_STAR_TABLES.has(o.table), "select * on " + o.table);
      return;
    }
    if (o.select) {
      o.select.split(",").forEach((c) => assert.ok(COLUMNS[o.table] && COLUMNS[o.table].has(c.trim()), o.table + "." + c));
    }
    (o.keys || []).forEach((k) => assert.ok(COLUMNS[o.table].has(k), o.table + " write key " + k));
  });
}

function seed(d) {
  const domain = { id: crypto.randomUUID(), slug: "living-well", title_en: "zz Living Well", title_hi: "zz अच्छा जीवन", sort_order: 1 };
  d.rowsOf("knowledge_domains").push(domain);
  const items = {};
  const add = (slug, status, seq, extra) => {
    const row = Object.assign(
      {
        id: crypto.randomUUID(),
        slug,
        title: "zz " + slug,
        summary: "zz summary " + slug,
        item_kind: "module",
        publication_status: status,
        is_published: status === "published",
        access_level: "free_member",
        sort_order: seq,
        sequence_number: seq,
        module_code: "CSL-KM-" + seq,
        language: "en",
        estimated_minutes: 10,
        knowledge_domain_id: domain.id,
        written_content: "zz SECRET lesson text",
        reviewer_name: "zz Reviewer",
        rights_confirmed: true,
        approved_by: APPROVER,
        approved_at: "2026-12-01T00:00:00.000Z",
        metadata: { secret: "zz-staff-note", tags: ["rest"] },
        created_at: "2026-12-" + String(seq - 900).padStart(2, "0") + "T00:00:00.000Z"
      },
      extra || {}
    );
    d.rowsOf("learning_items").push(row);
    items[slug] = row;
    return row;
  };
  add("zz-rest-a", "published", 910);
  add("zz-rest-b", "published", 911, { language: "hi", title: "zz हिंदी विश्राम" });
  add("zz-rest-c", "published", 912);
  add("zz-rest-d", "published", 913);
  add("zz-rest-draft", "draft", 914);
  add("zz-rest-review", "in_review", 915);
  add("zz-rest-unpub", "unpublished", 916);
  add("zz-rest-archived", "archived", 917);
  add("zz-rest-flag-off", "published", 918, { is_published: false });
  add("zz-rest-open", "published", 919, { access_level: "open" });
  add("zz-rest-article", "published", 920, { item_kind: "article" });
  add("zz-rest-inactive", "published", 921);
  add("zz-think-a", "published", 922);

  const map = (value, slug, weight, extra) =>
    d.rowsOf("recommendation_map").push(
      Object.assign(
        {
          id: crypto.randomUUID(),
          map_key: "checkin_module",
          source_kind: "tag",
          source_value: value,
          target_kind: "learning_item",
          target_ref: slug,
          weight,
          is_active: true,
          metadata: {}
        },
        extra || {}
      )
    );
  // Not-member modules get the highest weights: they would come first if any check slipped.
  ["zz-rest-draft", "zz-rest-review", "zz-rest-unpub", "zz-rest-archived", "zz-rest-flag-off", "zz-rest-open", "zz-rest-article"].forEach((slug) =>
    map("checkin:rest", slug, 100)
  );
  map("checkin:rest", "zz-rest-inactive", 90, { is_active: false });
  map("checkin:rest", "zz-rest-a", 30);
  map("checkin:rest", "zz-rest-b", 20);
  map("checkin:rest", "zz-rest-c", 10);
  map("checkin:rest", "zz-rest-d", 5);
  map("checkin:thinking", "zz-think-a", 10);
  map("checkin:intention", "zz-rest-draft", 10);
  // Not check-in rows: same slugs, other sources. Never used by "Learn more".
  map("rest", "zz-rest-d", 50, { map_key: "tag_rest_learn" });
  map("checkin:rest", "zz-rest-d", 50, { map_key: "interest_x", source_kind: "interest" });
  return { domain, items };
}

function doubleStore() {
  const d = createPostgrestDouble();
  const seeded = seed(d);
  return { d, store: createSupabaseAuthStore(d.client), seeded };
}

function declare(d, userId, row) {
  d.rowsOf("content_progress").push({
    id: crypto.randomUUID(),
    user_id: userId,
    content_kind: "learning_item",
    content_key: row.slug,
    content_id: row.id,
    progress_pct: 100,
    declared_completed_at: "2026-12-10T00:00:00.000Z",
    updated_at: "2026-12-10T00:00:00.000Z"
  });
}

/** Records every store call (name + args) while still running it. */
function spy(store) {
  const calls = [];
  const proxy = new Proxy(store, {
    get(target, prop) {
      const value = target[prop];
      if (typeof value !== "function") return value;
      return function (...args) {
        calls.push({ name: String(prop), args });
        return value.apply(target, args);
      };
    }
  });
  return { proxy, calls };
}

// ---------------------------------------------------------------------------

describe("Learn more: service over the Supabase store (PostgREST double)", () => {
  test("at most 3 published free_member modules for the area, by map weight, card fields only", async () => {
    const { d, store } = doubleStore();
    const out = await rec.checkinLearnMore(store, { userId: USER_A, area: "rest", areaName: "Rest and Energy" });
    assert.deepEqual(out.area, { key: "rest", name: "Rest and Energy" });
    assert.deepEqual(out.modules.map((m) => m.slug), ["zz-rest-a", "zz-rest-b", "zz-rest-c"]);
    out.modules.forEach((m) => {
      assert.deepEqual(Object.keys(m).sort(), SUGGESTED_MODULE_KEYS.slice().sort());
      assert.equal(m.href, "/app/learn/module/?m=" + m.slug);
      assert.deepEqual(m.knowledge_domain, { slug: "living-well", title_en: "zz Living Well", title_hi: "zz अच्छा जीवन" });
      assert.equal(m.estimated_minutes, 10);
    });
    assert.equal(out.modules[1].language, "hi");
    assert.doesNotMatch(JSON.stringify(out), LEAK);
    assert.doesNotMatch(JSON.stringify(out), new RegExp(APPROVER));
    assertOpsAgainstMigrations(d);
    const mapRead = d.ops.find((o) => o.table === "recommendation_map");
    assert.equal(mapRead.select, "id,map_key,source_kind,source_value,target_kind,target_ref,weight,is_active");
    d.ops.filter((o) => o.table === "learning_items").forEach((o) => {
      assert.notEqual(o.select, "*");
      assert.doesNotMatch(o.select, /summary|written_content|reviewer|approved|metadata|rights/);
    });
  });

  test("equal weights (every admin-set row is 0) follow the library sequence", async () => {
    const { d, store } = doubleStore();
    d.rowsOf("recommendation_map").forEach((r) => {
      if (r.source_value === "checkin:rest") r.weight = 0;
    });
    // Shuffle the stored order so the result cannot depend on it.
    d.rowsOf("recommendation_map").reverse();
    const out = await rec.checkinLearnMore(store, { userId: USER_A, area: "rest" });
    assert.deepEqual(out.modules.map((m) => m.slug), ["zz-rest-a", "zz-rest-b", "zz-rest-c"]);
  });

  test("draft, in review, unpublished, archived, flag-off, open-access, article and inactive rows are never suggested", async () => {
    const { store } = doubleStore();
    const out = await rec.checkinLearnMore(store, { userId: USER_A, area: "rest" });
    const slugs = out.modules.map((m) => m.slug);
    for (const bad of ["zz-rest-draft", "zz-rest-review", "zz-rest-unpub", "zz-rest-archived", "zz-rest-flag-off", "zz-rest-open", "zz-rest-article", "zz-rest-inactive"]) {
      assert.equal(slugs.includes(bad), false, bad);
    }
    // The store queries apply the rule themselves...
    const targets = await store.listCheckinModuleTargets(["checkin:rest"], 60);
    assert.equal(targets.some((r) => r.target_ref === "zz-rest-inactive" || r.map_key !== "checkin_module"), false);
    const index = await store.listPublishedModuleIndex(500);
    assert.equal(index.some((m) => /draft|review|unpub|archived|flag-off|article/.test(m.slug)), false);
    // ...and the service checks again when a store returns more than it should.
    const leaky = Object.create(store);
    leaky.listPublishedModuleIndex = async () =>
      index.concat([
        { id: crypto.randomUUID(), slug: "zz-rest-open", title: "x", item_kind: "module", publication_status: "published", is_published: true, access_level: "open" },
        { id: crypto.randomUUID(), slug: "zz-rest-draft", title: "x", item_kind: "module", publication_status: "draft", is_published: false, access_level: "free_member" }
      ]);
    leaky.listCheckinModuleTargets = async () => [
      { map_key: "checkin_module", source_kind: "tag", source_value: "checkin:rest", target_kind: "learning_item", target_ref: "zz-rest-open", weight: 99, is_active: true },
      { map_key: "checkin_module", source_kind: "tag", source_value: "checkin:rest", target_kind: "learning_item", target_ref: "zz-rest-draft", weight: 99, is_active: true },
      { map_key: "checkin_module", source_kind: "tag", source_value: "checkin:rest", target_kind: "learning_item", target_ref: "zz-rest-c", weight: 1, is_active: false },
      { map_key: "x", source_kind: "interest", source_value: "checkin:rest", target_kind: "learning_item", target_ref: "zz-rest-d", weight: 98, is_active: true },
      { map_key: "x", source_kind: "tag", source_value: "checkin:thinking", target_kind: "learning_item", target_ref: "zz-think-a", weight: 97, is_active: true },
      { map_key: "checkin_module", source_kind: "tag", source_value: "checkin:rest", target_kind: "learning_item", target_ref: "zz-rest-a", weight: 2, is_active: true }
    ];
    const checked = await rec.checkinLearnMore(leaky, { userId: USER_A, area: "rest" });
    assert.deepEqual(checked.modules.map((m) => m.slug), ["zz-rest-a"]);
  });

  test("modules the member declared completed are skipped; another member's completions do not count", async () => {
    const { d, store, seeded } = doubleStore();
    declare(d, USER_A, seeded.items["zz-rest-a"]);
    declare(d, USER_B, seeded.items["zz-rest-b"]);
    const a = await rec.checkinLearnMore(store, { userId: USER_A, area: "rest" });
    assert.deepEqual(a.modules.map((m) => m.slug), ["zz-rest-b", "zz-rest-c", "zz-rest-d"]);
    const b = await rec.checkinLearnMore(store, { userId: USER_B, area: "rest" });
    assert.deepEqual(b.modules.map((m) => m.slug), ["zz-rest-a", "zz-rest-c", "zz-rest-d"]);
    declare(d, USER_A, seeded.items["zz-think-a"]);
    assert.equal(await rec.checkinLearnMore(store, { userId: USER_A, area: "thinking" }), null, "all completed: nothing");
    assertOpsAgainstMigrations(d);
  });

  test("only the session member's own rows are read", async () => {
    const { store } = doubleStore();
    const { proxy, calls } = spy(store);
    await rec.checkinLearnMore(proxy, { userId: USER_A, area: "rest" });
    const own = calls.filter((c) => /Progress|Viewed|Saved/.test(c.name));
    assert.ok(own.length >= 1);
    own.forEach((c) => assert.equal(c.args[0], USER_A, c.name));
    assert.equal(JSON.stringify(calls).includes(USER_B), false);
  });

  test("nothing matches: null, so the result has no learn_more at all", async () => {
    const { store } = doubleStore();
    assert.equal(await rec.checkinLearnMore(store, { userId: USER_A, area: "decisions" }), null, "no rows");
    assert.equal(await rec.checkinLearnMore(store, { userId: USER_A, area: "intention" }), null, "only a draft is mapped");
    const result = { domains: [], preferences: { priority_area: "direction" }, recommendations: [] };
    await rec.attachCheckinLearnMore(result, store, USER_A);
    assert.equal("learn_more" in result, false);
  });

  test("guests, unknown areas and empty input read nothing", async () => {
    const { store } = doubleStore();
    const { proxy, calls } = spy(store);
    assert.equal(await rec.checkinLearnMore(proxy, { userId: null, area: "rest" }), null);
    for (const area of ["anxiety", "checkin:rest", "Rest", "", null, ["rest"], "__proto__"]) {
      assert.equal(await rec.checkinLearnMore(proxy, { userId: USER_A, area }), null, String(area));
    }
    const guestResult = { domains: [], preferences: { priority_area: "sleep_energy" }, recommendations: [] };
    await rec.attachCheckinLearnMore(guestResult, proxy, null);
    assert.equal("learn_more" in guestResult, false);
    assert.deepEqual(calls, []);
  });

  test("the memory store gives the same answer as the Supabase store", async () => {
    const { d, store } = doubleStore();
    const memory = createMemoryAuthStore();
    memory._learningItems = new Map(d.rowsOf("learning_items").map((r) => [r.id, Object.assign({}, r)]));
    memory._recommendationMap = new Map(d.rowsOf("recommendation_map").map((r) => [r.id, Object.assign({}, r)]));
    const fromDouble = await rec.checkinLearnMore(store, { userId: USER_A, area: "rest" });
    const fromMemory = await rec.checkinLearnMore(memory, { userId: USER_A, area: "rest" });
    assert.deepEqual(
      fromMemory.modules.map((m) => [m.slug, m.title, m.language, m.estimated_minutes, m.href]),
      fromDouble.modules.map((m) => [m.slug, m.title, m.language, m.estimated_minutes, m.href])
    );
  });
});

// ---------------------------------------------------------------------------

function responses(optionForQ1to30, q31, q32, q33, extra) {
  const out = [];
  for (let n = 1; n <= 30; n += 1) out.push(Object.assign({ question_number: n, option_value: optionForQ1to30, is_skipped: false }, extra || {}));
  out.push({ question_number: 31, option_value: q31, is_skipped: false });
  out.push({ question_number: 32, option_value: q32, is_skipped: false });
  out.push({ question_number: 33, option_value: q33, is_skipped: false });
  return out;
}

function scores(values) {
  const out = {};
  AREAS.forEach((key, i) => {
    out[key] = { status: "scored", score_display: values[i], band_key: "b", band_label: "Band" };
  });
  return out;
}

function publicResult(resp, domainScores) {
  return checkinResult.buildPublicResult({
    attempt: { id: "11111111-1111-4111-8111-111111111111", status: "completed" },
    scoreRow: { domain_scores: domainScores },
    responses: resp,
    practices: [],
    lessons: []
  });
}

describe("Learn more depends only on the area", () => {
  test("different answers with the same area give the same suggestions, and no answer reaches the store", async () => {
    const { store } = doubleStore();
    const first = spy(store);
    const resultA = publicResult(responses("never", "sleep_energy", "m5", "reading"), scores([1, 2, 3, 4, 5, 6]));
    await rec.attachCheckinLearnMore(resultA, first.proxy, USER_A);

    const second = spy(store);
    const resultB = publicResult(
      responses("d8_14", "sleep_energy", "m30_plus", "guided_audio", { answer_text: "zz typed words I feel worried" }),
      scores([14, 1, 0, 9, 12, 3])
    );
    await rec.attachCheckinLearnMore(resultB, second.proxy, USER_A);

    assert.deepEqual(resultA.learn_more, resultB.learn_more);
    assert.equal(resultA.learn_more.area.key, "rest");
    const mapCalls = (calls) => calls.filter((c) => c.name === "listCheckinModuleTargets").map((c) => c.args);
    assert.deepEqual(mapCalls(first.calls), [[["checkin:rest"], 60]]);
    assert.deepEqual(mapCalls(second.calls), mapCalls(first.calls));
    const sent = JSON.stringify(first.calls.concat(second.calls).map((c) => c.args));
    assert.doesNotMatch(sent, /never|d8_14|m30_plus|guided_audio|reading|worried|sleep_energy/);
  });

  test("the emphasised area: question 31 first, else the highest score (ties keep the area order), else none", () => {
    const base = { domains: checkinResult.buildPublicDomains(scores([3, 9, 9, 1, 0, 2]), {}, []) };
    const withChoice = (q31) => Object.assign({}, base, { preferences: { priority_area: q31 } });
    assert.equal(checkinResult.emphasisedArea(withChoice("thinking")), "thinking");
    assert.equal(checkinResult.emphasisedArea(withChoice("emotions")), "emotional");
    assert.equal(checkinResult.emphasisedArea(withChoice("sleep_energy")), "rest");
    assert.equal(checkinResult.emphasisedArea(withChoice("relationships")), "relationships");
    assert.equal(checkinResult.emphasisedArea(withChoice("habits")), "intention");
    assert.equal(checkinResult.emphasisedArea(withChoice("direction")), "decisions");
    assert.equal(checkinResult.emphasisedArea(withChoice("undecided")), "emotional", "tie 9/9: emotional comes before rest");
    assert.equal(checkinResult.emphasisedArea(withChoice(null)), "emotional");
    const nothing = { preferences: { priority_area: "undecided" }, domains: checkinResult.buildPublicDomains(scores([0, 0, 0, 0, 0, 0]), {}, []) };
    assert.equal(checkinResult.emphasisedArea(nothing), null);
    assert.equal(checkinResult.emphasisedArea({ preferences: {}, domains: checkinResult.buildPublicDomains({}, {}, []) }), null);
    assert.equal(checkinResult.areaName(base, "rest"), "Rest and Energy");
  });

  test("a module shown in Learn more is not repeated in the general suggestions", async () => {
    const { store } = doubleStore();
    const result = {
      domains: [],
      preferences: { priority_area: "sleep_energy" },
      recommendations: [
        { kind: "lesson", slug: "zz-rest-a", title: "zz zz-rest-a", href: "/app/learn/module/?m=zz-rest-a" },
        { kind: "practice", slug: "zz-rest-a", title: "practice with the same slug", href: "/guided-practices/zz-rest-a/" },
        { kind: "lesson", slug: "zz-rest-d", title: "zz zz-rest-d", href: "/app/learn/module/?m=zz-rest-d" }
      ]
    };
    await rec.attachCheckinLearnMore(result, store, USER_A);
    assert.deepEqual(result.recommendations.map((r) => r.kind + ":" + r.slug), ["practice:zz-rest-a", "lesson:zz-rest-d"]);
  });
});

// ---------------------------------------------------------------------------

describe("Store writes: check-in area rows (PostgREST double)", () => {
  test("replace upserts and deletes only this module's check-in rows; columns and conflict keys exist", async () => {
    const { d, store } = doubleStore();
    const others = () =>
      d.rowsOf("recommendation_map")
        .filter((r) => !(r.target_ref === "zz-rest-d" && r.source_kind === "tag" && r.source_value.startsWith("checkin:")))
        .map((r) => r.id)
        .sort();
    const before = others();
    d.ops.length = 0;
    const counts = await store.replaceCheckinAreaRowsForModule("zz-rest-d", {
      sourceValues: ["checkin:rest", "checkin:thinking"],
      allSourceValues: CHECKIN_SOURCE_VALUES,
      mapKey: rec.CHECKIN_MAP_KEY
    });
    assert.deepEqual(counts, { added: 1, removed: 0 });
    assert.deepEqual(others(), before, "no other row added, changed or removed");
    const rows = await store.listCheckinAreaRowsForModule("zz-rest-d", CHECKIN_SOURCE_VALUES);
    assert.deepEqual(rows.map((r) => r.source_value).sort(), ["checkin:rest", "checkin:thinking"]);
    assertOpsAgainstMigrations(d);
    const upsert = d.ops.find((o) => o.op === "upsert");
    assert.equal(upsert.table, "recommendation_map");
    assert.deepEqual(upsert.keys.sort(), ["is_active", "map_key", "source_kind", "source_value", "target_kind", "target_ref", "updated_at"]);
    assert.equal(d.ops.some((o) => o.op === "delete" && o.table !== "recommendation_map"), false);

    // Again with the same areas: the upsert updates, nothing duplicates.
    assert.deepEqual(
      await store.replaceCheckinAreaRowsForModule("zz-rest-d", { sourceValues: ["checkin:rest", "checkin:thinking"], allSourceValues: CHECKIN_SOURCE_VALUES, mapKey: rec.CHECKIN_MAP_KEY }),
      { added: 0, removed: 0 }
    );
    assert.equal((await store.listCheckinAreaRowsForModule("zz-rest-d", CHECKIN_SOURCE_VALUES)).length, 2);

    const cleared = await store.replaceCheckinAreaRowsForModule("zz-rest-d", { sourceValues: [], allSourceValues: CHECKIN_SOURCE_VALUES, mapKey: rec.CHECKIN_MAP_KEY });
    assert.deepEqual(cleared, { added: 0, removed: 2 });
    assert.deepEqual(await store.listCheckinAreaRowsForModule("zz-rest-d", CHECKIN_SOURCE_VALUES), []);
    assert.deepEqual(others(), before);
    assertOpsAgainstMigrations(d);
  });

  test("the six allowed source values are exactly checkin:<area>", () => {
    assert.deepEqual(rec.CHECKIN_AREAS, AREAS);
    assert.deepEqual(CHECKIN_SOURCE_VALUES, AREAS.map((a) => "checkin:" + a));
    assert.equal(rec.checkinSourceValue("anxiety"), null);
    assert.equal(rec.checkinSourceValue("toString"), null);
  });
});

// ---------------------------------------------------------------------------

describe("Every learning suggestion uses the published-module rule and the module page", () => {
  test("check-in lessons query: published free_member modules only, migration columns", async () => {
    const { d } = doubleStore();
    const { data, error } = await checkinResult.selectMemberModuleLessons(d.client);
    assert.equal(error, null);
    assert.deepEqual(data.map((r) => r.slug).sort(), ["zz-rest-a", "zz-rest-b", "zz-rest-c", "zz-rest-d", "zz-rest-inactive", "zz-think-a"]);
    assertOpsAgainstMigrations(d);
  });

  test("recommendResources and refreshSuggestedResources link modules to the module page and drop anything else", () => {
    const module = { id: "m1", slug: "zz-rest-a", title: "zz Rest", item_kind: "module", publication_status: "published", is_published: true, access_level: "free_member", metadata: { tags: ["rest"] } };
    const article = { id: "m2", slug: "zz-article", title: "zz Article", item_kind: "article", is_published: true, metadata: { tags: ["rest"] } };
    const open = Object.assign({}, module, { id: "m3", slug: "zz-open", access_level: "open" });
    const draft = Object.assign({}, module, { id: "m4", slug: "zz-draft", publication_status: "draft", is_published: false });
    const out = checkinResult.recommendResources({ practices: [], lessons: [module, article, open, draft], domain_scores: {}, q31: "sleep_energy" });
    assert.deepEqual(out.map((r) => [r.slug, r.href]), [["zz-rest-a", "/app/learn/module/?m=zz-rest-a"]]);
    const refreshed = checkinResult.refreshSuggestedResources(
      [{ kind: "lesson", slug: "zz-rest-a" }, { kind: "lesson", slug: "zz-article" }],
      [],
      [module, article],
      null
    );
    assert.equal(refreshed[0].href, "/app/learn/module/?m=zz-rest-a");
    assert.equal(refreshed[1].available, false);
    assert.equal(refreshed[1].href, null);
  });

  test("Home: learning targets are published free_member modules with module links; check-in rows stay out of Home", async () => {
    const store = createMemoryAuthStore();
    const pub = { item_kind: "module", publication_status: "published", is_published: true, access_level: "free_member", language: "en", estimated_minutes: 7, created_at: "2026-12-01T00:00:00.000Z" };
    store._learningItems = new Map([
      ["l1", Object.assign({}, pub, { id: "l1", slug: "zz-home-mod", title: "zz Home Module", sequence_number: 930 })],
      ["l2", Object.assign({}, pub, { id: "l2", slug: "zz-home-article", title: "zz Article", item_kind: "article", sequence_number: 931 })],
      ["l3", Object.assign({}, pub, { id: "l3", slug: "zz-home-open", title: "zz Open", access_level: "open", sequence_number: 932 })],
      ["l4", Object.assign({}, pub, { id: "l4", slug: "zz-home-draft", title: "zz Draft", publication_status: "draft", is_published: false, sequence_number: 933 })],
      ["l5", Object.assign({}, pub, { id: "l5", slug: "zz-home-checkin", title: "zz Checkin Only", sequence_number: 934 })]
    ]);
    store._recommendationMap = new Map(
      ["zz-home-mod", "zz-home-article", "zz-home-open", "zz-home-draft"]
        .map((slug, i) => ["g" + i, { map_key: "org_" + i, source_kind: "segment", source_value: "general", target_kind: "learning_item", target_ref: slug, weight: 20, is_active: true }])
        .concat([["c1", { map_key: "checkin_module", source_kind: "segment", source_value: "checkin:rest", target_kind: "learning_item", target_ref: "zz-home-checkin", weight: 99, is_active: true }]])
    );
    const newest = await store.listNewestPublishedLearningItems(10);
    assert.deepEqual(newest.map((r) => r.slug).sort(), ["zz-home-checkin", "zz-home-mod"]);
    // Without the "newest" fallback, zz-home-checkin could only arrive through its check-in row.
    store.listNewestPublishedLearningItems = async () => [];
    const out = await rec.buildRecommendations(store, { userId: null });
    const learning = out.items.filter((i) => i.kind === "learning_item");
    assert.deepEqual(Array.from(new Set(learning.map((i) => i.item.slug))), ["zz-home-mod"]);
    learning.forEach((i) => {
      assert.equal(i.item.href, "/app/learn/module/?m=zz-home-mod");
      assert.deepEqual(Object.keys(i.item).sort(), ["duration_label", "estimated_minutes", "href", "id", "item_kind", "language", "slug", "title"]);
    });
    assert.equal(JSON.stringify(out).includes("zz-home-checkin"), false);
  });

  test("Home over the Supabase store: newest modules read uses migration columns; one shared module index read", async () => {
    const { d, store } = doubleStore();
    d.rowsOf("recommendation_map").push({ id: crypto.randomUUID(), map_key: "org_learn", source_kind: "segment", source_value: "general", target_kind: "learning_item", target_ref: "zz-rest-c", weight: 16, is_active: true, metadata: {} });
    const newest = await store.listNewestPublishedLearningItems(4);
    assert.ok(newest.every((r) => r.item_kind === "module" && r.access_level === "free_member" && r.is_published === true));
    const { proxy, calls } = spy(store);
    const payload = await buildHomeDashboard(proxy, {
      signed_in: true,
      user: { id: USER_A, display_id: "CSL-TEST-A", last_login_at: new Date().toISOString(), created_at: new Date().toISOString() },
      profile: { display_name: "zz Member" }
    });
    assert.equal(calls.filter((c) => c.name === "listPublishedModuleIndex").length, 1, "Continue card and recommendations share one read");
    assert.equal(calls.some((c) => c.name === "getLearningItemBySlug" && c.args[0] === "zz-rest-c"), false, "no per-row target lookup");
    const recLearning = (payload.sections.recommended ? payload.sections.recommended.items : []).filter((i) => i.kind === "learning_item");
    assert.ok(recLearning.some((i) => i.item.slug === "zz-rest-c" && i.item.href === "/app/learn/module/?m=zz-rest-c"));
    assert.doesNotMatch(JSON.stringify(payload.sections.recommended || {}), LEAK);
    d.ops.filter((o) => o.table === "learning_items").forEach((o) => assert.notEqual(o.select, "*"));
  });
});

// ---------------------------------------------------------------------------
// Routing: no new function file, no new rewrite; the check-in result keeps its rewrite.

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

function applyRewrite(vercel, urlPath) {
  for (const rule of vercel.rewrites || []) {
    const names = [];
    const pattern = rule.source.replace(/:([A-Za-z_]+)/g, (_m, n) => {
      names.push(n);
      return "([^/]+)";
    });
    const m = new RegExp("^" + pattern + "$").exec(urlPath);
    if (!m) continue;
    let dest = rule.destination;
    names.forEach((n, i) => {
      dest = dest.replace(":" + n, m[i + 1]);
    });
    return dest;
  }
  return null;
}

describe("Routing (Vercel-style) and function count", () => {
  test("result keeps /api/checkin/result/<id>; admin areas use the one-segment /api/admin/modules; 9 functions; no buildCommand", async () => {
    const vercel = JSON.parse(fs.readFileSync(path.join(root, "vercel.json"), "utf8"));
    assert.equal("buildCommand" in vercel, false);
    assert.equal(listVercelFunctions(path.join(root, "api")).length, 9);
    assert.equal(applyRewrite(vercel, "/api/admin/modules"), null, "one segment after the group: no rewrite needed");
    assert.equal((vercel.rewrites || []).some((r) => /checkin_area|checkin-areas|learn-more/.test(r.source + r.destination)), false);

    const ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const dest = applyRewrite(vercel, "/api/checkin/result/" + ID);
    assert.equal(dest, "/api/checkin/result?id=" + ID);
    const { getAuthEnv } = require("../../api/_lib/env.js");
    const { resetRuntimeForTests } = require("../../api/_lib/runtime.js");
    resetRuntimeForTests({ env: Object.assign(getAuthEnv(), { appEnv: "test", isProduction: false, supabaseUrl: "", supabaseServiceRoleKey: "" }) });
    const dispatcher = require("../../api/checkin/[...path].js");
    const query = Object.assign({ path: "result" }, Object.fromEntries(new URL(dest, "https://x.test").searchParams));
    const res = {
      statusCode: 200,
      headers: {},
      body: "",
      setHeader(k, v) {
        this.headers[String(k).toLowerCase()] = v;
      },
      getHeader(k) {
        return this.headers[String(k).toLowerCase()];
      },
      end(b) {
        this.body = b || "";
      }
    };
    // Vercel keeps the original public address in req.url and merges the rewrite query.
    await dispatcher({ method: "GET", url: "/api/checkin/result/" + ID, query, headers: {} }, res);
    assert.equal(res.statusCode, 503, "reached the result route itself (no data layer in this test)");
    assert.equal(JSON.parse(res.body).debug.reason, "service_unavailable");
  });
});

// ---------------------------------------------------------------------------
// The check-in result page ("Learn more about this area").

const RESULT_HTML = fs.readFileSync(path.join(root, "app/assessment/result/index.html"), "utf8");
const RESULT_SRC = fs.readFileSync(path.join(root, "js/checkin-result.js"), "utf8");
const EN = JSON.parse(fs.readFileSync(path.join(root, "app/i18n/en.json"), "utf8"));
const HI = JSON.parse(fs.readFileSync(path.join(root, "app/i18n/hi.json"), "utf8"));
const HI_REVIEW = fs.readFileSync(path.join(root, "app/i18n/HI-REVIEW.md"), "utf8");
const APP_CSS = fs.readFileSync(path.join(root, "app/css/app.css"), "utf8");
const HOSTILE = "<img src=x onerror=alert(1)>";

function learnMore() {
  return {
    area: { key: "rest", name: "Rest and Energy" },
    modules: [
      { slug: "zz-lib-understanding", title: HOSTILE, language: "en", estimated_minutes: 8, knowledge_domain: { slug: "living-well", title_en: "Living Well", title_hi: "अच्छा जीवन" }, href: "/app/learn/module/?m=zz-lib-understanding" },
      { slug: "zz-lib-living", title: "zz जीवन जीना", language: "hi", estimated_minutes: null, knowledge_domain: null, href: "/app/learn/module/?m=zz-lib-living" },
      { slug: "zz-bad", title: "zz Bad link", language: "en", href: "javascript:alert(1)" }
    ]
  };
}

async function mountResult(result, opts) {
  const o = opts || {};
  const doc = buildDocument(RESULT_HTML);
  if (o.lang === "hi") {
    doc.documentElement.setAttribute("lang", "hi");
    doc.querySelectorAll("[data-result-learn] [data-i18n]").forEach((el) => {
      const key = el.getAttribute("data-i18n");
      if (HI[key]) el.textContent = HI[key];
    });
  }
  const alerts = [];
  const body = Object.assign(
    { attempt_id: "x", domains: [], observations: [], recommendations: [], report_offer: {}, save_prompt: { signed_in: true } },
    result
  );
  const win = {
    location: { pathname: "/app/assessment/result/11111111-1111-4111-8111-111111111111/", search: "" },
    setTimeout: (fn) => setImmediate(fn)
  };
  const context = {
    document: doc,
    window: win,
    console,
    Promise,
    URLSearchParams,
    alert: (m) => alerts.push(m),
    confirm: (m) => alerts.push(m),
    fetch: async () => ({ ok: true, status: 200, json: async () => ({ ok: true, result: body }) })
  };
  vm.runInNewContext(RESULT_SRC, context, { filename: "checkin-result.js" });
  await tick();
  return { doc, q: (s) => doc.querySelector(s), qa: (s) => doc.querySelectorAll(s), alerts };
}

describe("Check-in result page: Learn more block", () => {
  test("cards link to the module page; data is text only; a bad link is dropped; the reason names the area only", async () => {
    const page = await mountResult({ learn_more: learnMore() });
    const block = page.q("[data-result-learn]");
    assert.equal(block.hidden, false);
    assert.equal(page.q('[id="checkin-learn-title"]').textContent, "Learn more about this area");
    assert.equal(page.q("[data-result-learn-because]").textContent, "Because you looked at: Rest and Energy");
    const links = page.qa("[data-result-learn-list] a");
    assert.equal(links.length, 2);
    assert.equal(links[0].getAttribute("href"), "/app/learn/module/?m=zz-lib-understanding");
    assert.equal(links[0].querySelector(".checkin-learn-title").textContent, HOSTILE);
    assert.equal(links[0].querySelector(".checkin-learn-meta").textContent, "Living Well · 8 min · English");
    assert.equal(links[1].querySelector(".checkin-learn-title").getAttribute("lang"), "hi");
    assert.equal(links[1].querySelector(".checkin-learn-meta").textContent, "Hindi");
    assert.equal(page.doc.innerHTMLWrites.some((w) => w.includes("img src=x") || w.includes("zz-lib")), false, "no innerHTML with module data");
    assert.deepEqual(page.alerts, []);
  });

  test("no learn_more (or nothing valid in it): the block stays hidden and empty, with no error", async () => {
    for (const lm of [undefined, null, { area: { key: "rest" }, modules: [] }, { area: { key: "anxiety" }, modules: learnMore().modules }]) {
      const page = await mountResult(lm === undefined ? {} : { learn_more: lm });
      assert.equal(page.q("[data-result-learn]").hidden, true, JSON.stringify(lm));
      assert.equal(page.qa("[data-result-learn-list] li").length, 0);
      assert.equal(page.q("[data-result-status]").textContent, "");
    }
  });

  test("Hindi: labels come from hi.json, the area name and domain are Hindi", async () => {
    const page = await mountResult({ learn_more: learnMore() }, { lang: "hi" });
    assert.equal(page.q("[data-result-learn-because]").textContent, HI["checkinLearn.because"].replace("{area}", HI["checkinLearn.area.rest"]));
    assert.match(page.q("[data-result-learn-because]").textContent, /विश्राम और ऊर्जा/);
    const meta = page.qa("[data-result-learn-list] .checkin-learn-meta")[0].textContent;
    assert.equal(meta, "अच्छा जीवन · " + HI["learn.minutes"].replace("{n}", "8") + " · " + HI["contentLang.en"]);
  });

  test("strings: in en.json, hi.json and HI-REVIEW; neutral wording; 44px cards", () => {
    const keys = ["checkinLearn.title", "checkinLearn.because", "checkinLearn.note"].concat(AREAS.map((a) => "checkinLearn.area." + a));
    keys.forEach((k) => {
      assert.ok(EN[k], "en " + k);
      assert.ok(HI[k], "hi " + k);
      assert.ok(HI_REVIEW.includes("| " + k + " | " + HI[k] + " |"), "HI-REVIEW " + k);
      assert.ok(RESULT_HTML.includes('data-i18n="' + k + '"'), "page " + k);
    });
    const english = keys.map((k) => EN[k]).join(" | ");
    assert.doesNotMatch(english, /\byou (are|feel|seem|have)\b|anxi|depress|disorder|symptom|stress|struggl/i);
    assert.match(EN["checkinLearn.note"], /not a diagnosis/);
    assert.match(APP_CSS, /\.checkin-learn-card \{[^}]*min-height: 44px/);
    assert.match(RESULT_HTML, /data-result-learn hidden/);
  });
});
