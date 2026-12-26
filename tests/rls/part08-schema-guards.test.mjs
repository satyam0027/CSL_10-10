/**
 * Part 8 Step 1 static guards over the migration text: every new table has row
 * security forced and a member-data rule, nothing real is seeded, nothing is deleted
 * automatically, feedback has no text column, and the migrations say they are not
 * applied yet.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { describe, test } from "node:test";

const require = createRequire(import.meta.url);
const { APPOINTMENT_DATA_RULES } = require("../../api/_lib/appointment-data-rules.js");

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const dir = path.join(root, "supabase/migrations");
const part08Files = fs.readdirSync(dir).filter((f) => /_part08_.*\.sql$/.test(f)).sort();
const part08 = part08Files.map((f) => ({ file: f, sql: fs.readFileSync(path.join(dir, f), "utf8") }));
const allPart08 = part08.map((p) => p.sql).join("\n");
const noComments = allPart08.replace(/--[^\n]*/g, "");

function createdTables() {
  const out = [];
  const re = /CREATE TABLE IF NOT EXISTS public\.([a-z_][a-z0-9_]*)/g;
  let m;
  while ((m = re.exec(noComments))) out.push(m[1]);
  return out;
}

describe("Part 8 Step 1 migrations (static)", () => {
  test("Part 8 migration files, each marked NOT APPLIED and csl-test only", () => {
    assert.deepEqual(part08Files, [
      "20261224100000_part08_experts_services_settings.sql",
      "20261224100100_part08_appointments_extend.sql",
      "20261224100200_part08_appointment_records.sql",
      "20261224100300_part08_orders_refunds.sql",
      "20261224100400_part08_booking_functions.sql",
      "20261226100000_part08_book_free_with_records.sql"
    ]);
    for (const p of part08) {
      assert.match(p.sql.split("\n")[0], /NOT APPLIED YET\. Apply to csl-test only after review\./, p.file);
    }
  });

  test("every new table has row security enabled and forced", () => {
    const tables = createdTables();
    assert.equal(tables.length, 16);
    for (const t of tables) {
      const enabledInLoop = new RegExp("'" + t + "'").test(noComments) && /FORCE ROW LEVEL SECURITY', t\)/.test(noComments);
      const explicit =
        new RegExp("ALTER TABLE public\\." + t + " ENABLE ROW LEVEL SECURITY").test(noComments) &&
        new RegExp("ALTER TABLE public\\." + t + " FORCE ROW LEVEL SECURITY").test(noComments);
      assert.ok(enabledInLoop || explicit, t + " has RLS enabled and forced");
    }
  });

  test("every Part 8 table (new and extended) has a member-data rule, and every rule names a real table", () => {
    const expected = createdTables().concat(["expert_appointments", "restricted_expert_records"]).sort();
    const listed = APPOINTMENT_DATA_RULES.map((r) => r.table).sort();
    assert.deepEqual(listed, expected);
  });

  test("every retention type in the rules is a seeded record_retention_settings row", () => {
    const seeded = /INSERT INTO public\.record_retention_settings \(record_type\)\s*VALUES([\s\S]*?)ON CONFLICT/.exec(noComments);
    assert.ok(seeded);
    const types = Array.from(seeded[1].matchAll(/'([a-z_]+)'/g)).map((m) => m[1]);
    assert.equal(types.length, 14);
    for (const r of APPOINTMENT_DATA_RULES) {
      if (r.retention_type) assert.ok(types.includes(r.retention_type), r.table + " -> " + r.retention_type);
    }
  });

  test("nothing real is seeded: no experts, services, credentials or fees in migrations", () => {
    // expert_appointments is written only by the booking function (inside $$ ... $$), never seeded.
    for (const t of ["experts", "expert_services", "expert_credentials", "expert_availability_rules", "expert_calendar_blocks", "appointment_free_grants"]) {
      assert.ok(!new RegExp("INSERT INTO public\\." + t + "\\b").test(noComments), "no seed rows for " + t);
    }
    assert.ok(!/\bzz [A-Z]/.test(noComments), "no test names in migrations");
  });

  test("no automatic deletion: retention lock, no DELETE statements, no scheduled job", () => {
    assert.match(noComments, /CONSTRAINT record_retention_settings_auto_delete_locked_off CHECK \(auto_delete_enabled = false\)/);
    assert.doesNotMatch(noComments, /\bDELETE FROM\b/);
    assert.doesNotMatch(noComments, /cron\.schedule|pg_cron/i);
  });

  test("medical switch defaults to false; feedback table has no text column", () => {
    assert.match(noComments, /medical_enabled boolean NOT NULL DEFAULT false/);
    const fb = /CREATE TABLE IF NOT EXISTS public\.appointment_feedback \(([\s\S]*?)\n\);/.exec(noComments);
    assert.ok(fb);
    const columnLines = fb[1].split("\n").filter((l) => /^\s+[a-z_]+\s+[a-z]/.test(l));
    const names = columnLines.map((l) => l.trim().split(/\s+/)[0]);
    assert.deepEqual(names, ["id", "appointment_id", "member_user_id", "rating", "reason_codes", "created_at"]);
    for (const l of columnLines) {
      assert.doesNotMatch(l, /^\s+[a-z_]+\s+(text|varchar|character|jsonb?)\b(?!\[\])/, l.trim());
    }
  });

  test("the member read policy on restricted notes is dropped, not recreated", () => {
    assert.match(noComments, /DROP POLICY IF EXISTS restricted_expert_records_select_party/);
    assert.doesNotMatch(noComments, /CREATE POLICY restricted_expert_records_select_party/);
  });

  test("no AWS and no public storage address", () => {
    assert.doesNotMatch(allPart08, /amazonaws|s3:\/\/|\baws\b/i);
    assert.doesNotMatch(noComments, /https?:\/\/[^'\s]*supabase\.co\/storage/i);
  });
});

function fnBody(name) {
  const start = noComments.indexOf("CREATE OR REPLACE FUNCTION public." + name + "(");
  assert.ok(start >= 0, "function " + name + " exists");
  const open = noComments.indexOf("AS $$", start);
  const close = noComments.indexOf("\n$$;", open);
  return noComments.slice(open, close);
}

const MEMBER_LOCK = "pg_advisory_xact_lock(hashtext('csl-appt-member:'";
const EXPERT_LOCK = "pg_advisory_xact_lock(hashtext('csl-appt-expert:'";

describe("Part 8 review fixes (static)", () => {
  test("lock order is member lock, then expert lock, then rows, in every function that locks", () => {
    const cases = [
      ["appointment_book_internal", "appointment_expire_holds("],
      ["appointment_confirm_payment", "FOR UPDATE"],
      ["appointment_close_account", "FOR UPDATE"]
    ];
    for (const [name, firstRowStep] of cases) {
      const body = fnBody(name);
      const member = body.indexOf(MEMBER_LOCK);
      const expert = body.indexOf(EXPERT_LOCK);
      const lastAdvisory = body.lastIndexOf("pg_advisory_xact_lock(");
      const firstRow = body.indexOf(firstRowStep);
      assert.ok(member > 0, name + ": member lock");
      assert.ok(expert > member, name + ": expert lock after member lock");
      assert.ok(firstRow > lastAdvisory, name + ": no advisory lock after the first row lock");
      assert.ok(!/FOR UPDATE|FOR SHARE|UPDATE public\.expert_appointments|INSERT INTO public\.expert_appointments/.test(body.slice(0, lastAdvisory)), name + ": no row lock before the advisory locks");
    }
  });

  test("confirm_payment reads the appointment's owners without a lock, then locks", () => {
    const body = fnBody("appointment_confirm_payment");
    const lookup = body.indexOf("SELECT x.member_user_id, x.expert_user_id INTO v_member, v_expert");
    assert.ok(lookup > 0 && lookup < body.indexOf(MEMBER_LOCK));
    assert.ok(body.indexOf("FROM public.orders_payments y WHERE y.id = p_order_id FOR UPDATE") > body.indexOf(EXPERT_LOCK));
  });

  test("several expert locks are always taken in the same order (sorted by lock key)", () => {
    for (const name of ["appointment_book_internal", "appointment_close_account"]) {
      assert.match(fnBody(name), /ORDER BY hashtext\('csl-appt-expert:' \|\| e\.uid::text\)/, name);
    }
  });

  test("the 10-minute expiry job takes no advisory lock and never waits for a row", () => {
    const body = fnBody("appointment_expire_holds");
    assert.doesNotMatch(body, /pg_advisory/);
    assert.match(body, /FOR UPDATE SKIP LOCKED/);
  });

  test("closed-account notification trigger skips silently", () => {
    const body = fnBody("notifications_refuse_closed_account");
    assert.match(body, /RETURN NULL;/);
    assert.doesNotMatch(body, /RAISE/);
  });

  test("slot function takes duration and buffer, checks zero seconds and the grid, and booking passes them", () => {
    assert.match(
      noComments,
      /FUNCTION public\.appointment_slot_fits_availability\(\s*p_expert_id uuid,\s*p_start timestamptz,\s*p_end timestamptz,\s*p_slot_kind text,\s*p_duration_minutes integer,\s*p_buffer_minutes integer\s*\)/
    );
    const body = fnBody("appointment_slot_fits_availability");
    assert.match(body, /extract\(second FROM \(p_start AT TIME ZONE r\.timezone\)\) = 0/);
    assert.match(body, /mod\(/);
    assert.match(body, /- r\.start_local/);
    assert.match(fnBody("appointment_book_internal"), /appointment_slot_fits_availability\(\s*svc\.expert_id, p_starts_at, v_end, p_kind, svc\.duration_minutes, svc\.buffer_minutes\s*\)/);
    assert.match(noComments, /'public\.appointment_slot_fits_availability\(uuid, timestamptz, timestamptz, text, integer, integer\)'/);
    assert.doesNotMatch(noComments, /appointment_slot_fits_availability\(uuid, timestamptz, timestamptz, text\)/);
  });

  test("write grants: service_role only on appointments and notes; consents are never deleted", () => {
    assert.match(noComments, /REVOKE INSERT, UPDATE, DELETE ON TABLE public\.expert_appointments FROM authenticated;/);
    assert.match(noComments, /GRANT INSERT, UPDATE ON TABLE public\.restricted_expert_records TO service_role;/);
    assert.doesNotMatch(noComments, /GRANT[^;]*(INSERT|UPDATE)[^;]*ON TABLE public\.(restricted_expert_records|expert_appointments) TO[^;]*authenticated/);
    assert.doesNotMatch(noComments, /GRANT[^;]*DELETE[^;]*ON TABLE public\.appointment_consents/);
  });
});
