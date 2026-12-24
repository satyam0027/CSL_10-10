/**
 * Part 8 booking correctness, proved in PGlite against the real migrations:
 * overlap rule, expired holds, concurrency backstops, free quota + no-show rebooking,
 * paid holds and late payment, medical switch, retention lock, feedback shape.
 *
 * PGlite is one connection, so "simultaneous" requests are queued by PGlite rather
 * than run in parallel. The tests therefore also insert the rows a real race could
 * produce directly and show the database refuses them (exclusion constraint and
 * unique indexes), so correctness does not depend on the advisory locks.
 */
import assert from "node:assert/strict";
import { describe, test, before } from "node:test";
import { createMigratedDb } from "./pglite-harness.mjs";
import {
  ADMIN,
  EXPERT_AYUR,
  EXPERT_YOGA,
  TZ,
  asService,
  bookFree,
  bookFreeAuto,
  expectSqlError,
  holdPaid,
  key,
  seedPart08,
  setStatus,
  slot,
  u
} from "./part08-fixtures.mjs";
import { SENSITIVE_PATTERN } from "../../api/_lib/notification-service.js";

const M = Array.from({ length: 48 }, (_, i) => u(i + 1));

/** @type {import('@electric-sql/pglite').PGlite} */
let db;
let world;

before(async () => {
  db = await createMigratedDb();
  world = await seedPart08(db, M);
});

async function rowById(id) {
  await db.exec("RESET ROLE");
  const res = await db.query(`SELECT * FROM public.expert_appointments WHERE id = $1::uuid`, [id]);
  return res.rows[0];
}

async function createOrder(member, appointmentId, status) {
  await db.exec("RESET ROLE");
  const res = await db.query(
    `INSERT INTO public.orders_payments (user_id, status, currency, amount_minor, processor, appointment_id, legal_entity_id)
     VALUES ($1::uuid, $2, 'INR', 50000, 'razorpay', $3::uuid, $4::uuid) RETURNING id`,
    [member, status, appointmentId, world.legalEntityId]
  );
  return res.rows[0].id;
}

async function markPaid(orderId) {
  await db.exec("RESET ROLE");
  await db.query(`UPDATE public.orders_payments SET status = 'paid' WHERE id = $1::uuid`, [orderId]);
}

async function confirmPayment(appointmentId, orderId) {
  return asService(db, async (c) => {
    const res = await c.query(`SELECT * FROM public.appointment_confirm_payment($1::uuid, $2::uuid)`, [
      appointmentId,
      orderId
    ]);
    return res.rows[0];
  });
}

async function expireHoldNow(appointmentId) {
  await db.exec("RESET ROLE");
  await db.query(
    `UPDATE public.expert_appointments SET hold_expires_at = now() - interval '1 minute' WHERE id = $1::uuid`,
    [appointmentId]
  );
}

describe("Part 8: overlap rule (database exclusion constraint)", () => {
  test("a booking that overlaps another, including the buffer, is refused", async () => {
    const first = await bookFree(db, M[0], world.services.yogaFree, slot(1, 10), key("ov-1"));
    assert.equal(first.outcome, "confirmed");
    assert.match(first.display_code, /^CSL-AP-\d{6,}$/);

    const row = await rowById(first.appointment_id);
    assert.equal(row.member_timezone, TZ);
    assert.equal(row.expert_timezone, TZ);
    assert.equal(row.buffer_minutes, 10);

    // 10:30 is on the paid grid (30 + 0) and after the 10:00-10:30 session, but inside
    // the free session's 10-minute buffer.
    const inBuffer = await holdPaid(db, M[1], world.services.yogaPaid, slot(1, 10, 30), key("ov-2"));
    assert.equal(inBuffer.outcome, "slot_taken");

    // 10:40 (next free grid slot) starts exactly when the buffer ends: allowed ([start, end) ranges).
    const after = await bookFree(db, M[1], world.services.yogaFree, slot(1, 10, 40), key("ov-3"));
    assert.equal(after.outcome, "confirmed");

    // A paid hold at 11:30 starts after the 10:40 session and its buffer (11:20): held.
    const paid = await holdPaid(db, M[2], world.services.yogaPaid, slot(1, 11, 30), key("ov-3b"));
    assert.equal(paid.outcome, "held");
    assert.ok(paid.hold_expires_at);
  });

  test("a direct insert that overlaps is refused by the database (23P01), not only by the function", async () => {
    await db.exec("RESET ROLE");
    await expectSqlError(
      () =>
        db.query(
          `INSERT INTO public.expert_appointments
             (member_user_id, expert_user_id, service_id, status, scheduled_start, scheduled_end, member_timezone, timezone, confirmed_at)
           VALUES ($1::uuid, $2::uuid, $3::uuid, 'confirmed', $4::timestamptz, $5::timestamptz, $6, $6, now())`,
          [M[2], EXPERT_YOGA, world.services.yogaPaid, slot(1, 10, 15), slot(1, 10, 45), TZ]
        ),
      "23P01"
    );
  });

  test("cancelled and expired rows do not block the slot", async () => {
    const b = await bookFree(db, M[3], world.services.yogaFree, slot(1, 12), key("ov-4"));
    assert.equal(b.outcome, "confirmed");
    await setStatus(db, b.appointment_id, "cancelled");
    const again = await holdPaid(db, M[4], world.services.yogaPaid, slot(1, 12), key("ov-5"));
    assert.equal(again.outcome, "held");
  });

  test("a calendar block (leave) refuses bookings over it", async () => {
    await db.exec("RESET ROLE");
    await db.query(
      `INSERT INTO public.expert_calendar_blocks (expert_id, block_kind, blocked, status)
       VALUES ($1::uuid, 'leave', tstzrange($2::timestamptz, $3::timestamptz, '[)'), 'approved')`,
      [world.experts.yoga, slot(1, 14), slot(1, 15)]
    );
    const r = await bookFree(db, M[5], world.services.yogaFree, slot(1, 14), key("ov-6"));
    assert.equal(r.outcome, "expert_unavailable");
  });
});

