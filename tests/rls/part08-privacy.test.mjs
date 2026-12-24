/**
 * Part 8 privacy and security, proved in PGlite against the real migrations:
 * restricted notes / intake / check-in shares readable only through audited
 * functions, expert A never sees expert B's records, members never see notes,
 * closed accounts get no notifications, row security forced on every new table,
 * and the verify file passes on a freshly migrated database.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, test, before } from "node:test";
import { asMember, createMigratedDb } from "./pglite-harness.mjs";
import {
  EXPERT_AYUR,
  EXPERT_YOGA,
  asService,
  bookFree,
  expectSqlError,
  holdPaid,
  key,
  seedPart08,
  setStatus,
  slot,
  u
} from "./part08-fixtures.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const M = Array.from({ length: 12 }, (_, i) => u(i + 101));
const NEW_TABLES = [
  "experts",
  "expert_credentials",
  "expert_services",
  "expert_availability_rules",
  "expert_calendar_blocks",
  "appointment_settings",
  "record_retention_settings",
  "appointment_consents",
  "appointment_intake",
  "appointment_checkin_shares",
  "appointment_shared_resources",
  "appointment_followups",
  "appointment_feedback",
  "appointment_free_grants",
  "appointment_reminders_sent",
  "appointment_refunds"
];

/** @type {import('@electric-sql/pglite').PGlite} */
let db;
let world;
let ayurAppt; // M[0] with the Ayurveda educator
let yogaAppt; // M[1] with the yoga expert

before(async () => {
  db = await createMigratedDb();
  world = await seedPart08(db, M);
  ayurAppt = (await bookFree(db, M[0], world.services.ayurFree, slot(2, 10), key("pv-1"))).appointment_id;
  yogaAppt = (await bookFree(db, M[1], world.services.yogaFree, slot(2, 10), key("pv-2"))).appointment_id;
  assert.ok(ayurAppt && yogaAppt);

  await asService(db, async (c) => {
    // Inserts never ask for the row back: RETURNING * would need SELECT on body.
    await c.query(
      `INSERT INTO public.restricted_expert_records (member_user_id, expert_user_id, appointment_id, record_kind, body)
       VALUES ($1::uuid, $2::uuid, $3::uuid, 'session_note', '{"text":"zz synthetic note (TEST)"}'::jsonb)`,
      [M[0], EXPERT_AYUR, ayurAppt]
    );
    await c.query(
      `INSERT INTO public.appointment_intake (appointment_id, member_user_id, preferred_language, purpose_text, experience_level, safety_flags)
       VALUES ($1::uuid, $2::uuid, 'en', 'zz synthetic purpose (TEST)', 'beginner', ARRAY['prefer_to_discuss'])`,
      [ayurAppt, M[0]]
    );
  });
});

async function auditCount(resourceType) {
  await db.exec("RESET ROLE");
  const r = await db.query(
    `SELECT count(*)::int AS n FROM public.audit_logs WHERE action = 'expert_restricted_read' AND resource_type = $1`,
    [resourceType]
  );
  return r.rows[0].n;
}

