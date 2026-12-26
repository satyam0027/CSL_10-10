/**
 * Part 8 Step 3 — the new booking function and the slot grid, in PGlite.
 * The five Step 1 migrations are applied by the harness and are not edited.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createRequire } from "node:module";
import { createMigratedDb } from "./pglite-harness.mjs";
import { ADMIN, EXPERT_YOGA, bookFree, key, seedPart08, slot, u } from "./part08-fixtures.mjs";
import { createPgliteClient } from "../helpers/pglite-client.mjs";

const require = createRequire(import.meta.url);
const { findSlots } = require("../../api/_lib/slot-finder.js");
const { createMemberBookingStore } = require("../../api/_lib/member-booking-store-supabase.js");

const MEMBER_A = u(11);
const MEMBER_B = u(12);

async function world() {
  const db = await createMigratedDb();
  const seeded = await seedPart08(db, [MEMBER_A, MEMBER_B]);
  return { db, seeded, store: createMemberBookingStore(createPgliteClient(db)) };
}

async function rulesFor(db, expertId) {
  const res = await db.query(
    `SELECT weekday, start_local::text, end_local::text, timezone, slot_kind, valid_from, valid_until, is_active
       FROM public.expert_availability_rules WHERE expert_id = $1::uuid`,
    [expertId]
  );
  return res.rows;
}

describe("Part 8 Step 3 booking function", () => {
  test("the new migration is marked not applied and does not edit the five Step 1 files", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const { fileURLToPath } = await import("node:url");
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
    const sql = fs.readFileSync(path.join(root, "supabase/migrations/20261226100000_part08_book_free_with_records.sql"), "utf8");
    assert.match(sql.split("\n")[0], /NOT APPLIED YET/);
    assert.match(sql, /appointment_book_free_with_records/);
    const step1 = fs.readFileSync(path.join(root, "supabase/migrations/20261224100400_part08_booking_functions.sql"), "utf8");
    assert.equal(step1.includes("appointment_book_free_with_records"), false);
  });

  test("a free booking saves both consents and the form in the same call; missing consent saves nothing", async () => {
    const { db, seeded, store } = await world();
    const start = slot(2, 4, 40);
    const refused = await store.bookFreeWithRecords({
      memberUserId: MEMBER_A,
      serviceId: seeded.services.yogaFree,
      startsAt: start,
      memberTimezone: "Asia/Kolkata",
      requestKey: key("noconsent"),
      termsAccepted: false,
      emergencyAccepted: true,
      copyVersion: "draft-2026-12-26",
      preferredLanguage: "en",
      purposeText: "A short purpose",
      experienceLevel: "beginner",
      safetyFlags: []
    });
    assert.equal(refused.outcome, "consent_required");
    const none = await db.query(`SELECT count(*)::int AS n FROM public.expert_appointments WHERE member_user_id = $1::uuid`, [MEMBER_A]);
    assert.equal(none.rows[0].n, 0);

    const booked = await store.bookFreeWithRecords({
      memberUserId: MEMBER_A,
      serviceId: seeded.services.yogaFree,
      startsAt: start,
      memberTimezone: "Asia/Kolkata",
      requestKey: key("withrecords"),
      termsAccepted: true,
      emergencyAccepted: true,
      copyVersion: "draft-2026-12-26",
      preferredLanguage: "hi",
      purposeText: "Sleep and routine",
      experienceLevel: "beginner",
      safetyFlags: ["prefer_to_discuss"]
    });
    assert.equal(booked.outcome, "confirmed", JSON.stringify(booked));
    const consents = await db.query(
      `SELECT consent_kind FROM public.appointment_consents WHERE appointment_id = $1::uuid ORDER BY consent_kind`,
      [booked.appointment_id]
    );
    assert.deepEqual(consents.rows.map((r) => r.consent_kind), ["booking_terms", "emergency_notice"]);
    const form = await db.query(
      `SELECT preferred_language, purpose_text, experience_level FROM public.appointment_intake WHERE appointment_id = $1::uuid`,
      [booked.appointment_id]
    );
    assert.equal(form.rows[0].preferred_language, "hi");
    assert.equal(form.rows[0].purpose_text, "Sleep and routine");

    const again = await store.bookFreeWithRecords({
      memberUserId: MEMBER_A,
      serviceId: seeded.services.yogaFree,
      startsAt: start,
      memberTimezone: "Asia/Kolkata",
      requestKey: key("withrecords"),
      termsAccepted: true,
      emergencyAccepted: true,
      copyVersion: "draft-2026-12-26",
      preferredLanguage: "en",
      safetyFlags: []
    });
    assert.equal(again.outcome, "duplicate_request");
    assert.equal(again.appointment_id, booked.appointment_id);
    const count = await db.query(`SELECT count(*)::int AS n FROM public.expert_appointments WHERE member_user_id = $1::uuid`, [MEMBER_A]);
    assert.equal(count.rows[0].n, 1);
  });

  test("the slot list matches the database grid, and an off-grid start is refused", async () => {
    const { db, seeded } = await world();
    const svc = (
      await db.query(`SELECT duration_minutes, buffer_minutes FROM public.expert_services WHERE id = $1::uuid`, [
        seeded.services.yogaFree
      ])
    ).rows[0];
    const rules = await rulesFor(db, seeded.experts.yoga);
    const day = slot(3, 0, 0).slice(0, 10);
    const slots = findSlots({
      rules,
      durationMinutes: svc.duration_minutes,
      bufferMinutes: svc.buffer_minutes,
      slotKind: "free",
      fromDate: day,
      toDate: day,
      nowMs: Date.now(),
      cutoffMinutes: 0,
      windowDays: 14,
      expertTimezone: "Asia/Kolkata",
      busy: []
    });
    assert.ok(slots.length > 3, "the fixture day has slots");
    const found = new Set(slots.map((item) => item.starts_at));
    for (const item of slots) {
      const fit = await db.query(
        `SELECT public.appointment_slot_fits_availability($1::uuid, $2::timestamptz, $3::timestamptz, 'free', $4, $5) AS ok`,
        [seeded.experts.yoga, item.starts_at, item.ends_at, svc.duration_minutes, svc.buffer_minutes]
      );
      assert.equal(fit.rows[0].ok, true, item.starts_at);
    }
    const stepMin = svc.duration_minutes + svc.buffer_minutes;
    for (let minute = 7 * 60 + 30; minute + svc.duration_minutes <= 22 * 60; minute += stepMin) {
      const hh = String(Math.floor(minute / 60)).padStart(2, "0");
      const mm = String(minute % 60).padStart(2, "0");
      const local = await db.query(
        `SELECT (($1::date + $2::time) AT TIME ZONE 'Asia/Kolkata') AS starts, (($1::date + $2::time) AT TIME ZONE 'Asia/Kolkata') + ($3 || ' minutes')::interval AS ends`,
        [day, hh + ":" + mm, String(svc.duration_minutes)]
      );
      const starts = new Date(local.rows[0].starts).toISOString();
      const ends = new Date(local.rows[0].ends).toISOString();
      const fit = await db.query(
        `SELECT public.appointment_slot_fits_availability($1::uuid, $2::timestamptz, $3::timestamptz, 'free', $4, $5) AS ok`,
        [seeded.experts.yoga, starts, ends, svc.duration_minutes, svc.buffer_minutes]
      );
      if (fit.rows[0].ok && Date.parse(starts) >= Date.now()) {
        assert.equal(found.has(starts), true, "missing grid slot " + starts);
      }
    }
    const off = new Date(Date.parse(slots[0].starts_at) + 5 * 60000).toISOString();
    const offEnd = new Date(Date.parse(off) + svc.duration_minutes * 60000).toISOString();
    const bad = await db.query(
      `SELECT public.appointment_slot_fits_availability($1::uuid, $2::timestamptz, $3::timestamptz, 'free', $4, $5) AS ok`,
      [seeded.experts.yoga, off, offEnd, svc.duration_minutes, svc.buffer_minutes]
    );
    assert.equal(bad.rows[0].ok, false);
    const booked = await bookFree(db, MEMBER_A, seeded.services.yogaFree, off, key("offgrid"));
    assert.equal(booked.outcome, "outside_availability");
    const refusedWorld = await world();
    const refused = await refusedWorld.store.bookFreeWithRecords({
      memberUserId: MEMBER_A,
      serviceId: refusedWorld.seeded.services.yogaFree,
      startsAt: off,
      memberTimezone: "Asia/Kolkata",
      requestKey: key("offgrid-api"),
      termsAccepted: true,
      emergencyAccepted: true,
      copyVersion: "draft-2026-12-26",
      preferredLanguage: "en",
      safetyFlags: []
    });
    assert.equal(refused.outcome, "outside_availability");
  });

  test("two members booking the same slot: exactly one wins; an expired hold is free", async () => {
    const { db, seeded, store } = await world();
    const start = slot(4, 4, 40);
    const a = await bookFree(db, MEMBER_A, seeded.services.yogaFree, start, key("race-a"));
    const b = await bookFree(db, MEMBER_B, seeded.services.yogaFree, start, key("race-b"));
    assert.equal(a.outcome, "confirmed", JSON.stringify(a));
    assert.equal(b.outcome, "slot_taken", JSON.stringify(b));

    const holdStart = slot(5, 4, 0);
    await db.query(
      `INSERT INTO public.expert_appointments
         (member_user_id, expert_user_id, service_id, status, scheduled_start, scheduled_end, member_timezone, request_key, hold_expires_at)
       VALUES ($1::uuid, $2::uuid, $3::uuid, 'held', $4::timestamptz, $4::timestamptz + interval '30 minutes', 'Asia/Kolkata', $5, now() - interval '1 minute')`,
      [MEMBER_B, EXPERT_YOGA, seeded.services.yogaPaid, holdStart, key("expiredhold")]
    );
    const busy = await db.query(`SELECT * FROM public.appointment_expert_busy($1::uuid, $2::timestamptz, $3::timestamptz)`, [
      EXPERT_YOGA,
      holdStart,
      new Date(Date.parse(holdStart) + 3600000).toISOString()
    ]);
    assert.equal(busy.rows.length, 0, "a passed hold is not busy");

    const listed = await store.expertBusy(
      EXPERT_YOGA,
      holdStart,
      new Date(Date.parse(holdStart) + 3600000).toISOString()
    );
    assert.equal(listed.length, 0);
    assert.ok(ADMIN);
  });
});