describe("Part 8: an expired hold is released", () => {
  test("slot finder and booking treat a passed hold as free, and the hold is marked expired", async () => {
    const hold = await holdPaid(db, M[6], world.services.yogaPaid, slot(2, 10), key("ex-1"));
    assert.equal(hold.outcome, "held");

    const blocked = await holdPaid(db, M[7], world.services.yogaPaid, slot(2, 10), key("ex-2"));
    assert.equal(blocked.outcome, "slot_taken");

    await expireHoldNow(hold.appointment_id);

    const busy = await asService(db, async (c) =>
      (
        await c.query(`SELECT * FROM public.appointment_expert_busy($1::uuid, $2::timestamptz, $3::timestamptz)`, [
          EXPERT_YOGA,
          slot(2, 9),
          slot(2, 11)
        ])
      ).rows
    );
    assert.equal(busy.filter((b) => b.busy_source === "booking").length, 0, "expired hold is not busy");

    const active = await asService(db, async (c) =>
      (await c.query(`SELECT public.appointment_is_active('held', now() - interval '1 second') AS a`)).rows[0].a
    );
    assert.equal(active, false);

    const taken = await holdPaid(db, M[7], world.services.yogaPaid, slot(2, 10), key("ex-3"));
    assert.equal(taken.outcome, "held");
    assert.equal((await rowById(hold.appointment_id)).status, "expired");
  });

  test("appointment_expire_holds(NULL, NULL) marks every passed hold (the 10-minute job)", async () => {
    const hold = await holdPaid(db, M[8], world.services.yogaPaid, slot(2, 12), key("ex-4"));
    assert.equal(hold.outcome, "held");
    await expireHoldNow(hold.appointment_id);
    const n = await asService(db, async (c) => (await c.query(`SELECT public.appointment_expire_holds(NULL, NULL) AS n`)).rows[0].n);
    assert.ok(n >= 1);
    assert.equal((await rowById(hold.appointment_id)).status, "expired");
  });
});