describe("Part 8: row security on every new table", () => {
  test("enabled and forced on all 16 new tables and the 2 extended ones", async () => {
    await db.exec("RESET ROLE");
    const r = await db.query(
      `SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class
       WHERE relnamespace = 'public'::regnamespace AND relname = ANY($1::text[])`,
      [NEW_TABLES.concat(["expert_appointments", "restricted_expert_records"])]
    );
    assert.equal(r.rows.length, 18);
    for (const row of r.rows) {
      assert.equal(row.relrowsecurity, true, row.relname);
      assert.equal(row.relforcerowsecurity, true, row.relname);
    }
  });

  test("anon has no access to any new table; a member reads only their own rows", async () => {
    for (const t of NEW_TABLES) {
      await db.exec("BEGIN");
      try {
        await db.exec("SET LOCAL ROLE anon");
        await expectSqlError(() => db.query(`SELECT 1 FROM public.${t} LIMIT 1`), "42501");
      } finally {
        await db.exec("ROLLBACK");
      }
    }
    const mine = await asMember(db, M[0], (c) =>
      c.query(`SELECT count(*)::int AS n FROM public.expert_appointments`).then((r) => r.rows[0].n)
    );
    assert.equal(mine, 1, "member sees only their own appointment");
  });

  test("signed-in users cannot write expert_appointments or restricted_expert_records (service_role only)", async () => {
    for (const who of [M[0], EXPERT_AYUR]) {
      await expectSqlError(
        () =>
          asMember(db, who, (c) =>
            c.query(
              `INSERT INTO public.expert_appointments (member_user_id, expert_user_id, status, scheduled_start, scheduled_end, timezone)
               VALUES ($1::uuid, $2::uuid, 'requested', now() + interval '3 days', now() + interval '3 days 30 minutes', 'UTC')`,
              [M[0], EXPERT_AYUR]
            )
          ),
        "42501"
      );
      await expectSqlError(
        () => asMember(db, who, (c) => c.query(`UPDATE public.expert_appointments SET member_summary = 'x' WHERE id = $1::uuid`, [ayurAppt])),
        "42501"
      );
      await expectSqlError(
        () =>
          asMember(db, who, (c) =>
            c.query(
              `INSERT INTO public.restricted_expert_records (member_user_id, expert_user_id, appointment_id, record_kind, body)
               VALUES ($1::uuid, $2::uuid, $3::uuid, 'session_note', '{}'::jsonb)`,
              [M[0], EXPERT_AYUR, ayurAppt]
            )
          ),
        "42501"
      );
      await expectSqlError(
        () =>
          asMember(db, who, (c) =>
            c.query(`UPDATE public.restricted_expert_records SET record_kind = 'note' WHERE appointment_id = $1::uuid`, [ayurAppt])
          ),
        "42501"
      );
    }
  });

  test("service_role cannot DELETE appointment_consents", async () => {
    await expectSqlError(
      () => asService(db, (c) => c.query(`DELETE FROM public.appointment_consents WHERE appointment_id = $1::uuid`, [ayurAppt])),
      "42501"
    );
  });
});

