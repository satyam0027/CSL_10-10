/**
 * Static guards for Part 03 migrations — always runnable without a database.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const migrationsDir = path.join(root, "supabase/migrations");

const REQUIRED_TABLES = [
  "users",
  "verified_contacts",
  "member_profiles",
  "sessions",
  "otp_challenges",
  "preferences",
  "consent_records",
  "roles_permissions",
  "content_progress",
  "assessment_records",
  "expert_appointments",
  "restricted_expert_records",
  "products",
  "product_entitlements",
  "course_enrollments",
  "program_enrollments",
  "subscriptions",
  "orders_payments",
  "notification_preferences",
  "privacy_requests",
  "consent_events",
  "account_deletion_requests",
  "email_change_requests",
  "audit_logs",
  "legal_entities",
  "service_entity_mapping",
  "mfa_totp_secrets",
  "signup_attribution",
  "analytics_events"
];

const FORBIDDEN_COLUMN_NAMES = [
  "card_number",
  "cvv",
  "upi_pin",
  "bank_password",
  "pan",
  "card_cvv"
];

function readAllMigrations() {
  const files = fs.readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort();
  return files.map((f) => ({
    file: f,
    sql: fs.readFileSync(path.join(migrationsDir, f), "utf8")
  }));
}

describe("Part 03 migration schema guards", () => {
  const migrations = readAllMigrations();
  const allSql = migrations.map((m) => m.sql).join("\n\n");

  test("migration files exist", () => {
    assert.ok(migrations.length >= 4, "expected multiple migration files");
  });

  test("every required table is created", () => {
    for (const table of REQUIRED_TABLES) {
      const re = new RegExp(`CREATE TABLE(?: IF NOT EXISTS)? public\\.${table}\\b`, "i");
      assert.match(allSql, re, `missing CREATE TABLE public.${table}`);
    }
  });

  test("users primary key is UUID id, not display_id/email/mobile", () => {
    const usersMatch = allSql.match(/CREATE TABLE public\.users\s*\(([\s\S]*?)\);/i);
    assert.ok(usersMatch, "users table DDL missing");
    const usersBody = usersMatch[1];
    assert.match(usersBody, /\bid uuid PRIMARY KEY\b/i);
    assert.match(usersBody, /display_id text NOT NULL/i);
    assert.doesNotMatch(usersBody, /PRIMARY KEY\s*\(\s*display_id\s*\)/i);
    assert.doesNotMatch(usersBody, /\bemail\b/i);
    assert.doesNotMatch(usersBody, /\bmobile\b/i);

    const contactsMatch = allSql.match(
      /CREATE TABLE public\.verified_contacts\s*\(([\s\S]*?)\);/i
    );
    assert.ok(contactsMatch, "verified_contacts table DDL missing");
    assert.doesNotMatch(
      contactsMatch[1],
      /PRIMARY KEY\s*\(\s*value_normalized\s*\)/i
    );
    assert.match(contactsMatch[1], /\bid uuid PRIMARY KEY\b/i);
  });

  test("display_id CSL-M-###### is auto-assigned via trigger/sequence", () => {
    assert.match(allSql, /member_display_id_seq/i);
    assert.match(allSql, /CSL-M-/);
    assert.match(allSql, /users_assign_display_id/i);
  });

  test("assessment_records and restricted_expert_records are separate tables", () => {
    assert.match(allSql, /CREATE TABLE public\.assessment_records\b/i);
    assert.match(allSql, /CREATE TABLE public\.restricted_expert_records\b/i);
    assert.match(allSql, /CREATE TABLE public\.expert_appointments\b/i);
    assert.doesNotMatch(
      allSql,
      /expert_appointments[\s\S]{0,400}answers jsonb/i
    );
  });

  test("forbidden payment secret column names are absent", () => {
    for (const col of FORBIDDEN_COLUMN_NAMES) {
      const colRe = new RegExp(`\\b${col}\\b`, "i");
      // Allow mentions inside CHECK (NOT (metadata ? 'card_number')) and comments
      const createCol = new RegExp(`\\b${col}\\s+(text|varchar|character|numeric|integer|jsonb)`, "i");
      assert.doesNotMatch(allSql, createCol, `must not define column ${col}`);
    }
    assert.match(allSql, /orders_payments_no_raw_pan/i);
    assert.match(allSql, /orders_payments_no_cvv/i);
    assert.match(allSql, /orders_payments_no_upi_pin/i);
    assert.match(allSql, /orders_payments_no_bank_password/i);
  });

  test("RLS is enabled and forced on every required table", () => {
    assert.match(allSql, /ENABLE ROW LEVEL SECURITY/i);
    assert.match(allSql, /FORCE ROW LEVEL SECURITY/i);
    for (const table of REQUIRED_TABLES) {
      const inLoop = new RegExp(`['"]${table}['"]`, "i").test(allSql);
      const directEnable = new RegExp(
        `ALTER TABLE public\\.${table}\\s+ENABLE ROW LEVEL SECURITY`,
        "i"
      ).test(allSql);
      assert.ok(
        inLoop || directEnable,
        `table ${table} missing from RLS enable/force loop or direct ENABLE`
      );
    }
  });

  test("otp_challenges has no authenticated policies (server-only)", () => {
    assert.doesNotMatch(
      allSql,
      /CREATE POLICY[\s\S]{0,80}ON public\.otp_challenges/i
    );
  });

  test("otp_challenges supports cancelled_at for superseded codes", () => {
    assert.match(allSql, /otp_challenges[\s\S]{0,200}cancelled_at/i);
  });

  test("own-row policies exist for member-scoped tables", () => {
    assert.match(allSql, /users_select_own/i);
    assert.match(allSql, /assessment_records_select_own/i);
    assert.match(allSql, /orders_payments_select_own/i);
    assert.match(allSql, /user_id = public\.current_user_id\(\)/i);
  });

  test("consent_events is append-only for members (no update policy)", () => {
    assert.match(allSql, /CREATE TABLE IF NOT EXISTS public\.consent_events/i);
    assert.match(allSql, /consent_events_insert_own/i);
    assert.match(allSql, /consent_events_select_own/i);
    assert.doesNotMatch(allSql, /consent_events_update_own/i);
  });

  test("optional preference columns default unchecked", () => {
    assert.match(allSql, /wellness_emails boolean NOT NULL DEFAULT false/i);
    assert.match(allSql, /whatsapp_updates boolean NOT NULL DEFAULT false/i);
    assert.match(allSql, /optional_analytics boolean NOT NULL DEFAULT false/i);
  });

  test("entitlements carry status, purchase_reference, usage limit", () => {
    assert.match(allSql, /product_entitlements[\s\S]{0,800}status text/i);
    assert.match(allSql, /purchase_reference/i);
    assert.match(allSql, /usage_limit/i);
    assert.match(allSql, /active',\s*'expired',\s*'revoked'/i);
  });

  test("products require legal_entity_id when published", () => {
    assert.match(allSql, /legal_entity_id/i);
    assert.match(allSql, /product_inactive_until_legal_entity/i);
  });

  test("mfa_totp_secrets has no authenticated policies", () => {
    assert.match(allSql, /CREATE TABLE(?: IF NOT EXISTS)? public\.mfa_totp_secrets\b/i);
    assert.doesNotMatch(
      allSql,
      /CREATE POLICY[\s\S]{0,80}ON public\.mfa_totp_secrets/i
    );
  });

  test("sessions store mfa_verified_at for staff MFA gate", () => {
    assert.match(allSql, /sessions[\s\S]{0,400}mfa_verified_at/i);
  });

  test("analytics_events forbids PII property keys", () => {
    assert.match(allSql, /analytics_events_no_email/i);
    assert.match(allSql, /analytics_events_no_otp/i);
    assert.match(allSql, /analytics_events_no_answers/i);
    assert.match(allSql, /analytics_events_no_health/i);
  });

  test("signup_attribution stores known channels only", () => {
    assert.match(allSql, /inner_wealth/i);
    assert.match(allSql, /urban_sanyasi/i);
    assert.match(allSql, /sarvesh_mishra_show/i);
  });
});