describe("Part 8: concurrency", () => {
  test("two members, one slot, at the same time: exactly one booking", async () => {
    await db.exec("RESET ROLE");
    const [a, b] = await Promise.all([
      bookFreeAuto(db, M[9], world.services.yogaFree, slot(3, 10), key("cc-1")),
      bookFreeAuto(db, M[10], world.services.yogaFree, slot(3, 10), key("cc-2"))
    ]);
    const outcomes = [a.outcome, b.outcome].sort();
    assert.deepEqual(outcomes, ["confirmed", "slot_taken"]);
    const count = await db.query(
      `SELECT count(*)::int AS n FROM public.expert_appointments
       WHERE expert_user_id = $1::uuid AND scheduled_start = $2::timestamptz AND status IN ('held','confirmed')`,
      [EXPERT_YOGA, slot(3, 10)]
    );
    assert.equal(count.rows[0].n, 1);
  });

  test("one member, two requests at once: one free booking; the same key twice returns the same booking", async () => {
    await db.exec("RESET ROLE");
    const [a, b] = await Promise.all([
      bookFreeAuto(db, M[11], world.services.yogaFree, slot(3, 11, 20), key("cc-3")),
      bookFreeAuto(db, M[11], world.services.yogaFree, slot(3, 12), key("cc-4"))
    ]);
    assert.deepEqual([a.outcome, b.outcome].sort(), ["active_free_booking_exists", "confirmed"]);

    const [c1, c2] = await Promise.all([
      bookFreeAuto(db, M[12], world.services.yogaFree, slot(3, 13, 20), key("cc-5")),
      bookFreeAuto(db, M[12], world.services.yogaFree, slot(3, 13, 20), key("cc-5"))
    ]);
    const outcomes = [c1.outcome, c2.outcome].sort();
    assert.deepEqual(outcomes, ["confirmed", "duplicate_request"]);
    assert.equal(c1.appointment_id, c2.appointment_id, "double click returns the same appointment");
  });

  test("the last free place of the day goes to one member only", async () => {
    await db.exec("RESET ROLE");
    await db.query(`UPDATE public.appointment_settings SET free_daily_limit_per_expert = 2 WHERE id = 1`);
    try {
      const first = await bookFree(db, M[13], world.services.yogaFree, slot(4, 10), key("dl-1"));
      assert.equal(first.outcome, "confirmed");
      await db.exec("RESET ROLE");
      const [a, b] = await Promise.all([
        bookFreeAuto(db, M[14], world.services.yogaFree, slot(4, 11, 20), key("dl-2")),
        bookFreeAuto(db, M[15], world.services.yogaFree, slot(4, 12), key("dl-3"))
      ]);
      assert.deepEqual([a.outcome, b.outcome].sort(), ["confirmed", "daily_free_limit_reached"]);
    } finally {
      await db.exec("RESET ROLE");
      await db.query(`UPDATE public.appointment_settings SET free_daily_limit_per_expert = 4 WHERE id = 1`);
    }
  });

  test("backstop: a second row with a used free-quota number is refused (unique index)", async () => {
    // M[9] or M[10] won the slot above and holds free_quota_seq = 1 for yoga.
    await db.exec("RESET ROLE");
    const winner = await db.query(
      `SELECT member_user_id FROM public.expert_appointments
       WHERE expert_user_id = $1::uuid AND scheduled_start = $2::timestamptz AND status = 'confirmed'`,
      [EXPERT_YOGA, slot(3, 10)]
    );
    const member = winner.rows[0].member_user_id;
    await expectSqlError(
      () =>
        db.query(
          `INSERT INTO public.expert_appointments
             (member_user_id, expert_user_id, service_id, status, scheduled_start, scheduled_end, member_timezone,
              free_quota_seq, free_day_no, local_day, completed_at)
           VALUES ($1::uuid, $2::uuid, $3::uuid, 'completed', $4::timestamptz, $5::timestamptz, $6, 1, 40, current_date, now())`,
          [member, EXPERT_YOGA, world.services.yogaFree, slot(5, 7), slot(5, 7, 30), TZ]
        ),
      "23505",
      "expert_appointments_free_quota_seq_uidx"
    );
  });

  test("backstop: a second row with a used daily free number is refused (unique index)", async () => {
    await db.exec("RESET ROLE");
    // M[13] holds free_day_no = 1 on day 4 for the yoga expert.
    await expectSqlError(
      () =>
        db.query(
          `INSERT INTO public.expert_appointments
             (member_user_id, expert_user_id, service_id, status, scheduled_start, scheduled_end, member_timezone,
              free_quota_seq, free_day_no, completed_at)
           VALUES ($1::uuid, $2::uuid, $3::uuid, 'completed', $4::timestamptz, $5::timestamptz, $6, 1, 1, now())`,
          [M[16], EXPERT_YOGA, world.services.yogaFree, slot(4, 7), slot(4, 7, 30), TZ]
        ),
      "23505",
      "expert_appointments_free_day_no_uidx"
    );
  });

  test("backstop: one active free booking and one hold per member (unique indexes)", async () => {
    await db.exec("RESET ROLE");
    const idx = await db.query(
      `SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'expert_appointments'
       AND indexname IN ('expert_appointments_one_active_free_uidx','expert_appointments_one_hold_uidx','expert_appointments_member_request_key_uidx')`
    );
    assert.equal(idx.rows.length, 3);
    const hold = await holdPaid(db, M[17], world.services.yogaPaid, slot(5, 10), key("oh-1"));
    assert.equal(hold.outcome, "held");
    const second = await holdPaid(db, M[17], world.services.yogaPaid, slot(5, 12), key("oh-2"));
    assert.equal(second.outcome, "active_hold_exists");
  });
});