describe("Part 8: restricted notes", () => {
  test("service_role cannot SELECT the note body directly; metadata columns only", async () => {
    await expectSqlError(
      () => asService(db, (c) => c.query(`SELECT body FROM public.restricted_expert_records`)),
      "42501"
    );
    await expectSqlError(
      () => asService(db, (c) => c.query(`SELECT * FROM public.restricted_expert_records`)),
      "42501"
    );
    const meta = await asService(db, (c) =>
      c.query(`SELECT id, record_kind FROM public.restricted_expert_records WHERE appointment_id = $1::uuid`, [ayurAppt])
    );
    assert.equal(meta.rows.length, 1);
  });

  test("the assigned expert reads the note through the audited function; one audit row per record, no content", async () => {
    const before = await auditCount("restricted_expert_records");
    const rows = await asService(db, async (c) =>
      (await c.query(`SELECT * FROM public.expert_read_notes($1::uuid, $2::uuid)`, [EXPERT_AYUR, ayurAppt])).rows
    );
    assert.equal(rows.length, 1);
    assert.equal(rows[0].body.text, "zz synthetic note (TEST)");
    assert.equal(await auditCount("restricted_expert_records"), before + 1);

    await db.exec("RESET ROLE");
    const audit = await db.query(
      `SELECT actor_user_id, subject_user_id, resource_id, details FROM public.audit_logs
       WHERE action = 'expert_restricted_read' AND resource_type = 'restricted_expert_records'
       ORDER BY created_at DESC LIMIT 1`
    );
    assert.equal(audit.rows[0].actor_user_id, EXPERT_AYUR);
    assert.equal(audit.rows[0].subject_user_id, M[0]);
    assert.equal(audit.rows[0].resource_id, rows[0].record_id);
    assert.deepEqual(Object.keys(audit.rows[0].details), ["appointment_id"]);
    assert.doesNotMatch(JSON.stringify(audit.rows[0].details), /synthetic note/);
  });

  test("expert B gets nothing for expert A's appointment, and no audit row is written", async () => {
    const before = await auditCount("restricted_expert_records");
    const rows = await asService(db, async (c) =>
      (await c.query(`SELECT * FROM public.expert_read_notes($1::uuid, $2::uuid)`, [EXPERT_YOGA, ayurAppt])).rows
    );
    assert.equal(rows.length, 0);
    assert.equal(await auditCount("restricted_expert_records"), before);
    await expectSqlError(
      () =>
        asService(db, (c) =>
          c.query(`SELECT public.appointment_audit_read($1::uuid, $2::uuid, 'restricted_expert_records', NULL)`, [
            EXPERT_YOGA,
            ayurAppt
          ])
        ),
      "42501",
      "appointment_audit_not_assigned"
    );
  });

  test("the member cannot read notes about them (policy removed; body not granted)", async () => {
    const n = await asMember(db, M[0], (c) =>
      c.query(`SELECT count(*)::int AS n FROM public.restricted_expert_records`).then((r) => r.rows[0].n)
    );
    assert.equal(n, 0);
    await expectSqlError(
      () => asMember(db, M[0], (c) => c.query(`SELECT body FROM public.restricted_expert_records`)),
      "42501"
    );
    await db.exec("RESET ROLE");
    const pol = await db.query(
      `SELECT policyname FROM pg_policies WHERE tablename = 'restricted_expert_records' AND policyname = 'restricted_expert_records_select_party'`
    );
    assert.equal(pol.rows.length, 0);
  });

  test("the assigned expert (signed in) sees note metadata only for their own records", async () => {
    const own = await asMember(db, EXPERT_AYUR, (c) =>
      c.query(`SELECT count(*)::int AS n FROM public.restricted_expert_records`).then((r) => r.rows[0].n)
    );
    assert.equal(own, 1);
    const other = await asMember(db, EXPERT_YOGA, (c) =>
      c.query(`SELECT count(*)::int AS n FROM public.restricted_expert_records`).then((r) => r.rows[0].n)
    );
    assert.equal(other, 0);
  });

  test("a note must belong to the parties of its appointment", async () => {
    await expectSqlError(
      () =>
        asService(db, (c) =>
          c.query(
            `INSERT INTO public.restricted_expert_records (member_user_id, expert_user_id, appointment_id, record_kind, body)
             VALUES ($1::uuid, $2::uuid, $3::uuid, 'session_note', '{}'::jsonb)`,
            [M[0], EXPERT_YOGA, ayurAppt]
          )
        ),
      "42501",
      "restricted_record_not_assigned_expert"
    );
  });

  test("medical records are refused while the medical switch is off", async () => {
    await expectSqlError(
      () =>
        asService(db, (c) =>
          c.query(
            `INSERT INTO public.restricted_expert_records (member_user_id, expert_user_id, appointment_id, record_kind, body)
             VALUES ($1::uuid, $2::uuid, $3::uuid, 'medical_record', '{}'::jsonb)`,
            [M[0], EXPERT_AYUR, ayurAppt]
          )
        ),
      "P0001",
      "restricted_record_medical_disabled"
    );
  });

  test("the member sees only the summary the expert chose to share (a separate column)", async () => {
    await db.exec("RESET ROLE");
    await db.query(`UPDATE public.expert_appointments SET member_summary = 'zz summary (TEST)' WHERE id = $1::uuid`, [ayurAppt]);
    await expectSqlError(
      () =>
        db.query(`UPDATE public.expert_appointments SET member_summary = NULL, member_summary_shared_at = now() WHERE id = $1::uuid`, [
          ayurAppt
        ]),
      "23514"
    );
    const cols = await db.query(
      `SELECT column_name FROM information_schema.columns WHERE table_name = 'expert_appointments' AND column_name LIKE 'member_summary%' ORDER BY 1`
    );
    assert.deepEqual(cols.rows.map((r) => r.column_name), ["member_summary", "member_summary_shared_at"]);
  });
});

