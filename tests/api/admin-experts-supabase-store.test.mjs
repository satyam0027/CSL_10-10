/**
 * Part 8 Step 2 — the admin experts store over a PostgREST double whose tables,
 * column grants and functions come from supabase/migrations. Every select() and
 * filter column must exist; restricted columns (evidence and photo keys, the
 * two-step secret, product links) are never selected, and nothing selects "*".
 * The service is then driven end to end over the double.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { COLUMNS, createPostgrestDouble } from "../helpers/postgrest-double.mjs";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const storeModule = require("../../api/_lib/admin-experts-store-supabase.js");
const { createAdminExpertsStore } = storeModule;
const { createAdminExpertsService } = require("../../api/_lib/admin-experts-service.js");
const { createSupabaseAuthStore } = require("../../api/_lib/auth-store-supabase.js");

const LISTS = {
  experts: storeModule.EXPERT_COLUMNS,
  expert_credentials: storeModule.CREDENTIAL_COLUMNS,
  expert_services: storeModule.SERVICE_COLUMNS,
  expert_availability_rules: storeModule.RULE_COLUMNS,
  expert_calendar_blocks: storeModule.BLOCK_COLUMNS,
  legal_entities: storeModule.LEGAL_ENTITY_COLUMNS,
  mfa_totp_secrets: storeModule.MFA_STATUS_COLUMNS,
  record_retention_settings: storeModule.RETENTION_COLUMNS
};
const NEVER_SELECTED = {
  experts: ["photo_storage_key"],
  expert_credentials: ["evidence_storage_key"],
  expert_services: ["product_id"],
  mfa_totp_secrets: ["secret_encrypted", "secret", "recovery_codes"]
};

const EXPERT_USER = crypto.randomUUID();
const OPS_A = { user: { id: crypto.randomUUID() } };
const OPS_B = { user: { id: crypto.randomUUID() } };
const OWNER = { user: { id: crypto.randomUUID() } };

function assertNoErrors(d) {
  const bad = d.ops.filter((o) => o.error);
  assert.deepEqual(bad, [], "no PostgREST errors");
}

function assertSafeSelects(d) {
  for (const o of d.ops) {
    if (!o.select) continue;
    assert.notEqual(o.select, "*", o.table + " selected *");
    const cols = o.select.split(",").map((c) => c.trim());
    (NEVER_SELECTED[o.table] || []).forEach((c) => assert.equal(cols.includes(c), false, o.table + "." + c + " selected"));
  }
}

function seedWorld(d) {
  const expert = {
    id: crypto.randomUUID(),
    user_id: EXPERT_USER,
    slug: "asha-example",
    display_name: "Asha Example",
    professional_title: null,
    bio_markdown: null,
    languages: ["en"],
    categories: ["yoga", "ayurveda"],
    timezone: "Asia/Kolkata",
    status: "draft",
    is_registered_practitioner: false,
    verified_by: null,
    verified_at: null,
    is_test: false,
    photo_storage_key: "private/photo-key",
    updated_at: "2026-12-24T00:00:00.000Z"
  };
  d.rowsOf("experts").push(expert);
  const entity = { id: crypto.randomUUID(), code: "zz-entity", legal_name: "zz Entity (TEST)", country_code: "IN", is_active: true };
  d.rowsOf("legal_entities").push(entity);
  d.rowsOf("mfa_totp_secrets").push({ user_id: EXPERT_USER, secret_encrypted: "never-read", enrolled_at: "2026-12-01T00:00:00Z" });
  d.rowsOf("appointment_settings").push({
    id: 1,
    free_sessions_per_category: 1,
    free_no_show_rebookings: 1,
    free_daily_limit_per_expert: 6,
    hold_minutes: 10,
    booking_window_days: 30,
    booking_cutoff_minutes: 120,
    reminder_long_minutes: 1440,
    reminder_short_minutes: 30,
    medical_enabled: false,
    medical_legal_signoff_at: null,
    updated_at: "2026-12-24T00:00:00.000Z"
  });
  d.rowsOf("record_retention_settings").push({ record_type: "feedback", retention_days: null, auto_delete_enabled: false });
  for (const table of ["experts", "legal_entities", "mfa_totp_secrets", "appointment_settings", "record_retention_settings"]) {
    d.rowsOf(table).forEach((row) => Object.keys(row).forEach((k) => assert.ok(COLUMNS[table].has(k), "seeded " + table + "." + k)));
  }
  return { expert, entity };
}

/** The double has no updated_at trigger; give each write a fresh stamp like the database would. */
function stampUpdates(d) {
  const realFrom = d.client.from;
  let n = 0;
  d.client.from = (table) => {
    const q = realFrom(table);
    let write = false;
    for (const name of ["insert", "update"]) {
      const real = q[name];
      q[name] = (...args) => {
        write = true;
        return real(...args);
      };
    }
    const realThen = q.then;
    q.then = (resolve, reject) =>
      realThen.call(q, (res) => {
        if (write && res && res.data && !Array.isArray(res.data) && res.data.id != null && "updated_at" in res.data) {
          n += 1;
          const row = d.rowsOf(table).find((r) => String(r.id) === String(res.data.id));
          const stamp = new Date(Date.UTC(2027, 0, 1, 0, 0, n)).toISOString();
          if (row) row.updated_at = stamp;
          res.data.updated_at = stamp;
        }
        return resolve(res);
      }, reject);
    return q;
  };
}