describe("Part 8: free quota (lifetime per category) and no-show rebooking", () => {
  let firstAyur;

  test("one free session per category; a second one is refused after it is used", async () => {
    const a = await bookFree(db, M[18], world.services.ayurFree, slot(5, 10), key("fq-1"));
    assert.equal(a.outcome, "confirmed");
    firstAyur = a.appointment_id;
    const busy = await bookFree(db, M[18], world.services.ayurFree, slot(5, 12), key("fq-2"));
    assert.equal(busy.outcome, "active_free_booking_exists");

    await setStatus(db, a.appointment_id, "completed");
    const used = await bookFree(db, M[18], world.services.ayurFree, slot(5, 12), key("fq-3"));
    assert.equal(used.outcome, "free_quota_used");

    // Yoga is a separate category.
    const yoga = await bookFree(db, M[18], world.services.yogaFree, slot(5, 13, 20), key("fq-4"));
    assert.equal(yoga.outcome, "confirmed");
    await setStatus(db, yoga.appointment_id, "completed");
  });

  test("after a first no-show the member may rebook once; not after a second no-show", async () => {
    const a = await bookFree(db, M[19], world.services.ayurFree, slot(5, 13, 20), key("ns-1"));
    assert.equal(a.outcome, "confirmed");
    await setStatus(db, a.appointment_id, "no_show");

    const re = await bookFree(db, M[19], world.services.ayurFree, slot(5, 14), key("ns-2"));
    assert.equal(re.outcome, "confirmed");
    assert.equal((await rowById(re.appointment_id)).free_quota_seq, 2);
    await setStatus(db, re.appointment_id, "no_show");

    const third = await bookFree(db, M[19], world.services.ayurFree, slot(6, 10), key("ns-3"));
    assert.equal(third.outcome, "free_quota_used");
  });

  test("an admin grant adds one free session; a revoked grant does not count", async () => {
    await asService(db, (c) =>
      c.query(
        `INSERT INTO public.appointment_free_grants (member_user_id, category, granted_by, reason_code)
         VALUES ($1::uuid, 'ayurveda', $2::uuid, 'expert_recommended_follow_up')`,
        [M[18], ADMIN]
      )
    );
    const granted = await bookFree(db, M[18], world.services.ayurFree, slot(6, 10), key("gr-1"));
    assert.equal(granted.outcome, "confirmed");

    await asService(db, (c) =>
      c.query(
        `INSERT INTO public.appointment_free_grants (member_user_id, category, granted_by, reason_code, revoked_at, revoked_by)
         VALUES ($1::uuid, 'ayurveda', $2::uuid, 'support_goodwill', now(), $2::uuid)`,
        [M[19], ADMIN]
      )
    );
    const revoked = await bookFree(db, M[19], world.services.ayurFree, slot(6, 11, 20), key("gr-2"));
    assert.equal(revoked.outcome, "free_quota_used");
    assert.ok(firstAyur);
  });

  test("a grant to oneself is refused", async () => {
    await expectSqlError(
      () =>
        asService(db, (c) =>
          c.query(
            `INSERT INTO public.appointment_free_grants (member_user_id, category, granted_by, reason_code)
             VALUES ($1::uuid, 'yoga', $1::uuid, 'other')`,
            [ADMIN]
          )
        ),
      "23514"
    );
  });

  test("booking-window, availability and time zone rules are enforced", async () => {
    const tooSoon = await bookFree(db, M[20], world.services.yogaFree, new Date(Date.now() + 30 * 60000).toISOString(), key("bw-1"));
    assert.equal(tooSoon.outcome, "outside_booking_window");
    const tooFar = await bookFree(db, M[20], world.services.yogaFree, slot(20, 10), key("bw-2"));
    assert.equal(tooFar.outcome, "outside_booking_window");
    // Hours are 07:30-22:00 IST; 20:00 UTC = 01:30 IST is outside.
    const night = await bookFree(db, M[20], world.services.yogaFree, slot(2, 20), key("bw-3"));
    assert.equal(night.outcome, "outside_availability");
    const badZone = await bookFree(db, M[20], world.services.yogaFree, slot(2, 10), key("bw-4"), { timezone: "Mars/Phobos" });
    assert.equal(badZone.outcome, "invalid_timezone");
    const badKey = await bookFree(db, M[20], world.services.yogaFree, slot(2, 10), "short");
    assert.equal(badKey.outcome, "invalid_request");
    const wrongKind = await bookFree(db, M[20], world.services.yogaPaid, slot(2, 13), key("bw-5"));
    assert.equal(wrongKind.outcome, "service_not_free");
  });
});

