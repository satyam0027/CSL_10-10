/**
 * Stricter input on /api/member/activity (Part 7 loose ends, from Part 4):
 * the generic "event" stores only allow-listed metadata (whole seconds, clamped)
 * and never browser text; a save with an empty, malformed or unknown key is 422
 * and writes nothing. The exact payloads the real pages send still work.
 * Runs through the real member catch-all (session, CSRF) over the memory store.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, test } from "node:test";
import { httpHarness } from "../helpers/admin-http.mjs";

const require = createRequire(import.meta.url);
const memberActivity = require("../../js/member-activity.js");

async function setup() {
  const h = await httpHarness();
  const practice = await h.store.createPractice({
    slug: "zz-strict-breath",
    title: "zz Strict Breath",
    duration_seconds: 100,
    publication_status: "published",
    is_published: true
  });
  const domain = (await h.store.listKnowledgeDomains())[0];
  const mod = await h.store.createModule({
    slug: "zz-strict-module",
    title: "zz Strict Module",
    language: "en",
    knowledge_domain_id: domain.id,
    sequence_number: 916,
    module_code: "CSL-KM-916"
  });
  await h.store.updateModule(mod.id, { publication_status: "published" });
  const member = await h.user("zz-strict@curesoullife.test", null, false);
  return { h, practice, mod, member };
}

function post(h, token, body) {
  return h.call({ method: "POST", token, url: "/api/member/activity", query: { path: ["activity"] }, body, router: "member" });
}

const events = (h) => Array.from((h.store._activityEvents || new Map()).values());
const saved = (h) => Array.from((h.store._savedItems || new Map()).values());

/** What js/member-activity.js recordEvent() puts on the wire. */
function pageEvent(eventType, fields) {
  let sent = null;
  const before = globalThis.CSLAuthApi;
  globalThis.CSLAuthApi = { postMemberActivity: async (payload) => ((sent = payload), { ok: true }) };
  try {
    memberActivity.recordEvent(eventType, fields);
  } finally {
    globalThis.CSLAuthApi = before;
  }
  return sent;
}

describe("generic event: allow-listed metadata only", () => {
  test("only playback_delta_seconds and position_seconds are stored, as clamped whole numbers; everything else is dropped", async () => {
    const { h, practice, member } = await setup();
    const r = await post(h, member.token, {
      action: "event",
      event_type: "practice_start",
      subject_kind: "practice",
      subject_key: practice.slug,
      subject_id: "11111111-1111-4111-8111-111111111111",
      playback_delta_seconds: 99999,
      position_seconds: "12.7",
      occurred_at: "1999-01-01T00:00:00Z",
      session_id: "s_abc",
      display_name: "Pat",
      metadata: { note: "I feel anxious today", email: "pat@example.com", nested: { a: 1 }, position_seconds: 5 }
    });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const [ev] = events(h);
    assert.deepEqual(ev.metadata, { playback_delta_seconds: 3600, position_seconds: 12 });
    assert.equal(ev.subject_id, practice.id, "the id comes from the practice lookup, not the browser");
    assert.notEqual(ev.occurred_at.slice(0, 4), "1999", "the server sets the time");
    const text = JSON.stringify(events(h));
    for (const banned of ["anxious", "pat@example.com", "Pat", "nested", "s_abc\""]) assert.equal(text.includes(banned), false, banned);
  });

  test("metadata values may also come inside metadata; non-numbers become the default", async () => {
    const { h, member } = await setup();
    await post(h, member.token, {
      action: "event",
      event_type: "dashboard_view",
      subject_kind: "dashboard",
      subject_key: "home",
      metadata: { playback_delta_seconds: 30, position_seconds: "abc" }
    });
    assert.deepEqual(events(h)[0].metadata, { playback_delta_seconds: 30, position_seconds: null });
  });

  test("a dedupe key with spaces or other text is replaced by the server's own key", async () => {
    const { h, member } = await setup();
    await post(h, member.token, { action: "event", event_type: "dashboard_view", subject_kind: "dashboard", subject_key: "home", dedupe_key: "my diary: today was hard" });
    await post(h, member.token, { action: "event", event_type: "dashboard_view", subject_kind: "dashboard", subject_key: "home", dedupe_key: "x".repeat(221) });
    const keys = events(h).map((e) => e.dedupe_key);
    assert.equal(keys.length, 1, "both fall back to the same day key, so the second is a duplicate");
    assert.match(keys[0], /^dashboard_view:\d{4}-\d{2}-\d{2}$/);
  });

  test("unknown subject kind, malformed key and unknown practice are 422 and nothing is written", async () => {
    const { h, member } = await setup();
    const cases = [
      [{ subject_kind: "diary", subject_key: "home" }, "subject_kind"],
      [{ subject_kind: "practice", subject_key: "I feel sad" }, "subject_key"],
      [{ subject_kind: "practice", subject_key: "A".repeat(10) }, "subject_key"],
      [{ subject_kind: "practice", subject_key: "a".repeat(121) }, "subject_key"],
      [{ subject_kind: "practice", subject_key: "zz-no-such-practice" }, "subject_key"]
    ];
    for (const [fields, field] of cases) {
      const r = await post(h, member.token, Object.assign({ action: "event", event_type: "practice_start" }, fields));
      assert.equal(r.status, 422, JSON.stringify(fields));
      assert.deepEqual(r.body.fields, [field], JSON.stringify(fields));
    }
    assert.equal(events(h).length, 0);
  });

  test("the exact payloads the pages send still work", async () => {
    const { h, practice, member } = await setup();
    const home = pageEvent("dashboard_view", { subject_kind: "dashboard", subject_key: "home" });
    const start = pageEvent("practice_start", { subject_kind: "practice", subject_key: practice.slug, position_seconds: 0, playback_delta_seconds: 0, duration_seconds: 100 });
    const complete = pageEvent("practice_complete", { subject_kind: "practice", subject_key: practice.slug, position_seconds: 100, playback_delta_seconds: 0, duration_seconds: 100 });
    for (const body of [home, start, complete]) {
      const r = await post(h, member.token, body);
      assert.equal(r.status, 200, JSON.stringify(body) + " " + JSON.stringify(r.body));
      assert.equal(r.body.duplicate, false);
    }
    assert.deepEqual(events(h).map((e) => e.event_type).sort(), ["dashboard_view", "practice_complete", "practice_start"]);
    events(h).forEach((e) => assert.match(e.dedupe_key, /^[A-Za-z0-9_.:-]+$/));
    const again = await post(h, member.token, home);
    assert.equal(again.body.duplicate, true, "the page's own dedupe key still prevents a refresh double-count");
  });
});