describe("Part 8: intake and check-in shares", () => {
  test("intake content is not selectable by service_role; expert read is audited; member reads own copy", async () => {
    await expectSqlError(
      () => asService(db, (c) => c.query(`SELECT purpose_text FROM public.appointment_intake`)),
      "42501"
    );
    const before = await auditCount("appointment_intake");
    const expertView = await asService(db, async (c) =>
      (await c.query(`SELECT * FROM public.expert_read_intake($1::uuid, $2::uuid)`, [EXPERT_AYUR, ayurAppt])).rows
    );
    assert.equal(expertView.length, 1);
    assert.equal(expertView[0].purpose_text, "zz synthetic purpose (TEST)");
    assert.equal(await auditCount("appointment_intake"), before + 1);

    const otherExpert = await asService(db, async (c) =>
      (await c.query(`SELECT * FROM public.expert_read_intake($1::uuid, $2::uuid)`, [EXPERT_YOGA, ayurAppt])).rows
    );
    assert.equal(otherExpert.length, 0);
    assert.equal(await auditCount("appointment_intake"), before + 1);

    const memberView = await asService(db, async (c) =>
      (await c.query(`SELECT * FROM public.member_read_intake($1::uuid, $2::uuid)`, [M[0], ayurAppt])).rows
    );
    assert.equal(memberView.length, 1);
    assert.equal(Object.prototype.hasOwnProperty.call(memberView[0], "medical_intake"), false);
    const otherMember = await asService(db, async (c) =>
      (await c.query(`SELECT * FROM public.member_read_intake($1::uuid, $2::uuid)`, [M[1], ayurAppt])).rows
    );
    assert.equal(otherMember.length, 0);
  });

  test("medical intake answers are refused while the medical switch is off", async () => {
    await expectSqlError(
      () =>
        asService(db, (c) =>
          c.query(
            `INSERT INTO public.appointment_intake (appointment_id, member_user_id, preferred_language, medical_intake)
             VALUES ($1::uuid, $2::uuid, 'en', '{"q":"zz"}'::jsonb)`,
            [yogaAppt, M[1]]
          )
        ),
      "P0001",
      "appointment_intake_medical_disabled"
    );
  });

  test("check-in share needs consent, holds no scores, is audited, and stops after withdrawal", async () => {
    const shareSql = `INSERT INTO public.appointment_checkin_shares (appointment_id, member_user_id, areas, first_area, completed_on)
                      VALUES ($1::uuid, $2::uuid, $3::jsonb, 'rest', current_date)`;
    const areas = JSON.stringify([{ area: "rest", band_label: "Needs care" }]);

    await expectSqlError(
      () => asService(db, (c) => c.query(shareSql, [yogaAppt, M[1], areas])),
      "42501",
      "appointment_checkin_share_needs_consent"
    );

    await asService(db, (c) =>
      c.query(
        `INSERT INTO public.appointment_consents (appointment_id, member_user_id, consent_kind, copy_version)
         VALUES ($1::uuid, $2::uuid, 'checkin_share', 'draft-v1')`,
        [yogaAppt, M[1]]
      )
    );

    await expectSqlError(
      () => asService(db, (c) => c.query(shareSql, [yogaAppt, M[1], JSON.stringify([{ area: "rest", score: 12 }])])),
      "23514"
    );
    await expectSqlError(
      () => asService(db, (c) => c.query(shareSql, [yogaAppt, M[1], JSON.stringify([{ area: "rest", note: "free text" }])])),
      "23514",
      "appointment_checkin_share_area_shape"
    );

    await asService(db, (c) => c.query(shareSql, [yogaAppt, M[1], areas]));
    await expectSqlError(
      () => asService(db, (c) => c.query(`SELECT areas FROM public.appointment_checkin_shares`)),
      "42501"
    );

    const before = await auditCount("appointment_checkin_shares");
    const seen = await asService(db, async (c) =>
      (await c.query(`SELECT * FROM public.expert_read_checkin_share($1::uuid, $2::uuid)`, [EXPERT_YOGA, yogaAppt])).rows
    );
    assert.equal(seen.length, 1);
    assert.deepEqual(seen[0].areas, [{ area: "rest", band_label: "Needs care" }]);
    assert.equal(await auditCount("appointment_checkin_shares"), before + 1);

    const wrong = await asService(db, async (c) =>
      (await c.query(`SELECT * FROM public.expert_read_checkin_share($1::uuid, $2::uuid)`, [EXPERT_AYUR, yogaAppt])).rows
    );
    assert.equal(wrong.length, 0);

    await asService(db, (c) =>
      c.query(
        `UPDATE public.appointment_consents SET withdrawn_at = now()
         WHERE appointment_id = $1::uuid AND consent_kind = 'checkin_share'`,
        [yogaAppt]
      )
    );
    const after = await asService(db, async (c) =>
      (await c.query(`SELECT * FROM public.expert_read_checkin_share($1::uuid, $2::uuid)`, [EXPERT_YOGA, yogaAppt])).rows
    );
    assert.equal(after.length, 0, "nothing visible once consent is withdrawn");

    await expectSqlError(
      () =>
        asService(db, (c) =>
          c.query(`UPDATE public.appointment_checkin_shares SET first_area = 'thinking' WHERE appointment_id = $1::uuid`, [yogaAppt])
        ),
      "23514",
      "appointment_checkin_share_is_a_fixed_copy"
    );
  });

  test("records for an appointment must name its real member", async () => {
    await expectSqlError(
      () =>
        asService(db, (c) =>
          c.query(
            `INSERT INTO public.appointment_consents (appointment_id, member_user_id, consent_kind, copy_version)
             VALUES ($1::uuid, $2::uuid, 'booking_terms', 'draft-v1')`,
            [ayurAppt, M[1]]
          )
        ),
      "42501"
    );
  });

  test("restricted content functions cannot be called by signed-in users or anon", async () => {
    await expectSqlError(
      () => asMember(db, EXPERT_AYUR, (c) => c.query(`SELECT * FROM public.expert_read_notes($1::uuid, $2::uuid)`, [EXPERT_AYUR, ayurAppt])),
      "42501"
    );
    await expectSqlError(
      () =>
        asMember(db, M[0], (c) =>
          c.query(`SELECT * FROM public.appointment_book_free($1::uuid, $2::uuid, now(), 'UTC', 'xxxxxxxxxxxxxxxxxx', NULL, false)`, [
            M[0],
            world.services.yogaFree
          ])
        ),
      "42501"
    );
  });
});