describe("Part 8: paid hold, payment confirmation and late payment", () => {
  test("hold, then confirm only after the order is paid; repeated confirmation is safe", async () => {
    const hold = await holdPaid(db, M[21], world.services.yogaPaid, slot(6, 10), key("pp-1"));
    assert.equal(hold.outcome, "held");
    const orderId = await createOrder(M[21], hold.appointment_id, "created");

    const unpaid = await confirmPayment(hold.appointment_id, orderId);
    assert.equal(unpaid.outcome, "order_not_paid");

    await markPaid(orderId);
    const ok = await confirmPayment(hold.appointment_id, orderId);
    assert.equal(ok.outcome, "confirmed");
    const again = await confirmPayment(hold.appointment_id, orderId);
    assert.equal(again.outcome, "already_confirmed");
    const row = await rowById(hold.appointment_id);
    assert.equal(row.status, "confirmed");
    assert.equal(row.order_id, orderId);

    // One open or paid order per appointment.
    await expectSqlError(() => createOrder(M[21], hold.appointment_id, "created"), "23505", "orders_payments_open_or_paid_appointment_uidx");
  });

  test("late payment while the slot is still free: confirmed late", async () => {
    const hold = await holdPaid(db, M[22], world.services.yogaPaid, slot(6, 12), key("lp-1"));
    const orderId = await createOrder(M[22], hold.appointment_id, "created");
    await expireHoldNow(hold.appointment_id);
    await markPaid(orderId);
    const r = await confirmPayment(hold.appointment_id, orderId);
    assert.equal(r.outcome, "confirmed_late");
    assert.equal((await rowById(hold.appointment_id)).status, "confirmed");
  });

  test("late payment after the slot was taken: late_payment + refund needing action + safe notification", async () => {
    const hold = await holdPaid(db, M[23], world.services.yogaPaid, slot(6, 14), key("lp-2"));
    const orderId = await createOrder(M[23], hold.appointment_id, "created");
    await expireHoldNow(hold.appointment_id);

    const other = await holdPaid(db, M[24], world.services.yogaPaid, slot(6, 14), key("lp-3"));
    assert.equal(other.outcome, "held", "the passed hold freed the slot");

    await markPaid(orderId);
    const r = await confirmPayment(hold.appointment_id, orderId);
    assert.equal(r.outcome, "late_payment");
    assert.ok(r.refund_id);

    const row = await rowById(hold.appointment_id);
    assert.equal(row.status, "late_payment");
    assert.equal(row.order_id, orderId);
    assert.equal((await rowById(other.appointment_id)).status, "held", "the other member keeps the slot");

    await db.exec("RESET ROLE");
    const refunds = await db.query(`SELECT * FROM public.appointment_refunds WHERE order_id = $1::uuid`, [orderId]);
    assert.equal(refunds.rows.length, 1);
    assert.equal(refunds.rows[0].status, "needs_action");
    assert.equal(refunds.rows[0].reason_code, "late_payment_slot_taken");
    assert.equal(refunds.rows[0].amount_minor, 50000);

    const notes = await db.query(`SELECT title, body, metadata FROM public.notifications WHERE user_id = $1::uuid`, [M[23]]);
    assert.equal(notes.rows.length, 1);
    const text = notes.rows[0].title + " " + notes.rows[0].body;
    assert.equal(SENSITIVE_PATTERN.test(text), false, "no sensitive words");
    assert.doesNotMatch(text, /score|check-?in|answer|intake|note|health|symptom|diagnos|₹|\d{3,}/i);
    assert.equal(notes.rows[0].metadata.draft_copy, true);

    // A repeated payment message changes nothing: same refund, no second notification.
    const again = await confirmPayment(hold.appointment_id, orderId);
    assert.equal(again.outcome, "late_payment");
    assert.equal(again.refund_id, r.refund_id);
    await db.exec("RESET ROLE");
    const notes2 = await db.query(`SELECT count(*)::int AS n FROM public.notifications WHERE user_id = $1::uuid`, [M[23]]);
    assert.equal(notes2.rows[0].n, 1);
    const confirmedForSlot = await db.query(
      `SELECT count(*)::int AS n FROM public.expert_appointments
       WHERE expert_user_id = $1::uuid AND scheduled_start = $2::timestamptz AND status = 'confirmed'`,
      [EXPERT_YOGA, slot(6, 14)]
    );
    assert.equal(confirmedForSlot.rows[0].n, 0, "never two confirmed bookings for one slot");
  });

  test("payment for a cancelled appointment opens a refund instead of booking", async () => {
    const hold = await holdPaid(db, M[25], world.services.yogaPaid, slot(4, 14), key("pc-1"));
    const orderId = await createOrder(M[25], hold.appointment_id, "created");
    await setStatus(db, hold.appointment_id, "cancelled");
    await markPaid(orderId);
    const r = await confirmPayment(hold.appointment_id, orderId);
    assert.equal(r.outcome, "refund_needed");
    await db.exec("RESET ROLE");
    const refund = await db.query(`SELECT reason_code FROM public.appointment_refunds WHERE id = $1::uuid`, [r.refund_id]);
    assert.equal(refund.rows[0].reason_code, "payment_after_cancel");
  });

  test("an order that belongs to another appointment or member is refused", async () => {
    const hold = await holdPaid(db, M[26], world.services.yogaPaid, slot(4, 15), key("om-1"));
    const foreign = await createOrder(M[27], null, "paid");
    const r = await confirmPayment(hold.appointment_id, foreign);
    assert.equal(r.outcome, "order_mismatch");
  });

  test("free bookings can never be held or late_payment (CHECK)", async () => {
    await db.exec("RESET ROLE");
    await expectSqlError(
      () =>
        db.query(
          `INSERT INTO public.expert_appointments
             (member_user_id, expert_user_id, service_id, status, scheduled_start, scheduled_end, member_timezone, hold_expires_at)
           VALUES ($1::uuid, $2::uuid, $3::uuid, 'held', $4::timestamptz, $5::timestamptz, $6, now() + interval '5 minutes')`,
          [M[28], EXPERT_YOGA, world.services.yogaFree, slot(2, 15), slot(2, 15, 30), TZ]
        ),
      "23514"
    );
  });

  test("status moves outside the allowed list are refused", async () => {
    const b = await bookFree(db, M[29], world.services.yogaFree, slot(2, 14), key("sm-1"));
    await setStatus(db, b.appointment_id, "cancelled");
    await expectSqlError(() => setStatus(db, b.appointment_id, "confirmed"), "23514", "appointment_status_move_refused");
  });
});