describe("admin experts store (PostgREST double)", () => {
  test("every column the store selects exists in the migrations; restricted columns are not in the lists", () => {
    for (const [table, list] of Object.entries(LISTS)) {
      list.split(",").forEach((c) => assert.ok(COLUMNS[table] && COLUMNS[table].has(c), table + "." + c));
      (NEVER_SELECTED[table] || []).forEach((c) => assert.equal(list.split(",").includes(c), false, table + "." + c));
    }
    assert.ok(COLUMNS.experts.has("photo_storage_key"), "the restricted columns really exist");
    assert.ok(COLUMNS.expert_credentials.has("evidence_storage_key"));
    const src = fs.readFileSync(path.join(root, "api/_lib/admin-experts-store-supabase.js"), "utf8");
    assert.equal(/select\(\s*["']\*["']\s*\)|select\(\s*\)/.test(src), false, "no select('*') or bare select()");
  });

  test("every store method runs against the migration tables without errors", async () => {
    const d = createPostgrestDouble();
    const { expert, entity } = seedWorld(d);
    const s = createAdminExpertsStore(d.client);
    assert.equal((await s.listExperts()).length, 1);
    assert.equal((await s.getExpertById(expert.id)).slug, "asha-example");
    assert.equal((await s.getExpertByUserId(EXPERT_USER)).id, expert.id);
    assert.equal((await s.getExpertBySlug("asha-example")).id, expert.id);
    assert.equal("photo_storage_key" in (await s.getExpertById(expert.id)), false);
    assert.equal(await s.getExpertById(""), null);

    const cred = await s.insertCredential({ expert_id: expert.id, credential_kind: "qualification", title: "Q", verification_status: "pending" });
    await s.updateCredential(cred.id, { title: "Q2" });
    assert.equal((await s.listCredentials(expert.id)).length, 1);
    assert.equal((await s.getCredentialById(cred.id)).title, "Q2");

    const svc = await s.insertService({ expert_id: expert.id, service_code: "asha-yoga", category: "yoga", service_kind: "wellness", title: "Y", duration_minutes: 30, buffer_minutes: 5, is_free: true, is_active: false });
    await s.updateService(svc.id, { title: "Y2" });
    assert.equal((await s.getServiceByCode("asha-yoga")).id, svc.id);
    assert.equal((await s.getServiceById(svc.id)).title, "Y2");
    assert.equal((await s.listServices(expert.id)).length, 1);

    const rule = await s.insertRule({ expert_id: expert.id, weekday: 1, start_local: "10:30:00", end_local: "11:50:00", timezone: "Asia/Kolkata", slot_kind: "free" });
    await s.updateRule(rule.id, { end_local: "12:00:00" });
    assert.equal((await s.listRules(expert.id)).length, 1);
    assert.equal((await s.getRuleById(rule.id)).end_local, "12:00:00");
    assert.equal(await s.deleteRule(rule.id), 1);

    const block = await s.insertBlock({ expert_id: expert.id, block_kind: "leave", blocked: "[2027-01-04T04:30:00Z,2027-01-04T09:30:00Z)", status: "requested" });
    await s.updateBlock(block.id, { status: "approved" });
    assert.equal((await s.listBlocks(expert.id)).length, 1);
    assert.equal((await s.getBlockById(block.id)).status, "approved");

    assert.equal((await s.listLegalEntities()).length, 1);
    assert.equal((await s.getLegalEntityById(entity.id)).code, "zz-entity");
    const mfa = await s.getMfaStatus(EXPERT_USER);
    assert.equal(mfa.enrolled_at, "2026-12-01T00:00:00Z");
    assert.equal("secret_encrypted" in mfa, false, "the two-step secret is never read");

    assert.equal((await s.getSettings()).medical_enabled, false);
    await s.updateSettings({ hold_minutes: 12 });
    assert.equal((await s.listRetentionSettings()).length, 1);
    assertNoErrors(d);
    assertSafeSelects(d);
  });

  test("a stale update (expected_updated_at no longer matches) returns null and changes nothing", async () => {
    const d = createPostgrestDouble();
    const { expert } = seedWorld(d);
    const s = createAdminExpertsStore(d.client);
    assert.equal(await s.updateExpert(expert.id, { display_name: "New" }, { expected_updated_at: "2020-01-01T00:00:00Z" }), null);
    assert.equal(expert.display_name, "Asha Example");
    const fresh = await s.updateExpert(expert.id, { display_name: "New" }, { expected_updated_at: expert.updated_at });
    assert.equal(fresh.display_name, "New");
    assertNoErrors(d);
  });

  test("the overlap count reads appointment ids only and counts confirmed and scheduled rows that overlap", async () => {
    const d = createPostgrestDouble();
    const rows = d.rowsOf("expert_appointments");
    const add = (status, start, end, expert) =>
      rows.push({ id: crypto.randomUUID(), expert_user_id: expert || EXPERT_USER, member_user_id: crypto.randomUUID(), status, scheduled_start: start, scheduled_end: end });
    add("confirmed", "2027-01-04T05:00:00.000Z", "2027-01-04T05:30:00.000Z");
    add("scheduled", "2027-01-04T09:00:00.000Z", "2027-01-04T09:45:00.000Z");
    add("cancelled", "2027-01-04T06:00:00.000Z", "2027-01-04T06:30:00.000Z");
    add("held", "2027-01-04T07:00:00.000Z", "2027-01-04T07:30:00.000Z");
    add("confirmed", "2027-01-04T09:30:00.000Z", "2027-01-04T10:00:00.000Z");
    add("confirmed", "2027-01-04T05:00:00.000Z", "2027-01-04T05:30:00.000Z", crypto.randomUUID());
    const before = JSON.stringify(rows);
    const s = createAdminExpertsStore(d.client);
    assert.equal(await s.countConfirmedOverlaps(EXPERT_USER, "2027-01-04T04:30:00.000Z", "2027-01-04T09:30:00.000Z"), 2);
    assert.equal(JSON.stringify(rows), before);
    const op = d.ops.find((o) => o.table === "expert_appointments");
    assert.equal(op.select, "id");
    assert.equal(op.op, "select");
    assertNoErrors(d);
  });

  test("the auth store hands out the experts store", () => {
    const d = createPostgrestDouble();
    const auth = createSupabaseAuthStore(d.client);
    assert.equal(typeof auth.expertsAdmin().listExperts, "function");
  });
});

describe("admin experts service end to end over the double", () => {
  test("credentials, activation, services, fee approval, rules, blocks and settings use only migration columns", async () => {
    const d = createPostgrestDouble();
    const { expert, entity } = seedWorld(d);
    stampUpdates(d);
    const auth = createSupabaseAuthStore(d.client);
    const audits = [];
    const svc = createAdminExpertsService({ store: auth, env: {}, writeAudit: async (row) => audits.push(row) });
    const expectOk = (r, label) => {
      assert.ok(r.ok, label + " " + JSON.stringify(r.body));
      return r.body;
    };

    const cred = expectOk(
      await svc.addCredential(OPS_A, { expert_id: expert.id, fields: { credential_kind: "registration", title: "Reg", issuing_authority: "Board", registration_number: "R-1" } }),
      "add credential"
    );
    expectOk(await svc.verifyCredential(OPS_B, cred.credential.id, {}), "verify");
    assert.equal(expert.is_registered_practitioner, true);
    expectOk(await svc.setExpertStatus(OPS_A, expert.id, { status: "pending_verification" }), "pending");
    expectOk(await svc.setExpertStatus(OPS_B, expert.id, { status: "active" }), "active");
    assert.equal(expert.status, "active");
    assert.equal(expert.verified_by, OPS_B.user.id);

    const paid = expectOk(
      await svc.addService(OPS_A, { expert_id: expert.id, fields: { title: "Paid", category: "ayurveda", duration_minutes: 30, buffer_minutes: 10, is_free: false, fee_rupees: "499", legal_entity_id: entity.id } }),
      "add service"
    );
    const medical = await svc.addService(OPS_A, { expert_id: expert.id, fields: { title: "Medical", category: "ayurveda", service_kind: "medical", duration_minutes: 30, is_free: true } });
    expectOk(medical, "medical for a verified practitioner");
    expectOk(await svc.approveFee(OWNER, paid.service.id, {}), "approve fee");
    expectOk(await svc.setServiceActive(OPS_A, paid.service.id, { active: true }), "activate paid");

    const rule = expectOk(await svc.addRule(OPS_A, { expert_id: expert.id, fields: { weekday: 1, start_local: "14:00", end_local: "15:20", slot_kind: "paid" } }), "rule");
    expectOk(await svc.updateRule(OPS_A, rule.rule.id, { fields: { end_local: "15:30" } }), "edit rule");
    expectOk(await svc.removeRule(OPS_A, rule.rule.id, {}), "remove rule");

    const block = expectOk(await svc.addBlock(OPS_A, { expert_id: expert.id, block_kind: "holiday", starts_at: "2027-01-26T00:00", ends_at: "2027-01-27T00:00" }), "block");
    assert.equal(block.overlapping_confirmed, 0);
    expectOk(await svc.approveBlock(OPS_A, block.block.id, {}), "approve block");
    expectOk(await svc.cancelBlock(OPS_A, block.block.id, {}), "cancel block");

    const detail = expectOk(await svc.getExpert(expert.id, { expert_ops: true, scheduling: true, owner: true }), "detail");
    assert.equal(detail.credentials.length, 1);
    assert.equal(detail.services.length, 2);
    assert.equal(detail.blocks.length, 1);
    expectOk(await svc.listExperts(), "list");
    expectOk(await svc.legalEntities(), "entities");
    const settings = expectOk(await svc.getSettings(), "settings");
    expectOk(await svc.updateSettings(OWNER, { fields: { hold_minutes: 15 }, expected_updated_at: settings.updated_at }), "save settings");

    assertNoErrors(d);
    assertSafeSelects(d);
    const writes = d.ops.filter((o) => o.op !== "select" && o.op !== "rpc");
    for (const w of writes) w.keys.forEach((k) => assert.ok(COLUMNS[w.table].has(k), w.table + "." + k + " written"));
    assert.ok(audits.length >= 12);
    assert.equal(JSON.stringify(audits).includes("R-1"), false, "registration number not in audit");
  });
});
