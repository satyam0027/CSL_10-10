"use strict";

/**
 * Part 6 Step 2 — permissions, storage adapter helpers, proposed SQL guards,
 * and TEST seed publish flow. Does not apply migrations or touch a real database.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import {
  PRACTICE_SEEDS,
  buildTestPracticeMediaRow,
  seedTestPracticesPublished
} from "../../scripts/seed-test-users.mjs";

const require = createRequire(import.meta.url);
const { hasPermission } = require("../../api/_lib/roles.js");
const storage = require("../../api/_lib/practice-media-storage.js");

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const migrationsDir = path.join(root, "supabase/migrations");

const PART06 = [
  "20261215140000_part06_practices_public_fields.sql",
  "20261215140100_part06_practice_media.sql",
  "20261215140200_part06_practice_publish_gate.sql",
  "20261215140300_part06_practice_storage_buckets.sql",
  "20261215140400_part06_practices_rls_published_only.sql",
  "20261215140500_part06_practice_analytics_events.sql"
];

const APPROVER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function readMigration(name) {
  return fs.readFileSync(path.join(migrationsDir, name), "utf8");
}

/** Minimal fake service-role client for seedTestPracticesPublished. */
function makeSeedDb() {
  const state = { practices: [], media: [] };
  let idSeq = 1;
  function uuid() {
    return "00000000-0000-4000-8000-" + String(idSeq++).padStart(12, "0");
  }

  function tableApi(name) {
    const rows = name === "practices" ? state.practices : name === "practice_media" ? state.media : [];
    let filters = [];
    let payload = null;
    let action = "select";
    let conflict = "slug";
    const api = {
      select() {
        return api;
      },
      upsert(row, opts) {
        action = "upsert";
        payload = row;
        conflict = (opts && opts.onConflict) || (name === "practice_media" ? "practice_id" : "slug");
        return api;
      },
      update(row) {
        action = "update";
        payload = row;
        return api;
      },
      eq(col, val) {
        filters.push({ col, val });
        return api;
      },
      single: async () => {
        const res = await api._run();
        return { data: (res.data && res.data[0]) || null, error: res.error };
      },
      then(resolve, reject) {
        return api._run().then(resolve, reject);
      },
      async _run() {
        if (action === "upsert") {
          const key = payload[conflict];
          const idx = rows.findIndex((r) => r[conflict] === key);
          const row = Object.assign({ id: idx >= 0 ? rows[idx].id : uuid() }, idx >= 0 ? rows[idx] : {}, payload);
          if (idx >= 0) rows[idx] = row;
          else rows.push(row);
          return { data: [row], error: null };
        }
        if (action === "update") {
          const updated = [];
          for (let i = 0; i < rows.length; i += 1) {
            if (filters.every((f) => rows[i][f.col] === f.val)) {
              rows[i] = Object.assign({}, rows[i], payload);
              if (payload.publication_status === "published") rows[i].is_published = true;
              if (payload.publication_status && payload.publication_status !== "published") {
                rows[i].is_published = false;
              }
              updated.push(rows[i]);
            }
          }
          return { data: updated, error: null };
        }
        return { data: rows.filter((r) => filters.every((f) => r[f.col] === f.val)), error: null };
      }
    };
    return api;
  }

  return {
    state,
    from(table) {
      return tableApi(table);
    }
  };
}

test("practice:edit, practice:review, practice:publish are staff/admin only", () => {
  for (const perm of ["practice:edit", "practice:review", "practice:publish"]) {
    assert.equal(hasPermission([{ role: "staff" }], perm), true, perm + " staff");
    assert.equal(hasPermission([{ role: "admin" }], perm), true, perm + " admin");
    for (const role of ["free_member", "daily_member", "expert"]) {
      assert.equal(hasPermission([{ role }], perm), false, perm + " " + role);
    }
    assert.equal(hasPermission([], perm), false, perm + " visitor");
  }
});

test("storage adapter: stream bucket 50 MB; masters kept separate", () => {
  assert.equal(storage.STREAM_BUCKET, "practice-audio-stream");
  assert.equal(storage.MASTER_BUCKET, "practice-audio-masters");
  assert.equal(storage.isMediaReadyToPublish({
    streaming_file_key: "practices/x/v1/a.mp3",
    rights_confirmed: true,
    approved_by: APPROVER
  }), true);
  assert.equal(storage.isMediaReadyToPublish({
    streaming_file_key: "practices/x/v1/a.mp3",
    rights_confirmed: true,
    approved_by: null
  }), false);
});