describe("Part 8: medical switch", () => {
  test("medical booking is refused while medical_enabled is false, even for India + declaration", async () => {
    const r = await bookFree(db, M[30], world.services.docMedical, slot(3, 14), key("md-1"), {
      country: "IN",
      declared: true
    });
    assert.equal(r.outcome, "medical_unavailable");
  });

  test("a direct insert of a confirmed medical appointment is refused by the trigger", async () => {
    await db.exec("RESET ROLE");
    await expectSqlError(
      () =>
        db.query(
          `INSERT INTO public.expert_appointments
             (member_user_id, expert_user_id, service_id, status, scheduled_start, scheduled_end, member_timezone,
              member_country_code, medical_declaration_at, free_quota_seq, free_day_no, confirmed_at)
           VALUES ($1::uuid, (SELECT user_id FROM public.experts WHERE id = $2::uuid), $3::uuid, 'confirmed',
                   $4::timestamptz, $5::timestamptz, $6, 'IN', now(), 1, 1, now())`,
          [M[30], world.experts.doc, world.services.docMedical, slot(3, 15), slot(3, 15, 30), TZ]
        ),
      "P0001",
      "appointment_medical_unavailable"
    );
  });

  test("the switch cannot be turned on without a recorded legal sign-off", async () => {
    await db.exec("RESET ROLE");
    await expectSqlError(
      () => db.query(`UPDATE public.appointment_settings SET medical_enabled = true WHERE id = 1`),
      "23514"
    );
  });

  test("with sign-off, medical still needs India and the declaration", async () => {
    await db.exec("RESET ROLE");
    await db.query(
      `UPDATE public.appointment_settings
          SET medical_enabled = true, medical_legal_signoff_at = now(), medical_legal_signoff_by = $1::uuid
        WHERE id = 1`,
      [ADMIN]
    );
    try {
      const abroad = await bookFree(db, M[31], world.services.docMedical, slot(3, 14), key("md-2"), {
        country: "GB",
        declared: true
      });
      assert.equal(abroad.outcome, "medical_unavailable");
      const undeclared = await bookFree(db, M[31], world.services.docMedical, slot(3, 14), key("md-3"), {
        country: "IN",
        declared: false
      });
      assert.equal(undeclared.outcome, "medical_unavailable");
      const ok = await bookFree(db, M[31], world.services.docMedical, slot(3, 14), key("md-4"), {
        country: "IN",
        declared: true
      });
      assert.equal(ok.outcome, "confirmed");
    } finally {
      await db.exec("RESET ROLE");
      await db.query(
        `UPDATE public.appointment_settings
            SET medical_enabled = false, medical_legal_signoff_at = NULL, medical_legal_signoff_by = NULL
          WHERE id = 1`
      );
    }
  });

  test("a medical service needs a registered practitioner", async () => {
    await db.exec("RESET ROLE");
    await expectSqlError(
      () =>
        db.query(
          `INSERT INTO public.expert_services (service_code, expert_id, category, service_kind, title, duration_minutes, is_free)
           VALUES ('zz-not-a-doctor', $1::uuid, 'ayurveda', 'medical', 'zz Medical (TEST)', 30, true)`,
          [world.experts.ayur]
        ),
      "23514",
      "expert_services_medical_needs_registered_practitioner"
    );
  });

  test("the practitioner flag drops when the registration stops being verified", async () => {
    await db.exec("RESET ROLE");
    await db.query(
      `UPDATE public.expert_credentials SET verification_status = 'expired' WHERE expert_id = $1::uuid`,
      [world.experts.doc]
    );
    const r = await db.query(`SELECT is_registered_practitioner FROM public.experts WHERE id = $1::uuid`, [world.experts.doc]);
    assert.equal(r.rows[0].is_registered_practitioner, false);
  });
});

