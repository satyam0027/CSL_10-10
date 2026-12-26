/**
 * Part 8 Step 3 member booking store: every selected or written column, and
 * every function argument, must exist in the migrations.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, test } from "node:test";
import { COLUMNS, FUNCTIONS, createPostgrestDouble } from "../helpers/postgrest-double.mjs";

const require = createRequire(import.meta.url);
const storeLib = require("../../api/_lib/member-booking-store-supabase.js");

describe("Part 8 Step 3 member booking store (PostgREST double)", () => {
  test("every column the store selects exists in the migrations", () => {
    const check = (table, list) =>
      list.split(",").forEach((c) => assert.ok(COLUMNS[table] && COLUMNS[table].has(c), table + "." + c));
    check("experts", storeLib.EXPERT_LIST_COLUMNS);
    check("expert_services", storeLib.SERVICE_LIST_COLUMNS);
    check("expert_availability_rules", storeLib.RULE_COLUMNS);
    check("expert_credentials", storeLib.CREDENTIAL_STATUS_COLUMNS);
    check("expert_appointments", storeLib.FREE_DAY_COLUMNS);
  });

  test("the booking and busy functions exist with the argument names the store sends", async () => {
    assert.ok(FUNCTIONS.appointment_book_free_with_records);
    assert.ok(FUNCTIONS.appointment_expert_busy);
    const d = createPostgrestDouble();
    const store = storeLib.createMemberBookingStore(d.client);
    await store.listActiveExperts();
    await store.listActiveServices();
    await store.listVerifiedCredentials("11111111-2222-4333-8444-555555555555");
    await store.listActiveRules("11111111-2222-4333-8444-555555555555");
    await store.listFreeDayUsage("11111111-2222-4333-8444-555555555555", "2026-12-26", "2026-12-28");
    await store.expertBusy("11111111-2222-4333-8444-555555555555", "2026-12-26T00:00:00.000Z", "2026-12-28T00:00:00.000Z");
    await store.bookFreeWithRecords({
      memberUserId: "11111111-2222-4333-8444-555555555555",
      serviceId: "11111111-2222-4333-8444-555555555555",
      startsAt: "2026-12-28T04:40:00.000Z",
      memberTimezone: "Asia/Kolkata",
      requestKey: "bk-store-double-0001",
      termsAccepted: true,
      emergencyAccepted: true,
      copyVersion: "draft-2026-12-26",
      preferredLanguage: "en",
      purposeText: "A short purpose",
      experienceLevel: "beginner",
      safetyFlags: []
    });
    await store.claimConfirmation("11111111-2222-4333-8444-555555555555");
    await store.markConfirmationInApp("11111111-2222-4333-8444-555555555555");
    const bad = d.ops.filter((o) => o.error);
    assert.deepEqual(bad, [], "no PostgREST errors");
  });
});