describe("save: empty, malformed or unknown key is 422", () => {
  test("empty, missing, malformed and unknown keys are refused; no event and no saved row", async () => {
    const { h, member } = await setup();
    for (const body of [
      { action: "save", item_kind: "practice", item_key: "" },
      { action: "save", item_kind: "practice" },
      { action: "save", item_kind: "learning_item", item_key: "   " },
      { action: "save", item_kind: "practice", item_key: "Not A Slug" },
      { action: "save", item_kind: "practice", item_key: "zz-no-such-practice" },
      { action: "save", item_kind: "learning_item", item_key: "zz-no-such-module" },
      { action: "save", item_kind: "practice", item_id: "11111111-1111-4111-8111-111111111111" },
      { action: "save", item_kind: "notes", item_key: "zz-strict-breath" }
    ]) {
      const r = await post(h, member.token, body);
      assert.equal(r.status, 422, JSON.stringify(body));
      assert.equal(r.body.ok, false);
      assert.equal(r.body.error, "validation");
    }
    assert.equal(events(h).length, 0, "a refused save writes no content_saved event");
    assert.equal(saved(h).length, 0);
  });

  test("the save payloads the pages send still work (practice library, player, learning library, module page) and Remove by id still works", async () => {
    const { h, practice, mod, member } = await setup();
    const p = await post(h, member.token, { action: "save", item_kind: "practice", item_key: practice.slug });
    assert.equal(p.status, 200, JSON.stringify(p.body));
    const m = await post(h, member.token, { action: "save", item_kind: "learning_item", item_key: mod.slug });
    assert.equal(m.status, 200, JSON.stringify(m.body));
    assert.equal(saved(h).length, 2);
    assert.deepEqual(events(h).map((e) => e.event_type), ["content_saved", "content_saved"]);
    const removed = await post(h, member.token, { action: "unsave", item_kind: "learning_item", item_id: mod.id });
    assert.equal(removed.status, 200);
    assert.equal(saved(h).length, 1);
  });
});

describe("position, view and restart keep working with the players' payloads", () => {
  test("every reason the players send is kept; any other reason is stored as 'position'", async () => {
    const { h, practice, member } = await setup();
    const reasons = ["interval", "pause", "seek", "ended", "exit", "complete", "my private note"];
    for (let i = 0; i < reasons.length; i += 1) {
      const r = await post(h, member.token, {
        action: "position",
        subject_kind: "practice",
        subject_key: practice.slug,
        position_seconds: i + 1,
        playback_delta_seconds: 1,
        duration_seconds: 100,
        session_id: "s_" + i,
        reason: reasons[i]
      });
      assert.equal(r.status, 200, reasons[i]);
    }
    const vias = events(h).filter((e) => e.dedupe_key.startsWith("playback:")).map((e) => e.metadata.via);
    assert.deepEqual(vias, ["interval", "pause", "seek", "ended", "exit", "complete", "position"]);
  });

  test("view and restart with the pages' payloads; a malformed key is refused", async () => {
    const { h, practice, member } = await setup();
    assert.equal((await post(h, member.token, { action: "view", item_kind: "practice", item_key: practice.slug })).status, 200);
    assert.equal((await post(h, member.token, { action: "restart", subject_kind: "practice", subject_key: practice.slug })).status, 200);
    assert.equal((await post(h, member.token, { action: "view", item_kind: "practice", item_key: "Bad Key" })).status, 422);
    assert.equal((await post(h, member.token, { action: "view", item_kind: "practice", item_id: "11111111-1111-4111-8111-111111111111" })).status, 422);
    assert.equal((await post(h, member.token, { action: "position", subject_kind: "practice", subject_key: "Bad Key", playback_delta_seconds: 5 })).status, 422);
  });
});