describe("Part 8: settings, retention lock, feedback shape, test naming", () => {
  test("retention auto-delete cannot be turned on, and settings rows cannot be deleted", async () => {
    await expectSqlError(
      () => asService(db, (c) => c.query(`UPDATE public.record_retention_settings SET auto_delete_enabled = true`)),
      "23514"
    );
    await expectSqlError(
      () => asService(db, (c) => c.query(`DELETE FROM public.record_retention_settings WHERE record_type = 'feedback'`)),
      "42501"
    );
    await db.exec("RESET ROLE");
    await expectSqlError(() => db.query(`DELETE FROM public.appointment_settings WHERE id = 1`), "42501");
    const rows = await db.query(`SELECT count(*)::int AS n, bool_or(auto_delete_enabled) AS any_on FROM public.record_retention_settings`);
    assert.equal(rows.rows[0].n, 14);
    assert.equal(rows.rows[0].any_on, false);
  });

  test("medical_enabled defaults to false and there is exactly one settings row", async () => {
    await db.exec("RESET ROLE");
    const r = await db.query(`SELECT count(*)::int AS n, bool_or(medical_enabled) AS on FROM public.appointment_settings`);
    assert.equal(r.rows[0].n, 1);
    assert.equal(r.rows[0].on, false);
    await expectSqlError(() => db.query(`INSERT INTO public.appointment_settings (id) VALUES (2)`), "23514");
  });

  test("appointment_feedback has no free-text column and only accepts completed appointments", async () => {
    await db.exec("RESET ROLE");
    const cols = await db.query(
      `SELECT column_name, data_type FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'appointment_feedback' ORDER BY column_name`
    );
    assert.deepEqual(
      cols.rows.map((r) => r.column_name),
      ["appointment_id", "created_at", "id", "member_user_id", "rating", "reason_codes"]
    );
    assert.equal(cols.rows.filter((r) => ["text", "character varying", "json", "jsonb"].includes(r.data_type)).length, 0);

    const open = await bookFree(db, M[32], world.services.yogaFree, slot(5, 15, 20), key("fb-1"));
    await expectSqlError(
      () =>
        asService(db, (c) =>
          c.query(`INSERT INTO public.appointment_feedback (appointment_id, member_user_id, rating) VALUES ($1::uuid, $2::uuid, 5)`, [
            open.appointment_id,
            M[32]
          ])
        ),
      "23514",
      "appointment_feedback_needs_completed"
    );
    await setStatus(db, open.appointment_id, "completed");
    await asService(db, (c) =>
      c.query(
        `INSERT INTO public.appointment_feedback (appointment_id, member_user_id, rating, reason_codes)
         VALUES ($1::uuid, $2::uuid, 5, ARRAY['helpful_guidance','on_time'])`,
        [open.appointment_id, M[32]]
      )
    );
    await expectSqlError(
      () =>
        asService(db, (c) =>
          c.query(
            `INSERT INTO public.appointment_feedback (appointment_id, member_user_id, rating, reason_codes)
             VALUES ($1::uuid, $2::uuid, 4, ARRAY['free text is not a code'])`,
            [open.appointment_id, M[32]]
          )
        ),
      "23514"
    );
  });

  test("real-looking names cannot be marked as test rows, and zz names cannot be real rows", async () => {
    await db.exec("RESET ROLE");
    await expectSqlError(
      () =>
        db.query(
          `INSERT INTO public.experts (user_id, slug, display_name, is_test) VALUES ($1::uuid, 'zz-fake', 'zz Fake Person', false)`,
          [M[33]]
        ),
      "23514"
    );
    await expectSqlError(
      () =>
        db.query(
          `INSERT INTO public.experts (user_id, slug, display_name, is_test) VALUES ($1::uuid, 'real-name', 'Real Name', true)`,
          [M[33]]
        ),
      "23514"
    );
  });

  test("an active expert must be verified", async () => {
    await db.exec("RESET ROLE");
    await expectSqlError(
      () =>
        db.query(
          `INSERT INTO public.experts (user_id, slug, display_name, is_test, status)
           VALUES ($1::uuid, 'zz-unverified', 'zz Unverified (TEST)', true, 'active')`,
          [M[34]]
        ),
      "23514"
    );
  });

  test("working hours need a real IANA time zone", async () => {
    await db.exec("RESET ROLE");
    await expectSqlError(
      () =>
        db.query(
          `INSERT INTO public.expert_availability_rules (expert_id, weekday, start_local, end_local, timezone)
           VALUES ($1::uuid, 1, '09:00', '10:00', 'IST')`,
          [world.experts.yoga]
        ),
      "22023"
    );
  });

  test("meeting links: Google Meet and Zoom only; member summary has no HTML", async () => {
    const b = await bookFree(db, M[35], world.services.yogaFree, slot(6, 15, 20), key("ml-1"));
    await db.exec("RESET ROLE");
    await expectSqlError(
      () => db.query(`UPDATE public.expert_appointments SET meeting_url = 'https://example.com/x' WHERE id = $1::uuid`, [b.appointment_id]),
      "23514"
    );
    await expectSqlError(
      () => db.query(`UPDATE public.expert_appointments SET meeting_url = 'http://meet.google.com/abc' WHERE id = $1::uuid`, [b.appointment_id]),
      "23514"
    );
    await db.query(`UPDATE public.expert_appointments SET meeting_url = 'https://meet.google.com/abc-defg-hij' WHERE id = $1::uuid`, [b.appointment_id]);
    await db.query(`UPDATE public.expert_appointments SET meeting_url = 'https://us02web.zoom.us/j/123456' WHERE id = $1::uuid`, [b.appointment_id]);
    await expectSqlError(
      () =>
        db.query(`UPDATE public.expert_appointments SET member_summary = '<script>x</script>' WHERE id = $1::uuid`, [b.appointment_id]),
      "23514"
    );
  });

  test("Part 3 rows keep working: a 'scheduled' row without Part 8 fields is still valid", async () => {
    await db.exec("RESET ROLE");
    const r = await db.query(
      `INSERT INTO public.expert_appointments (member_user_id, expert_user_id, status, scheduled_start, scheduled_end, timezone)
       VALUES ($1::uuid, $2::uuid, 'scheduled', now() + interval '2 days', now() + interval '2 days 30 minutes', 'Asia/Kolkata')
       RETURNING display_code`,
      [M[36], EXPERT_YOGA]
    );
    assert.match(r.rows[0].display_code, /^CSL-AP-\d{6,}$/);
  });
});

describe("Part 8: slot grid (start must line up with duration + buffer from the rule start)", () => {
  // Ayurveda educator, day 4: hours 07:30-22:00 IST, free service 30 + 10 = 40-minute grid.
  // 10:00 UTC = 15:30 IST = 07:30 + 12 x 40 minutes.
  async function fits(startIso, duration, buffer, kind = "free") {
    return asService(db, async (c) => {
      const end = new Date(Date.parse(startIso) + duration * 60000).toISOString();
      const res = await c.query(
        `SELECT public.appointment_slot_fits_availability($1::uuid, $2::timestamptz, $3::timestamptz, $4, $5, $6) AS ok`,
        [world.experts.ayur, startIso, end, kind, duration, buffer]
      );
      return res.rows[0].ok;
    });
  }

  test("10:07 is refused", async () => {
    const r = await bookFree(db, M[37], world.services.ayurFree, slot(4, 10, 7), key("gd-1"));
    assert.equal(r.outcome, "outside_availability");
    assert.equal(await fits(slot(4, 10, 7), 30, 10), false);
  });

  test("a start with seconds is refused (10:00:30)", async () => {
    const r = await bookFree(db, M[37], world.services.ayurFree, slot(4, 10, 0, 30), key("gd-2"));
    assert.equal(r.outcome, "outside_availability");
    assert.equal(await fits(slot(4, 10, 0, 30), 30, 10), false);
  });

  test("10:00 and the next grid slot (10:40) are accepted", async () => {
    const first = await bookFree(db, M[37], world.services.ayurFree, slot(4, 10), key("gd-3"));
    assert.equal(first.outcome, "confirmed");
    const next = await bookFree(db, M[38], world.services.ayurFree, slot(4, 10, 40), key("gd-4"));
    assert.equal(next.outcome, "confirmed");
  });

  test("the grid follows the service's duration + buffer", async () => {
    assert.equal(await fits(slot(4, 10, 20), 30, 10), false, "10:20 is between 40-minute slots");
    assert.equal(await fits(slot(4, 11, 20), 30, 10), true, "11:20 = 10:00 + 2 x 40");
    assert.equal(await fits(slot(4, 10, 30), 30, 0), true, "30 + 0 grid: every 30 minutes");
    assert.equal(await fits(slot(4, 10, 30), 30, 10), false);
    assert.equal(await fits(slot(4, 11), 45, 15), true, "45 + 15 grid: every hour from 07:30 IST");
    assert.equal(await fits(slot(4, 10, 40), 45, 15), false);
    assert.equal(await fits(slot(4, 10), 0, 10), false, "no zero-length service");
    assert.equal(await fits(slot(4, 10), 30, -5), false, "no negative buffer");
  });
});

