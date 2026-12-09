/**
 * Create staging test accounts: member, expert, admin (owner).
 *
 * Usage (staging env only):
 *   node scripts/seed-staging-accounts.mjs
 *
 * Requires SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY.
 * Optional overrides:
 *   STAGING_MEMBER_EMAIL, STAGING_EXPERT_EMAIL, STAGING_ADMIN_EMAIL
 *
 * Does not enroll TOTP — staff/expert must complete MFA on first elevated login.
 * Never run against production without an explicit STAGING_ALLOW_PROD=1 (still refused
 * if NODE_ENV=production unless STAGING_FORCE=1).
 */
import { createRequire } from "node:module";
import { createClient } from "@supabase/supabase-js";

const require = createRequire(import.meta.url);
const { createSupabaseAuthStore } = require("../api/_lib/auth-store-supabase.js");

const ACCOUNTS = [
  {
    key: "member",
    email: process.env.STAGING_MEMBER_EMAIL || "staging.member@curesoullife.test",
    display_name: "Staging Member",
    roles: []
  },
  {
    key: "expert",
    email: process.env.STAGING_EXPERT_EMAIL || "staging.expert@curesoullife.test",
    display_name: "Staging Expert",
    roles: [{ role: "expert" }]
  },
  {
    key: "admin",
    email: process.env.STAGING_ADMIN_EMAIL || "staging.admin@curesoullife.test",
    display_name: "Staging Admin",
    roles: [{ role: "admin", admin_sub_role: "owner" }]
  }
];

function assertStagingEnv() {
  if (process.env.NODE_ENV === "production" && process.env.STAGING_FORCE !== "1") {
    throw new Error("Refusing to seed in production. Set STAGING_FORCE=1 only if intentional.");
  }
  const url = process.env.SUPABASE_URL || "";
  if (!url) throw new Error("SUPABASE_URL is required");
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("SUPABASE_SERVICE_ROLE_KEY is required");
  }
  if (/prod/i.test(url) && process.env.STAGING_ALLOW_PROD !== "1") {
    throw new Error(
      "SUPABASE_URL looks like production. Set STAGING_ALLOW_PROD=1 to override (dangerous)."
    );
  }
}

async function ensureAccount(store, account) {
  let contact = await store.findVerifiedContactByEmail(account.email);
  let user;
  let created = false;
  if (contact) {
    user = await store.findUserById(contact.user_id);
  } else {
    const createdRow = await store.createUserWithProfileAndContact({
      email: account.email,
      display_name: account.display_name,
      locale: "en",
      registration_source: "staging_seed"
    });
    user = createdRow.user;
    created = true;
  }

  const existingRoles = await store.listRoleGrants(user.id);
  for (const grant of account.roles) {
    const already = existingRoles.some(function (row) {
      return (
        row.role === grant.role &&
        (grant.admin_sub_role
          ? row.admin_sub_role === grant.admin_sub_role
          : !row.admin_sub_role)
      );
    });
    if (!already) {
      await store.grantRole(user.id, grant.role, grant.admin_sub_role || null);
    }
  }

  return {
    key: account.key,
    email: account.email,
    display_id: user.display_id,
    user_id: user.id,
    created: created,
    roles: account.roles
  };
}

async function ensurePlaceholderLegalEntity(store) {
  let entity = await store.findLegalEntityByCode("staging-placeholder");
  if (!entity) {
    entity = await store.createLegalEntity({
      code: "staging-placeholder",
      legal_name: "Staging Placeholder Entity (configure before go-live)",
      country_code: null,
      is_active: true
    });
  }
  await store.upsertServiceEntityMapping({
    service_code: "digital_library",
    legal_entity_id: entity.id
  });
  return entity;
}

async function main() {
  assertStagingEnv();
  const client = createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
    { auth: { persistSession: false, autoRefreshToken: false } }
  );
  const store = createSupabaseAuthStore(client);

  const entity = await ensurePlaceholderLegalEntity(store);
  const results = [];
  for (const account of ACCOUNTS) {
    results.push(await ensureAccount(store, account));
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        legal_entity: { id: entity.id, code: entity.code },
        accounts: results,
        notes: [
          "Sign in via OTP email on staging.",
          "Expert and admin must enroll TOTP MFA before elevated APIs.",
          "Staff sessions use AUTH_STAFF_SESSION_HOURS (default 8h).",
          "Products stay inactive until legal_entity_id is set on each product."
        ]
      },
      null,
      2
    )
  );
}

main().catch(function (err) {
  console.error(err.message || err);
  process.exit(1);
});
