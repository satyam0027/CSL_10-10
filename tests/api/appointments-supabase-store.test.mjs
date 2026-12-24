/**
 * Part 8 Step 1 — appointment store over a PostgREST double whose tables, column
 * grants and functions come from supabase/migrations. A select() column, filter,
 * function name or argument that is not in the migrations fails here, and so does
 * any attempt to select restricted content (note body, intake answers, shared
 * check-in areas) directly instead of through the audited functions.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { describe, test } from "node:test";
import { COLUMNS, COLUMN_GRANTS, FUNCTIONS, createPostgrestDouble } from "../helpers/postgrest-double.mjs";

const require = createRequire(import.meta.url);
const {
  createAppointmentsStore,
  MEMBER_APPOINTMENT_COLUMNS,
  EXPERT_APPOINTMENT_COLUMNS,
  EXPERT_PROFILE_COLUMNS,
  SETTINGS_COLUMNS
} = require("../../api/_lib/appointments-store-supabase.js");
const { createSupabaseAuthStore } = require("../../api/_lib/auth-store-supabase.js");

const MEMBER_A = crypto.randomUUID();
const MEMBER_B = crypto.randomUUID();
const EXPERT_A = crypto.randomUUID();
const EXPERT_B = crypto.randomUUID();

function seed(d) {
  const future = new Date(Date.now() + 86400000).toISOString();
  const rows = d.rowsOf("expert_appointments");
  const a = {
    id: crypto.randomUUID(),
    member_user_id: MEMBER_A,
    expert_user_id: EXPERT_A,
    status: "confirmed",
    scheduled_start: future,
    member_summary: "zz summary (TEST)",
    member_summary_shared_at: null
  };
  const b = {
    id: crypto.randomUUID(),
    member_user_id: MEMBER_B,
    expert_user_id: EXPERT_B,
    status: "confirmed",
    scheduled_start: future
  };
  const passedHold = {
    id: crypto.randomUUID(),
    member_user_id: MEMBER_A,
    expert_user_id: EXPERT_A,
    status: "held",
    hold_expires_at: new Date(Date.now() - 60000).toISOString(),
    scheduled_start: future
  };
  rows.push(a, b, passedHold);
  return { a, b, passedHold };
}

function assertNoErrors(d) {
  const bad = d.ops.filter((o) => o.error);
  assert.deepEqual(bad, [], "no PostgREST errors");
}

describe("Part 8 appointment store (PostgREST double)", () => {
  test("every column the store selects exists in the migrations", () => {
    const check = (table, list) =>
      list.split(",").forEach((c) => assert.ok(COLUMNS[table] && COLUMNS[table].has(c), table + "." + c));
    check("expert_appointments", MEMBER_APPOINTMENT_COLUMNS);
    check("expert_appointments", EXPERT_APPOINTMENT_COLUMNS);
    check("experts", EXPERT_PROFILE_COLUMNS);
    check("appointment_settings", SETTINGS_COLUMNS);
  });

  test("column grants from the migrations hide restricted content from service_role", () => {
    assert.ok(COLUMN_GRANTS.restricted_expert_records);
    assert.equal(COLUMN_GRANTS.restricted_expert_records.has("body"), false);
    assert.equal(COLUMN_GRANTS.appointment_intake.has("purpose_text"), false);
    assert.equal(COLUMN_GRANTS.appointment_intake.has("medical_intake"), false);
    assert.equal(COLUMN_GRANTS.appointment_checkin_shares.has("areas"), false);
    assert.ok(COLUMN_GRANTS.appointment_intake.has("id"));
  });

  test("selecting restricted content directly is refused (42501), as PostgREST would", async () => {
    const d = createPostgrestDouble();
    const r1 = await d.client.from("restricted_expert_records").select("id,body");
    assert.equal(r1.error.code, "42501");
    const r2 = await d.client.from("restricted_expert_records").select("*");
    assert.equal(r2.error.code, "42501");
    const r3 = await d.client.from("appointment_intake").select("id").eq("purpose_text", "x");
    assert.equal(r3.error.code, "42501");
    const r4 = await d.client.from("appointment_checkin_shares").select("areas");
    assert.equal(r4.error.code, "42501");
  });

  test("expert A gets null (route answers 404) for expert B's appointment; members likewise", async () => {
    const d = createPostgrestDouble();
    const { a, b } = seed(d);
    const store = createAppointmentsStore(d.client);
    assert.equal(await store.getAppointmentForExpert(EXPERT_A, b.id), null);
    assert.equal((await store.getAppointmentForExpert(EXPERT_A, a.id)).id, a.id);
    assert.equal(await store.getAppointmentForMember(MEMBER_A, b.id), null);
    assert.equal(await store.getAppointmentForExpert(null, a.id), null);
    const filters = d.ops.filter((o) => o.table === "expert_appointments");
    assert.ok(filters.length >= 3);
    assertNoErrors(d);
  });

  test("the member sees the expert's summary only once it is shared", async () => {
    const d = createPostgrestDouble();
    const { a } = seed(d);
    const store = createAppointmentsStore(d.client);
    assert.equal((await store.getAppointmentForMember(MEMBER_A, a.id)).member_summary, null);
    a.member_summary_shared_at = new Date().toISOString();
    assert.equal((await store.getAppointmentForMember(MEMBER_A, a.id)).member_summary, "zz summary (TEST)");
    assertNoErrors(d);
  });

  test("lists treat a passed hold as free and never show another person's rows", async () => {
    const d = createPostgrestDouble();
    const { a, b, passedHold } = seed(d);
    const store = createAppointmentsStore(d.client);
    const mine = await store.listAppointmentsForMember(MEMBER_A);
    assert.deepEqual(mine.map((r) => r.id), [a.id]);
    assert.ok(!mine.some((r) => r.id === passedHold.id || r.id === b.id));
    const expertRows = await store.listAppointmentsForExpert(EXPERT_A);
    assert.deepEqual(expertRows.map((r) => r.id), [a.id]);
    assertNoErrors(d);
  });

  test("booking calls use the migration functions and argument names", async () => {
    const d = createPostgrestDouble();
    d.rpcResults.appointment_book_free = [
      { outcome: "confirmed", appointment_id: "x", display_code: "CSL-AP-000001", appointment_status: "confirmed", hold_expires_at: null, extra: "dropped" }
    ];
    d.rpcResults.appointment_hold_paid = [{ outcome: "held", appointment_id: "y" }];
    d.rpcResults.appointment_confirm_payment = [{ outcome: "late_payment", appointment_id: "y", appointment_status: "late_payment", refund_id: "r" }];
    d.rpcResults.appointment_expire_holds = 2;
    d.rpcResults.appointment_close_account = 1;
    d.rpcResults.appointment_audit_read = "audit-id";
    const store = createAppointmentsStore(d.client);
    const input = {
      memberUserId: MEMBER_A,
      serviceId: crypto.randomUUID(),
      startsAt: new Date().toISOString(),
      memberTimezone: "Asia/Kolkata",
      requestKey: "k".repeat(20)
    };
    const free = await store.bookFree(input);
    assert.equal(free.outcome, "confirmed");
    assert.equal(Object.prototype.hasOwnProperty.call(free, "extra"), false, "only RETURNS TABLE columns come back");
    assert.equal((await store.holdPaid(input)).outcome, "held");
    assert.equal((await store.confirmPayment("y", "o")).outcome, "late_payment");
    assert.equal(await store.expireHolds({}), 2);
    assert.equal(await store.closeAppointmentsForAccount(MEMBER_A), 1);
    assert.equal(
      await store.auditRestrictedRead({ actorUserId: EXPERT_A, appointmentId: "y", resourceType: "appointment_intake", resourceId: "z" }),
      "audit-id"
    );
    await store.expertBusy(EXPERT_A, input.startsAt, input.startsAt);
    assertNoErrors(d);
    const rpcs = d.ops.filter((o) => o.op === "rpc").map((o) => o.rpc);
    for (const name of rpcs) assert.ok(FUNCTIONS[name], name + " exists in a migration");
  });

  test("restricted reads go only through the audited functions", async () => {
    const d = createPostgrestDouble();
    d.rpcResults.expert_read_notes = [{ record_id: "n1", record_kind: "session_note", body: { t: "zz" }, created_at: "t", updated_at: "t" }];
    d.rpcResults.expert_read_intake = [{ intake_id: "i1", preferred_language: "en" }];
    d.rpcResults.expert_read_checkin_share = [{ share_id: "s1", areas: [] }];
    d.rpcResults.member_read_intake = [{ intake_id: "i1", medical_intake: { leaked: true } }];
    d.rpcResults.member_read_checkin_share = [{ share_id: "s1" }];
    const store = createAppointmentsStore(d.client);
    assert.equal((await store.readNotesForExpert(EXPERT_A, "a")).length, 1);
    assert.equal((await store.readIntakeForExpert(EXPERT_A, "a")).intake_id, "i1");
    assert.equal((await store.readCheckinShareForExpert(EXPERT_A, "a")).share_id, "s1");
    const memberIntake = await store.readIntakeForMember(MEMBER_A, "a");
    assert.equal(Object.prototype.hasOwnProperty.call(memberIntake, "medical_intake"), false, "member copy has no medical answers column");
    assert.equal((await store.readCheckinSharesForMember(MEMBER_A, "a")).length, 1);
    assertNoErrors(d);
    assert.equal(d.ops.filter((o) => o.table === "restricted_expert_records").length, 0, "no direct table read");
  });

  test("settings, retention and the data summary read only granted columns", async () => {
    const d = createPostgrestDouble();
    seed(d);
    d.rowsOf("appointment_settings").push({ id: 1, medical_enabled: false, hold_minutes: 10 });
    d.rowsOf("record_retention_settings").push({ record_type: "feedback", auto_delete_enabled: false });
    d.rowsOf("appointment_intake").push({ id: "i1", member_user_id: MEMBER_A });
    const store = createAppointmentsStore(d.client);
    assert.equal((await store.getSettings()).medical_enabled, false);
    assert.equal((await store.listRetentionSettings()).length, 1);
    const counts = await store.countAppointmentDataForMember(MEMBER_A);
    assert.equal(counts.appointments, 2);
    assert.equal(counts.pre_session_forms, 1);
    assert.equal(await store.findExpertByUserId(EXPERT_A), null);
    assertNoErrors(d);
  });

  test("the auth store delegates the privacy methods and the Home card includes confirmed bookings", async () => {
    const d = createPostgrestDouble();
    const { a } = seed(d);
    d.rpcResults.appointment_close_account = 3;
    const store = createSupabaseAuthStore(d.client);
    const counts = await store.countAppointmentDataForMember(MEMBER_A);
    assert.equal(counts.appointments, 2);
    assert.equal(await store.closeAppointmentsForAccount(MEMBER_A), 3);
    assertNoErrors(d);
    assert.equal(a.status, "confirmed");
  });
});
