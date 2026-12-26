/**
 * Part 8 Step 2 — TEST seed for experts (--experts).
 * Runs against the PostgREST double only; the refusal test spawns the real
 * script with APP_ENV=development and a fake Supabase address, so nothing can
 * reach a real project.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { COLUMNS, createPostgrestDouble } from "../helpers/postgrest-double.mjs";
import {
  EXPERT_SEED_ACCOUNTS,
  EXPERT_SEEDS,
  EXPERT_RULES,
  EXPERT_RULE_DAYS,
  TEST_LEGAL_ENTITY,
  refuseUnlessCslTest,
  refuseUnlessTest,
  seedTestExperts,
  mergeTestUsersFile
} from "../../scripts/seed-test-users.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SCRIPT = path.join(root, "scripts/seed-test-users.mjs");
const SRC = fs.readFileSync(SCRIPT, "utf8");
const VERIFIER = crypto.randomUUID();
const REF = "abcdefghijklmnopqrst";
const NOW = "2026-12-24T00:00:00.000Z";

function accountIds() {
  const out = {};
  EXPERT_SEED_ACCOUNTS.forEach((a) => (out[a.key] = crypto.randomUUID()));
  return out;
}

function counts(d) {
  const tables = ["experts", "expert_credentials", "expert_services", "expert_availability_rules", "legal_entities"];
  return Object.fromEntries(tables.map((t) => [t, d.rowsOf(t).length]));
}

function noErrors(d) {
  d.ops.forEach((o) => assert.equal(o.error, null, o.table + " " + o.op + ": " + JSON.stringify(o.error)));
}

describe("expert TEST seed (--experts)", () => {
  test("three zz ... (TEST) experts on their own test accounts; the services and hours from the brief", () => {
    assert.deepEqual(EXPERT_SEEDS.map((s) => s.display_name), ["zz Yoga Expert (TEST)", "zz Ayurveda Educator (TEST)", "zz Ayurveda Doctor (TEST)"]);
    assert.equal(new Set(EXPERT_SEEDS.map((s) => s.account)).size, 3);
    EXPERT_SEED_ACCOUNTS.forEach((a) => {
      assert.deepEqual(a.roles, [{ role: "expert" }], "the expert role only, no admin sub-role");
      assert.match(a.email, /^test\.expert\.[a-z]+@curesoullife\.test$/);
      assert.match(a.display_name, /^zz .+ \(TEST\)$/);
    });
    assert.equal(TEST_LEGAL_ENTITY.legal_name, "zz Test Entity (TEST)");
    const services = EXPERT_SEEDS.flatMap((s) => s.services);
    const pick = (title) => services.find((s) => s.title === title + " (TEST)");
    assert.deepEqual(
      [pick("Initial Yoga Guidance"), pick("Initial Ayurveda Lifestyle Guidance"), pick("Personalized Yoga Session"), pick("Personalized Ayurveda Session")].map((s) => [
        s.duration_minutes,
        s.buffer_minutes,
        s.is_free
      ]),
      [
        [15, 5, true],
        [15, 5, true],
        [30, 10, false],
        [30, 10, false]
      ]
    );
    assert.deepEqual(EXPERT_RULE_DAYS, [1, 2, 3, 4, 5, 6], "Monday to Saturday");
    assert.deepEqual(EXPERT_RULES.map((r) => [r.slot_kind, r.start_local, r.end_local]), [
      ["free", "10:30:00", "11:50:00"],
      ["paid", "14:00:00", "15:20:00"]
    ]);
    const doctor = EXPERT_SEEDS.find((s) => s.slug === "zz-ayurveda-doctor");
    assert.equal(doctor.practitioner, true);
    assert.equal(doctor.credentials[0].credential_kind, "registration");
    assert.match(doctor.credentials[0].registration_number, /^ZZ-TEST-/);
    assert.equal(doctor.services.filter((s) => s.service_kind === "medical").length, 1);
    assert.equal(EXPERT_SEEDS.filter((s) => s.practitioner).length, 1, "only the doctor is a practitioner");
  });

  test("seeds against the migration tables: active, verified by the test admin, fees approved only on zz test rows", async () => {
    const d = createPostgrestDouble();
    const ids = accountIds();
    const result = await seedTestExperts(d.client, ids, VERIFIER, NOW);
    noErrors(d);
    for (const o of d.ops) {
      if (o.select) o.select.split(",").forEach((c) => assert.ok(COLUMNS[o.table].has(c), o.table + "." + c));
      o.keys.forEach((k) => assert.ok(COLUMNS[o.table].has(k), o.table + "." + k + " written"));
    }
    assert.deepEqual(counts(d), { experts: 3, expert_credentials: 3, expert_services: 5, expert_availability_rules: 36, legal_entities: 1 });
    assert.equal(result.legal_entity.code, "zz-test-entity");

    for (const e of d.rowsOf("experts")) {
      assert.equal(e.status, "active");
      assert.equal(e.is_test, true);
      assert.equal(e.verified_by, VERIFIER);
      assert.notEqual(e.verified_by, e.user_id, "the verifier is never the expert");
      assert.match(e.display_name, /^zz .+ \(TEST\)$/);
    }
    assert.deepEqual(
      d.rowsOf("experts").map((e) => e.user_id).sort(),
      Object.values(ids).sort(),
      "each expert is linked to its own test account"
    );
    d.rowsOf("expert_credentials").forEach((c) => {
      assert.equal(c.verification_status, "verified");
      assert.equal(c.verified_by, VERIFIER);
    });
    const doctor = d.rowsOf("experts").find((e) => e.slug === "zz-ayurveda-doctor");
    assert.equal(doctor.is_registered_practitioner, true);
    assert.equal(d.rowsOf("experts").filter((e) => e.is_registered_practitioner).length, 1);

    const entity = d.rowsOf("legal_entities")[0];
    for (const s of d.rowsOf("expert_services")) {
      assert.match(s.service_code, /^zz-/);
      if (s.is_free) {
        assert.equal(s.fee_paise, null);
        assert.equal(s.fee_approved, false);
      } else {
        assert.equal(s.fee_approved, true);
        assert.equal(s.legal_entity_id, entity.id);
        assert.match(s.summary, /zz test row \(TEST\)\. Fee approved for testing only; not a real price\./);
      }
    }
    const medical = d.rowsOf("expert_services").filter((s) => s.service_kind === "medical");
    assert.equal(medical.length, 1);
    assert.equal(medical[0].expert_id, doctor.id);
    assert.equal(d.ops.some((o) => o.table === "appointment_settings"), false, "the medical switch is never touched (stays OFF)");
    assert.equal(d.ops.some((o) => /roles|mfa/.test(o.table || "")), false, "the expert seeds write no roles or two-step rows here");

    const rules = d.rowsOf("expert_availability_rules");
    assert.ok(rules.every((r) => r.timezone === "Asia/Kolkata" && r.weekday >= 1 && r.weekday <= 6));
    assert.equal(rules.filter((r) => r.slot_kind === "free").length, 18);
  });

  test("safe to run twice: no duplicates, nothing re-verified", async () => {
    const d = createPostgrestDouble();
    const ids = accountIds();
    await seedTestExperts(d.client, ids, VERIFIER, NOW);
    const first = counts(d);
    const verifiedAt = d.rowsOf("expert_credentials").map((c) => c.verified_at);
    const again = await seedTestExperts(d.client, ids, VERIFIER, "2027-06-01T00:00:00.000Z");
    noErrors(d);
    assert.deepEqual(counts(d), first);
    assert.deepEqual(d.rowsOf("expert_credentials").map((c) => c.verified_at), verifiedAt);
    assert.ok(again.experts.every((e) => e.rules_created === 0));
  });

  test("refuses to take over a real expert, another account's slug, or a service code owned by someone else", async () => {
    const real = createPostgrestDouble();
    const ids = accountIds();
    real.rowsOf("experts").push({ id: crypto.randomUUID(), user_id: ids.expert_yoga, slug: "zz-yoga-expert", display_name: "x", status: "draft", is_test: false });
    await assert.rejects(() => seedTestExperts(real.client, ids, VERIFIER, NOW), /not a test expert/);

    const other = createPostgrestDouble();
    other.rowsOf("experts").push({ id: crypto.randomUUID(), user_id: crypto.randomUUID(), slug: "zz-yoga-expert", display_name: "x", status: "draft", is_test: true });
    await assert.rejects(() => seedTestExperts(other.client, ids, VERIFIER, NOW), /different member account/);

    const code = createPostgrestDouble();
    code.rowsOf("expert_services").push({ id: crypto.randomUUID(), service_code: "zz-yoga-initial-guidance", expert_id: crypto.randomUUID() });
    await assert.rejects(() => seedTestExperts(code.client, ids, VERIFIER, NOW), /belongs to another expert/);

    const self = createPostgrestDouble();
    await assert.rejects(() => seedTestExperts(self.client, Object.assign({}, ids, { expert_doctor: VERIFIER }), VERIFIER, NOW), /cannot verify themselves/);
    await assert.rejects(() => seedTestExperts(self.client, ids, null, NOW), /Test admin account not found/);
  });

  test("test logins are merged into tmp/test-users.json, other accounts kept, two-step note recorded", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "csl-expert-seed-"));
    const file = path.join(dir, "test-users.json");
    fs.writeFileSync(file, JSON.stringify({ accounts: [{ key: "admin", email: "a@curesoullife.test" }, { key: "expert_yoga", email: "old" }] }));
    mergeTestUsersFile(file, [{ key: "expert_yoga", email: "test.expert.yoga@curesoullife.test" }], { experts: [] }, REF + ".supabase.co");
    const out = JSON.parse(fs.readFileSync(file, "utf8"));
    assert.deepEqual(out.accounts.map((a) => a.key), ["admin", "expert_yoga"]);
    assert.equal(out.accounts[1].email, "test.expert.yoga@curesoullife.test");
    assert.match(out.experts_seed.two_step, /Not pre-enrolled/);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test("refuses without APP_ENV=test (in process and as a real run), before any connection", () => {
    const saved = { APP_ENV: process.env.APP_ENV, NODE_ENV: process.env.NODE_ENV };
    try {
      process.env.APP_ENV = "development";
      assert.throws(() => refuseUnlessTest(), /set APP_ENV=test/);
      process.env.APP_ENV = "test";
      process.env.NODE_ENV = "production";
      assert.throws(() => refuseUnlessTest(), /production/);
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }

    const env = Object.assign({}, process.env, {
      APP_ENV: "development",
      NODE_ENV: "test",
      SUPABASE_URL: "https://" + REF + ".supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: "not-a-real-key",
      CSL_TEST_SUPABASE_REF: REF
    });
    const run = spawnSync(process.execPath, [SCRIPT, "--experts", "--expect-ref=" + REF], { env, encoding: "utf8", timeout: 30000 });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /Refusing to seed: set APP_ENV=test/);
    assert.equal(run.stdout, "", "nothing printed on refusal");
  });

  test("csl-test guard for --experts: needs the expected ref and the exact SUPABASE_URL host", () => {
    assert.equal(refuseUnlessCslTest(REF + ".supabase.co", ["--expect-ref=" + REF], {}, "test experts"), REF);
    assert.throws(() => refuseUnlessCslTest(REF + ".supabase.co", [], {}, "test experts"), /expect-ref/);
    assert.throws(() => refuseUnlessCslTest("zzzzzzzzzzzzzzzzzzzz.supabase.co", ["--expect-ref=" + REF], {}, "test experts"), /not the csl-test project/);
    assert.throws(() => refuseUnlessCslTest(REF + ".supabase.co.evil.test", ["--expect-ref=" + REF], {}, "test experts"), /not the csl-test project/);
  });

  test("mainExperts checks APP_ENV=test, then the csl-test ref, then connects; never prints emails, passwords or keys", () => {
    const fn = SRC.slice(SRC.indexOf("async function mainExperts"), SRC.indexOf("async function mainLearningContent"));
    const testAt = fn.indexOf("refuseUnlessTest()");
    const refAt = fn.indexOf("refuseUnlessCslTest(");
    const connectAt = fn.indexOf("createClient(");
    assert.ok(testAt !== -1 && refAt > testAt && connectAt > refAt);
    const printed = fn.slice(fn.indexOf("console.log("));
    assert.doesNotMatch(printed, /email|password|SERVICE_ROLE|accounts|rows/i);
    assert.doesNotMatch(fn, /console\.(log|error)\([^)]*(password|SERVICE_ROLE_KEY)/);
    assert.match(SRC, /process\.argv\.includes\("--experts"\)\s*\?\s*mainExperts/);
  });
});