describe("Part 8: closed accounts", () => {
  test("closing an account cancels future bookings and new notifications are skipped silently", async () => {
    const member = M[5];
    const free = await bookFree(db, member, world.services.yogaFree, slot(3, 10), key("ca-1"));
    const hold = await holdPaid(db, member, world.services.yogaPaid, slot(3, 12), key("ca-2"));
    assert.equal(free.outcome, "confirmed");
    assert.equal(hold.outcome, "held");

    await db.exec("RESET ROLE");
    await db.query(`UPDATE public.users SET status = 'closed', closed_at = now() WHERE id = $1::uuid`, [member]);
    const n = await asService(db, async (c) => (await c.query(`SELECT public.appointment_close_account($1::uuid) AS n`, [member])).rows[0].n);
    assert.equal(n, 2);

    await db.exec("RESET ROLE");
    const rows = await db.query(
      `SELECT status, cancel_reason_code, cancelled_by_kind FROM public.expert_appointments WHERE member_user_id = $1::uuid`,
      [member]
    );
    for (const r of rows.rows) {
      assert.equal(r.status, "cancelled");
      assert.equal(r.cancel_reason_code, "account_closed");
      assert.equal(r.cancelled_by_kind, "system");
    }

    // Skipped silently (no error), so no flow can fail because of it; nothing is stored.
    const inserted = await db.query(
      `INSERT INTO public.notifications (user_id, channel, title, body) VALUES ($1::uuid, 'in_app', 'Hello', 'x') RETURNING id`,
      [member]
    );
    assert.equal(inserted.rows.length, 0);
    const viaService = await asService(db, (c) =>
      c.query(
        `INSERT INTO public.notifications (user_id, channel, title, body) VALUES ($1::uuid, 'in_app', 'Hello', 'x') RETURNING id`,
        [member]
      )
    );
    assert.equal(viaService.rows.length, 0);
    await db.exec("RESET ROLE");
    const stored = await db.query(`SELECT count(*)::int AS n FROM public.notifications WHERE user_id = $1::uuid`, [member]);
    assert.equal(stored.rows[0].n, 0);

    // An active account still receives notifications.
    const active = await db.query(
      `INSERT INTO public.notifications (user_id, channel, title, body) VALUES ($1::uuid, 'in_app', 'Hello', 'x') RETURNING id`,
      [M[7]]
    );
    assert.equal(active.rows.length, 1);

    const again = await bookFree(db, member, world.services.yogaFree, slot(3, 14), key("ca-3"));
    assert.equal(again.outcome, "member_unavailable");
  });

  test("a paid future booking on a closed account opens a refund record", async () => {
    const member = M[6];
    const hold = await holdPaid(db, member, world.services.yogaPaid, slot(4, 10), key("ca-4"));
    await db.exec("RESET ROLE");
    const order = await db.query(
      `INSERT INTO public.orders_payments (user_id, status, currency, amount_minor, processor, appointment_id, legal_entity_id)
       VALUES ($1::uuid, 'paid', 'INR', 50000, 'razorpay', $2::uuid, $3::uuid) RETURNING id`,
      [member, hold.appointment_id, world.legalEntityId]
    );
    const conf = await asService(db, async (c) =>
      (await c.query(`SELECT * FROM public.appointment_confirm_payment($1::uuid, $2::uuid)`, [hold.appointment_id, order.rows[0].id])).rows[0]
    );
    assert.equal(conf.outcome, "confirmed");

    await db.exec("RESET ROLE");
    await db.query(`UPDATE public.users SET status = 'closed', closed_at = now() WHERE id = $1::uuid`, [member]);
    await asService(db, (c) => c.query(`SELECT public.appointment_close_account($1::uuid)`, [member]));
    await db.exec("RESET ROLE");
    const refund = await db.query(`SELECT reason_code, status FROM public.appointment_refunds WHERE order_id = $1::uuid`, [order.rows[0].id]);
    assert.equal(refund.rows.length, 1);
    assert.equal(refund.rows[0].reason_code, "account_closed");
    assert.equal(refund.rows[0].status, "needs_action");
    const notes = await db.query(`SELECT count(*)::int AS n FROM public.notifications WHERE user_id = $1::uuid`, [member]);
    assert.equal(notes.rows[0].n, 0, "no notification to a closed account");
  });
});

