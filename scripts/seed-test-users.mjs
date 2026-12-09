/**
 * Seed TEST project users via Supabase Auth (passwords only in Auth).
 * Refuses unless APP_ENV=test.
 * Synthetic data only — never production contacts or health payloads.
 *
 * Usage: npm run seed:test
 */
import { createRequire } from "node:module";
import { createClient } from "@supabase/supabase-js";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
require("../api/_lib/load-env.js").loadProjectEnv(root);

const { createSupabaseAuthStore } = require("../api/_lib/auth-store-supabase.js");

function refuseUnlessTest() {
  const appEnv = String(process.env.APP_ENV || "").trim().toLowerCase();
  if (appEnv !== "test") {
    throw new Error(
      "Refusing to seed: set APP_ENV=test in .env.local (and do not point at production)."
    );
  }
  if (process.env.NODE_ENV === "production" || process.env.VERCEL_ENV === "production") {
    throw new Error("Refusing to seed: NODE_ENV/VERCEL_ENV is production.");
  }
  const url = process.env.SUPABASE_URL || "";
  if (!url) throw new Error("SUPABASE_URL is required");
  const serviceKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  if (!serviceKey) throw new Error("SUPABASE_SERVICE_ROLE_KEY is required");
  if (serviceKey.startsWith("sb_publishable_")) {
    throw new Error(
      "SUPABASE_SERVICE_ROLE_KEY looks like the publishable key. Use the secret / service_role key."
    );
  }
  let host = "";
  try {
    host = new URL(url).host;
  } catch (_e) {
    host = "(invalid SUPABASE_URL)";
  }
  return host;
}

function makePassword() {
  return "Test-" + crypto.randomBytes(9).toString("base64url");
}

const ACCOUNTS = [
  {
    key: "free_member",
    email: "test.free@curesoullife.test",
    display_name: "Asha Free",
    roles: [],
    paid: false
  },
  {
    key: "paid_member",
    email: "test.paid@curesoullife.test",
    display_name: "Rohan Paid",
    roles: [],
    paid: true
  },
  {
    key: "expert",
    email: "test.expert@curesoullife.test",
    display_name: "Meera Expert",
    roles: [{ role: "expert" }],
    paid: false
  },
  {
    key: "admin",
    email: "test.admin@curesoullife.test",
    display_name: "Kabir Admin",
    roles: [{ role: "admin", admin_sub_role: "owner" }],
    paid: false
  }
];

async function findAuthUserByEmail(admin, email) {
  // Paginate lightly — seed lists are tiny.
  const { data, error } = await admin.auth.admin.listUsers({ page: 1, perPage: 200 });
  if (error) throw error;
  const users = (data && data.users) || [];
  const needle = String(email).toLowerCase();
  return users.find(function (u) {
    return String(u.email || "").toLowerCase() === needle;
  }) || null;
}

async function ensureAccount(admin, store, account, passwordPlain) {
  // Keep Auth user.id aligned with public.users.id. If Auth was wiped but
  // member rows remain, recreate Auth with the existing member UUID.
  const existingContact = await store.findVerifiedContactByEmail(account.email);
  const preferredId = existingContact && existingContact.user_id ? existingContact.user_id : null;

  let authUser = await findAuthUserByEmail(admin, account.email);
  let createdAuth = false;
  if (!authUser) {
    const createPayload = {
      email: account.email,
      password: passwordPlain,
      email_confirm: true,
      user_metadata: { full_name: account.display_name }
    };
    if (preferredId) createPayload.id = preferredId;
    const { data, error } = await admin.auth.admin.createUser(createPayload);
    if (error) throw error;
    authUser = data.user;
    createdAuth = true;
  } else {
    if (preferredId && authUser.id !== preferredId) {
      throw new Error(
        "Auth/member id mismatch for " +
          account.email +
          ": auth=" +
          authUser.id +
          " member=" +
          preferredId +
          ". Delete the Auth user or the member row, then re-seed."
      );
    }
    const { error } = await admin.auth.admin.updateUserById(authUser.id, {
      password: passwordPlain,
      email_confirm: true,
      user_metadata: { full_name: account.display_name }
    });
    if (error) throw error;
  }

  let user = await store.findUserById(authUser.id);
  let createdMember = false;
  if (!user) {
    if (existingContact && existingContact.user_id !== authUser.id) {
      throw new Error(
        "Cannot attach " +
          account.email +
          ": contact points at " +
          existingContact.user_id +
          " but Auth id is " +
          authUser.id
      );
    }
    if (existingContact) {
      user = await store.findUserById(existingContact.user_id);
    } else {
      const created = await store.createUserWithProfileAndContact({
        id: authUser.id,
        email: account.email,
        display_name: account.display_name,
        locale: "en",
        registration_source: "test_seed"
      });
      user = created.user;
      createdMember = true;
    }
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
    password: passwordPlain,
    display_name: account.display_name,
    display_id: user.display_id,
    user_id: user.id,
    created_auth: createdAuth,
    created_member: createdMember,
    roles: account.roles,
    paid_placeholder: !!account.paid
  };
}

async function ensurePaidPlaceholder(store, userId) {
  let entity = await store.findLegalEntityByCode("test-placeholder");
  if (!entity) {
    entity = await store.createLegalEntity({
      code: "test-placeholder",
      legal_name: "TEST Placeholder Entity",
      is_active: true
    });
  }
  let product = await store.getProductBySku("test-paid-placeholder");
  if (!product) {
    product = await store.upsertProduct({
      sku: "test-paid-placeholder",
      title: "TEST Paid Membership (placeholder)",
      product_kind: "membership",
      is_published: true,
      legal_entity_id: entity.id
    });
  }
  const ents = await store.listEntitlementsForUser(userId);
  const has = ents.some(function (e) {
    return e.product_id === product.id && e.status === "active";
  });
  if (!has) {
    await store.grantEntitlement({
      user_id: userId,
      product_id: product.id,
      source: "manual",
      status: "active",
      purchase_reference: null,
      ends_at: null
    });
  }
  return { product_sku: product.sku, legal_entity: entity.code };
}

async function main() {
  const host = refuseUnlessTest();
  const admin = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const store = createSupabaseAuthStore(admin);

  const results = [];
  for (const account of ACCOUNTS) {
    const password = makePassword();
    const row = await ensureAccount(admin, store, account, password);
    if (account.paid) {
      row.paid_entitlement = await ensurePaidPlaceholder(store, row.user_id);
    }
    results.push(row);
  }

  const outDir = path.join(root, "tmp");
  fs.mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, "test-users.json");
  const payload = {
    ok: true,
    app_env: "test",
    supabase_host: host,
    generated_at: new Date().toISOString(),
    login: {
      password: "POST /api/auth/sign-in with email + password (passwords live in Supabase Auth only)"
    },
    accounts: results
  };
  fs.writeFileSync(outFile, JSON.stringify(payload, null, 2), "utf8");

  console.log(
    JSON.stringify(
      {
        ok: true,
        supabase_host: host,
        credentials_file: path.relative(root, outFile),
        accounts: results.map(function (r) {
          return {
            key: r.key,
            email: r.email,
            password: r.password,
            display_name: r.display_name,
            display_id: r.display_id,
            roles: r.roles,
            paid_placeholder: r.paid_placeholder
          };
        })
      },
      null,
      2
    )
  );
}

main().catch(function (err) {
  console.error(String(err && err.message ? err.message : err));
  process.exit(1);
});
