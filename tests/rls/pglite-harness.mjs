/**
 * Apply Part 03 migrations into an in-process PGlite DB with auth.uid() stub.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const migrationsDir = path.join(root, "supabase/migrations");

const BOOTSTRAP_SQL = `
CREATE SCHEMA IF NOT EXISTS auth;

CREATE OR REPLACE FUNCTION auth.uid()
RETURNS uuid
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;

DO $$ BEGIN
  CREATE ROLE anon NOLOGIN;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE ROLE authenticated NOLOGIN;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE ROLE service_role NOLOGIN BYPASSRLS;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
`;

export function listMigrationFiles() {
  return fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((f) => path.join(migrationsDir, f));
}

export async function createMigratedDb() {
  const db = new PGlite();
  await db.exec(BOOTSTRAP_SQL);

  for (const file of listMigrationFiles()) {
    // PGlite has no pgcrypto; gen_random_uuid() is built into modern Postgres.
    const sql = fs
      .readFileSync(file, "utf8")
      .replace(/CREATE EXTENSION IF NOT EXISTS pgcrypto\s*;/gi, "-- pgcrypto skipped (PGlite)");
    try {
      await db.exec(sql);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new Error(`Migration failed: ${path.basename(file)}\n${message}`);
    }
  }

  return db;
}

/** Act as authenticated member with JWT sub = userId */
export async function asMember(db, userId, fn) {
  await db.exec("BEGIN");
  try {
    await db.exec("SET LOCAL ROLE authenticated");
    await db.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [userId]);
    const result = await fn(db);
    await db.exec("COMMIT");
    return result;
  } catch (err) {
    await db.exec("ROLLBACK");
    throw err;
  }
}

/** Superuser / bypass — seed data */
export async function asBypass(db, fn) {
  await db.exec("RESET ROLE");
  await db.exec("SELECT set_config('request.jwt.claim.sub', '', true)");
  return fn(db);
}