test("all six Part 6 Step 2 migration files live under supabase/migrations/", () => {
  for (const name of PART06) {
    assert.ok(fs.existsSync(path.join(migrationsDir, name)), name);
    assert.equal(fs.existsSync(path.join(root, "supabase/proposed", name)), false);
  }
});

test("file 1: sync trigger errors when is_published is set alone", () => {
  const sql = readMigration("20261215140000_part06_practices_public_fields.sql");
  assert.match(sql, /practices_is_published_conflict/);
  assert.match(sql, /Do not set is_published=true alone/);
  assert.match(sql, /not is_published=false alone/);
  assert.match(sql, /NEW\.is_published := \(NEW\.publication_status = 'published'\)/);
});

test("file 3: publish helpers are SECURITY DEFINER; execute revoked from members", () => {
  const sql = readMigration("20261215140200_part06_practice_publish_gate.sql");
  assert.match(sql, /practice_media_ready_for_publish[\s\S]*SECURITY DEFINER/);
  assert.match(sql, /practices_require_media_for_publish[\s\S]*SECURITY DEFINER/);
  assert.match(sql, /practice_media_protect_published[\s\S]*SECURITY DEFINER/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.practice_media_ready_for_publish\(uuid\) FROM anon/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.practice_media_ready_for_publish\(uuid\) FROM authenticated/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.practices_require_media_for_publish\(\) FROM anon/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.practice_media_protect_published\(\) FROM authenticated/);
});

test("file 4: stream limit 50 MB; masters kept for later archive/host", () => {
  const sql = readMigration("20261215140300_part06_practice_storage_buckets.sql");
  assert.match(sql, /52428800/);
  assert.equal(/104857600/.test(sql), false);
  assert.match(sql, /practice-audio-masters/);
  assert.match(sql, /studio archive|paid plan|another host/i);
});

test("file 5: no anon GRANT or anon policy on practices", () => {
  const sql = readMigration("20261215140400_part06_practices_rls_published_only.sql");
  assert.match(sql, /REVOKE ALL ON TABLE public\.practices FROM anon/);
  assert.equal(/GRANT SELECT ON TABLE public\.practices TO anon/i.test(sql), false);
  assert.equal(/TO anon/.test(sql), false);
  assert.match(sql, /publication_status = 'published'/);
});

test("file 6: practice_progress is not an allowed event name", () => {
  const sql = readMigration("20261215140500_part06_practice_analytics_events.sql");
  assert.equal(/practice_progress/.test(sql), false);
  assert.match(sql, /practice_open/);
  assert.match(sql, /practice_complete/);
});

test("buildTestPracticeMediaRow is ready for the publish gate", () => {
  const row = buildTestPracticeMediaRow("p1", APPROVER);
  assert.equal(row.rights_confirmed, true);
  assert.equal(row.approved_by, APPROVER);
  assert.equal(row.reviewer, APPROVER);
  assert.ok(row.streaming_file_key);
  assert.equal(storage.isMediaReadyToPublish(row), true);
});

test("test-* seed produces published practices with practice_media", async () => {
  const db = makeSeedDb();
  const practices = await seedTestPracticesPublished(db, APPROVER);

  assert.equal(practices.length, PRACTICE_SEEDS.length);
  assert.ok(PRACTICE_SEEDS.every((p) => p.slug.startsWith("test-")));

  for (const practice of practices) {
    assert.equal(practice.publication_status, "published", practice.slug);
    assert.equal(practice.is_published, true, practice.slug);
    const media = db.state.media.find((m) => m.practice_id === practice.id);
    assert.ok(media, "media for " + practice.slug);
    assert.equal(media.rights_confirmed, true);
    assert.equal(media.approved_by, APPROVER);
    assert.ok(String(media.streaming_file_key).length > 0);
  }

  // Catalogue upsert must not touch publish fields; publish is a separate update.
  const seedSrc = fs.readFileSync(path.join(root, "scripts/seed-test-users.mjs"), "utf8");
  assert.ok(seedSrc.includes('publication_status: "published"'));
  assert.ok(
    seedSrc.includes("do not touch is_published / publication_status") ||
      seedSrc.includes("Do not touch is_published / publication_status")
  );
});
