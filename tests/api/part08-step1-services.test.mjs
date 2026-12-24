/**
 * Part 8 Step 1 — application-side rules: booking outcome codes, the active-hold
 * rule, closed accounts receive no notifications, and the "view my data" summary
 * and account closure include appointments.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { describe, test } from "node:test";

const require = createRequire(import.meta.url);
const rules = require("../../api/_lib/appointment-rules.js");
const { createNotificationService } = require("../../api/_lib/notification-service.js");
const { createPrivacyService } = require("../../api/_lib/privacy-service.js");
const { createMemoryAuthStore } = require("../../api/_lib/auth-store-memory.js");

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const bookingSql = fs.readFileSync(
  path.join(root, "supabase/migrations/20261224100400_part08_booking_functions.sql"),
  "utf8"
);

describe("appointment rules", () => {
  test("every outcome code the booking functions can return has an HTTP status", () => {
    const codes = new Set();
    const re = /'([a-z_]+)'::text/g;
    let m;
    while ((m = re.exec(bookingSql))) codes.add(m[1]);
    for (const c of ["booking", "block"]) codes.delete(c);
    const caseRe = /THEN '([a-z_]+)'/g;
    while ((m = caseRe.exec(bookingSql))) codes.add(m[1]);
    ["confirmed", "held", "confirmed_late"].forEach((c) => codes.add(c));
    assert.ok(codes.size >= 20, "found the outcome codes (" + codes.size + ")");
    for (const code of codes) {
      assert.ok(rules.OUTCOME_STATUS[code], "outcome " + code + " has an HTTP status");
    }
    assert.equal(rules.httpStatusForOutcome("slot_taken"), 409);
    assert.equal(rules.httpStatusForOutcome("not_found"), 404);
    assert.equal(rules.httpStatusForOutcome("medical_unavailable"), 403);
    assert.equal(rules.httpStatusForOutcome("something_new"), 500);
  });

  test("an expired hold is not an active booking (same rule as appointment_is_active)", () => {
    const now = Date.parse("2026-12-24T10:00:00Z");
    assert.equal(rules.isActiveBooking({ status: "confirmed" }, now), true);
    assert.equal(rules.isActiveBooking({ status: "held", hold_expires_at: "2026-12-24T10:05:00Z" }, now), true);
    assert.equal(rules.isActiveBooking({ status: "held", hold_expires_at: "2026-12-24T09:59:59Z" }, now), false);
    assert.equal(rules.isActiveBooking({ status: "held", hold_expires_at: null }, now), false);
    assert.equal(rules.isActiveBooking({ status: "expired" }, now), false);
    assert.equal(rules.isActiveBooking({ status: "cancelled" }, now), false);
    assert.equal(rules.isActiveBooking(null, now), false);
  });

  test("request key format matches the database CHECK", () => {
    assert.match(bookingSql, /\^\[A-Za-z0-9_-\]\{16,80\}\$/);
    assert.equal(rules.isValidRequestKey("a".repeat(16)), true);
    assert.equal(rules.isValidRequestKey("a".repeat(15)), false);
    assert.equal(rules.isValidRequestKey("a".repeat(81)), false);
    assert.equal(rules.isValidRequestKey("abc def ghi jkl mno"), false);
  });

  test("ownership helpers: anything not your own is a 404, never a 403", () => {
    const row = { member_user_id: "m1", expert_user_id: "e1" };
    assert.equal(rules.expertOwnsAppointment(row, "e1"), true);
    assert.equal(rules.expertOwnsAppointment(row, "e2"), false);
    assert.equal(rules.memberOwnsAppointment(row, "m1"), true);
    assert.equal(rules.memberOwnsAppointment(row, "m2"), false);
    assert.equal(rules.expertOwnsAppointment(null, "e1"), false);
    assert.equal(rules.notFound().status, 404);
  });

  test("Part 3 statuses are kept alongside the Part 8 ones", () => {
    for (const s of ["requested", "scheduled", "completed", "cancelled", "no_show", "held", "confirmed", "expired", "late_payment", "rescheduled"]) {
      assert.ok(rules.APPOINTMENT_STATUSES.includes(s), s);
    }
  });
});

describe("closed accounts receive no notifications", () => {
  function storeWith(status) {
    const created = [];
    return {
      created,
      findUserById: async () => ({ id: "u1", status }),
      createNotification: async (row) => {
        created.push(row);
        return row;
      },
      listConsentEvents: async () => [{ consent_type: "marketing", action: "accepted", occurred_at: "2026-01-01" }]
    };
  }

  test("createInApp skips a closed account and does not touch the database", async () => {
    const store = storeWith("closed");
    const svc = createNotificationService({ store });
    const r = await svc.createInApp("u1", { title: "Hello", body: "There" });
    assert.equal(r.ok, false);
    assert.equal(r.error, "account_closed");
    assert.equal(store.created.length, 0);
    assert.equal(await svc.accountMayReceive("u1"), false);
  });

  test("active accounts still receive in-app notifications", async () => {
    const store = storeWith("active");
    const svc = createNotificationService({ store });
    const r = await svc.createInApp("u1", { title: "Hello", body: "There" });
    assert.equal(r.ok, true);
    assert.equal(store.created.length, 1);
  });

  test("marketing and welcome email are not sent to a closed account", async () => {
    const store = storeWith("closed");
    const sent = [];
    const svc = createNotificationService({ store, sendEmail: async (p) => (sent.push(p), { ok: true }) });
    const m = await svc.sendMarketing("u1", { title: "Offer", body: "x", channel: "email", email: "a@example.com" });
    assert.equal(m.error, "account_closed");
    const w = await svc.sendWelcome("u1", { email: "a@example.com" });
    assert.equal(w.email_sent, false);
    assert.equal(sent.length, 0);
    assert.equal(store.created.length, 0);
  });

  test("a store without findUserById keeps the previous behaviour", async () => {
    const created = [];
    const svc = createNotificationService({ store: { createNotification: async (r) => (created.push(r), r) } });
    assert.equal((await svc.createInApp("u1", { title: "Hello", body: "There" })).ok, true);
    assert.equal(created.length, 1);
  });
});

describe("privacy: view my data and account closure include appointments", () => {
  test("viewMyData shows appointment counts only (no notes, intake or shares content)", async () => {
    const store = createMemoryAuthStore();
    store._appointments = new Map([
      ["a1", { id: "a1", member_user_id: "u1", status: "confirmed" }],
      ["a2", { id: "a2", member_user_id: "u2", status: "confirmed" }]
    ]);
    const svc = createPrivacyService({ store, env: {} });
    const data = await svc.viewMyData({ id: "u1", display_id: "CSL-M-000001", status: "active" }, null);
    assert.equal(data.appointments.appointments, 1);
    const keys = Object.keys(data.appointments).sort();
    assert.deepEqual(keys, [
      "appointments",
      "checkin_shares",
      "consents",
      "extra_free_sessions",
      "feedback",
      "pre_session_forms",
      "refunds",
      "shared_resources"
    ]);
    for (const v of Object.values(data.appointments)) assert.equal(typeof v, "number");
  });

  test("viewMyData still works if the appointment summary fails", async () => {
    const base = createMemoryAuthStore();
    const store = Object.create(base);
    store.countAppointmentDataForMember = async () => {
      throw new Error("relation does not exist");
    };
    const svc = createPrivacyService({ store, env: {} });
    const data = await svc.viewMyData({ id: "u1", display_id: "CSL-M-000001", status: "active" }, null);
    assert.equal(data.appointments, null);
  });

  test("confirmDeletion closes the account first, then cancels future bookings", async () => {
    const base = createMemoryAuthStore();
    const store = Object.create(base);
    const order = [];
    store.getOpenDeletionRequest = async () => ({ id: "d1", status: "identity_verified" });
    store.updateDeletionRequest = async (id, patch) => Object.assign({ id }, patch);
    store.revokeAllSessionsForUser = async () => 1;
    store.createPrivacyRequest = async () => ({});
    store.updateUser = async (id, patch) => {
      order.push("updateUser:" + patch.status);
      return { id };
    };
    store.closeAppointmentsForAccount = async () => {
      order.push("closeAppointments");
      return 2;
    };
    const svc = createPrivacyService({ store, env: {} });
    const r = await svc.confirmDeletion("u1");
    assert.equal(r.ok, true);
    assert.deepEqual(order, ["updateUser:closed", "closeAppointments"]);
  });

  test("memory store: closing cancels holds and future confirmed bookings only", async () => {
    const store = createMemoryAuthStore();
    const future = new Date(Date.now() + 86400000).toISOString();
    const past = new Date(Date.now() - 86400000).toISOString();
    store._appointments = new Map([
      ["h", { id: "h", member_user_id: "u1", status: "held", scheduled_start: future }],
      ["f", { id: "f", member_user_id: "u1", status: "confirmed", scheduled_start: future }],
      ["p", { id: "p", member_user_id: "u1", status: "confirmed", scheduled_start: past }],
      ["o", { id: "o", member_user_id: "u2", status: "confirmed", scheduled_start: future }]
    ]);
    assert.equal(await store.closeAppointmentsForAccount("u1"), 2);
    assert.equal(store._appointments.get("h").status, "cancelled");
    assert.equal(store._appointments.get("f").cancel_reason_code, "account_closed");
    assert.equal(store._appointments.get("p").status, "confirmed");
    assert.equal(store._appointments.get("o").status, "confirmed");
  });

  test("the Home card's upcoming session includes confirmed Part 8 bookings", async () => {
    const store = createMemoryAuthStore();
    const future = new Date(Date.now() + 86400000).toISOString();
    store._appointments = new Map([["c", { id: "c", member_user_id: "u1", status: "confirmed", scheduled_start: future }]]);
    const rows = await store.listUpcomingAppointmentsForMember("u1", { limit: 1 });
    assert.equal(rows.length, 1);
  });
});