describe("Part 8: shared resources and follow-ups", () => {
  test("only published items can be shared; follow-ups are hidden from the member unless marked visible", async () => {
    await expectSqlError(
      () =>
        asService(db, (c) =>
          c.query(
            `INSERT INTO public.appointment_shared_resources (appointment_id, member_user_id, expert_user_id, resource_kind, learning_item_id)
             VALUES ($1::uuid, $2::uuid, $3::uuid, 'learning_item', gen_random_uuid())`,
            [ayurAppt, M[0], EXPERT_AYUR]
          )
        ),
      "23514",
      "appointment_shared_resource_not_published"
    );

    await asService(db, (c) =>
      c.query(
        `INSERT INTO public.appointment_followups (appointment_id, member_user_id, expert_user_id, action_code)
         VALUES ($1::uuid, $2::uuid, $3::uuid, 'check_in_again')`,
        [ayurAppt, M[0], EXPERT_AYUR]
      )
    );
    const hidden = await asMember(db, M[0], (c) =>
      c.query(`SELECT count(*)::int AS n FROM public.appointment_followups`).then((r) => r.rows[0].n)
    );
    assert.equal(hidden, 0);
    await asService(db, (c) => c.query(`UPDATE public.appointment_followups SET visible_to_member = true WHERE appointment_id = $1::uuid`, [ayurAppt]));
    const shown = await asMember(db, M[0], (c) =>
      c.query(`SELECT count(*)::int AS n FROM public.appointment_followups`).then((r) => r.rows[0].n)
    );
    assert.equal(shown, 1);
    const otherExpert = await asMember(db, EXPERT_YOGA, (c) =>
      c.query(`SELECT count(*)::int AS n FROM public.appointment_followups`).then((r) => r.rows[0].n)
    );
    assert.equal(otherExpert, 0);
  });

  test("reminders can be claimed only once per appointment and kind", async () => {
    await asService(db, (c) =>
      c.query(`INSERT INTO public.appointment_reminders_sent (appointment_id, reminder_kind) VALUES ($1::uuid, 'day_before')`, [ayurAppt])
    );
    await expectSqlError(
      () =>
        asService(db, (c) =>
          c.query(`INSERT INTO public.appointment_reminders_sent (appointment_id, reminder_kind) VALUES ($1::uuid, 'day_before')`, [ayurAppt])
        ),
      "23505"
    );
    await setStatus(db, ayurAppt, "completed");
  });
});

describe("Part 8: verify file", () => {
  test("supabase/verify/part08_step1_verify_combined.sql passes on a migrated database", async () => {
    const fresh = await createMigratedDb();
    const sql = fs.readFileSync(path.join(root, "supabase/verify/part08_step1_verify_combined.sql"), "utf8");
    const res = await fresh.query(sql);
    assert.ok(res.rows.length > 150, "verify returns many checks (" + res.rows.length + ")");
    const failed = res.rows.filter((r) => r.passed !== true);
    assert.deepEqual(failed, [], "every verify row passes");
    await fresh.close();
  });
});
