import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { createActivityService } = require("../../api/_lib/activity-service.js");
const { createMemoryAuthStore } = require("../../api/_lib/auth-store-memory.js");

function seed(store) {
  store._practices = new Map([
    [
      "p1",
      {
        id: "p1",
        slug: "test-yoga-nidra-short",
        title: "Yoga Nidra Short (TEST)",
        duration_seconds: 100,
        publication_status: "published",
        is_published: true
      }
    ]
  ]);
  store._moduleStatus = new Map([
    [
      "practice_completion",
      {
        module_key: "practice_completion",
        status: "available",
        metadata: { completion_percent: 90 }
      }
    ]
  ]);
}

test("refresh with same dedupe_key does not double-count", async () => {
  const store = createMemoryAuthStore();
  seed(store);
  const activity = createActivityService({ store: store });
  const body = {
    event_type: "dashboard_view",
    subject_key: "home",
    dedupe_key: "dashboard_view:home:s1:2026-12-10"
  };
  const first = await activity.recordEvent("u1", body);
  const second = await activity.recordEvent("u1", body);
  assert.equal(first.ok, true);
  assert.equal(first.body.duplicate, false);
  assert.equal(second.body.duplicate, true);
});

test("completion uses real playback percent from settings (default 90)", async () => {
  const store = createMemoryAuthStore();
  seed(store);
  const activity = createActivityService({ store: store });
  assert.equal(await activity.getCompletionPercent(), 90);

  // 89 seconds of 100 = under threshold
  const mid = await activity.savePosition("u1", {
    subject_kind: "practice",
    subject_key: "test-yoga-nidra-short",
    position_seconds: 89,
    playback_delta_seconds: 89,
    session_id: "s-complete",
    reason: "interval"
  });
  assert.equal(mid.body.completed_now, false);

  const done = await activity.savePosition("u1", {
    subject_kind: "practice",
    subject_key: "test-yoga-nidra-short",
    position_seconds: 95,
    playback_delta_seconds: 6,
    session_id: "s-complete",
    reason: "pause"
  });
  assert.equal(done.body.completed_now, true);
  assert.equal(done.body.progress.completed, true);
});

test("progress summary has 7d 30d all and no health score", async () => {
  const store = createMemoryAuthStore();
  seed(store);
  const activity = createActivityService({ store: store });
  await activity.recordEvent("u1", {
    event_type: "practice_start",
    subject_kind: "practice",
    subject_key: "test-yoga-nidra-short",
    playback_delta_seconds: 120,
    dedupe_key: "practice_start:test:s1"
  });
  const summary = await activity.getProgressSummary("u1");
  assert.ok(summary.ranges["7d"]);
  assert.ok(summary.ranges["30d"]);
  assert.ok(summary.ranges.all);
  assert.equal(summary.ranges.all.practice_minutes >= 2, true);
  assert.match(summary.note, /No health score/i);
  assert.doesNotMatch(JSON.stringify(summary), /health_score|leaderboard_rank/i);
});

test("save remove restart and recently viewed", async () => {
  const store = createMemoryAuthStore();
  seed(store);
  const activity = createActivityService({ store: store });
  const saved = await activity.saveItem("u1", {
    item_kind: "practice",
    item_key: "test-yoga-nidra-short"
  });
  assert.equal(saved.ok, true);
  const list = await activity.getSaved("u1");
  assert.equal(list.saved.length, 1);

  await activity.touchRecentlyViewed("u1", {
    item_kind: "practice",
    item_key: "test-yoga-nidra-short"
  });
  const recent = await activity.getRecent("u1");
  assert.equal(recent.recent.length, 1);

  await activity.savePosition("u1", {
    subject_kind: "practice",
    subject_key: "test-yoga-nidra-short",
    position_seconds: 40,
    playback_delta_seconds: 40,
    session_id: "s-r"
  });
  const restarted = await activity.restartPractice("u1", {
    subject_key: "test-yoga-nidra-short"
  });
  assert.equal(restarted.body.progress.position_seconds, 0);
  assert.ok(restarted.body.progress.playback_seconds >= 40);

  const removed = await activity.removeSaved("u1", {
    item_kind: "practice",
    item_key: "test-yoga-nidra-short"
  });
  assert.equal(removed.body.removed, true);
  const after = await activity.getSaved("u1");
  assert.equal(after.saved.length, 0);
});