describe("Part 8: lock order (member lock, then expert lock, then rows)", () => {
  /** Advisory locks this session holds right now, as the hashed keys. */
  async function heldAdvisoryKeys(c, labels) {
    const res = await c.query(
      `SELECT x.label,
              EXISTS (
                SELECT 1 FROM pg_locks l
                WHERE l.locktype = 'advisory' AND l.pid = pg_backend_pid() AND l.granted
                  AND l.classid = ((hashtext(x.label)::bigint >> 32) & 4294967295)::oid
                  AND l.objid = (hashtext(x.label)::bigint & 4294967295)::oid
              ) AS held
         FROM unnest($1::text[]) AS x(label)`,
      [labels]
    );
    return Object.fromEntries(res.rows.map((r) => [r.label, r.held]));
  }

  test("payment confirmation holds the member lock and the expert lock before it changes the row", async () => {
    const hold = await holdPaid(db, M[40], world.services.yogaPaid, slot(5, 14), key("lo-1"));
    assert.equal(hold.outcome, "held");
    const orderId = await createOrder(M[40], hold.appointment_id, "created");
    await markPaid(orderId);

    await db.exec("BEGIN");
    try {
      await db.exec("SET LOCAL ROLE service_role");
      const memberLabel = "csl-appt-member:" + M[40];
      const expertLabel = "csl-appt-expert:" + EXPERT_YOGA;
      const before = await heldAdvisoryKeys(db, [memberLabel, expertLabel]);
      assert.deepEqual(before, { [memberLabel]: false, [expertLabel]: false });
      const r = (
        await db.query(`SELECT * FROM public.appointment_confirm_payment($1::uuid, $2::uuid)`, [hold.appointment_id, orderId])
      ).rows[0];
      assert.equal(r.outcome, "confirmed");
      const after = await heldAdvisoryKeys(db, [memberLabel, expertLabel]);
      assert.deepEqual(after, { [memberLabel]: true, [expertLabel]: true });
    } finally {
      await db.exec("ROLLBACK");
    }
  });

  test("booking also locks the expert of the member's other held row (its passed hold may be released)", async () => {
    const hold = await holdPaid(db, M[41], world.services.yogaPaid, slot(5, 11), key("lo-2"));
    assert.equal(hold.outcome, "held");

    await db.exec("BEGIN");
    try {
      await db.exec("SET LOCAL ROLE service_role");
      const r = (
        await db.query(`SELECT * FROM public.appointment_book_free($1::uuid, $2::uuid, $3::timestamptz, $4, $5, NULL, false)`, [
          M[41],
          world.services.ayurFree,
          slot(5, 11, 20),
          TZ,
          key("lo-3")
        ])
      ).rows[0];
      assert.equal(r.outcome, "confirmed");
      const labels = ["csl-appt-member:" + M[41], "csl-appt-expert:" + EXPERT_AYUR, "csl-appt-expert:" + EXPERT_YOGA];
      const held = await heldAdvisoryKeys(db, labels);
      assert.deepEqual(Object.values(held), [true, true, true]);
    } finally {
      await db.exec("ROLLBACK");
    }
  });

  test("account closure takes the member lock and the expert locks", async () => {
    const hold = await holdPaid(db, M[42], world.services.yogaPaid, slot(6, 11), key("lo-4"));
    assert.equal(hold.outcome, "held");

    await db.exec("BEGIN");
    try {
      await db.exec("SET LOCAL ROLE service_role");
      const n = (await db.query(`SELECT public.appointment_close_account($1::uuid) AS n`, [M[42]])).rows[0].n;
      assert.equal(n, 1);
      const held = await heldAdvisoryKeys(db, ["csl-appt-member:" + M[42], "csl-appt-expert:" + EXPERT_YOGA]);
      assert.deepEqual(Object.values(held), [true, true]);
    } finally {
      await db.exec("ROLLBACK");
    }
  });

  test("the 10-minute job takes no advisory lock", async () => {
    await db.exec("BEGIN");
    try {
      await db.exec("SET LOCAL ROLE service_role");
      await db.query(`SELECT public.appointment_expire_holds(NULL, NULL)`);
      const res = await db.query(
        `SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND pid = pg_backend_pid()`
      );
      assert.equal(res.rows[0].n, 0);
    } finally {
      await db.exec("ROLLBACK");
    }
  });
});
