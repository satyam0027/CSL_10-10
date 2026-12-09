# Supabase TEST project setup

Connect the API to a **TEST** Supabase project only. Do not link or push migrations to production.

## 1. Environment (`.env.local`)

Copy `.env.example` → `.env.local` and fill:

| Variable | Required | Notes |
| --- | --- | --- |
| `APP_ENV` | yes | Must be `test` for seed and `POST /api/auth/test-login` |
| `SUPABASE_URL` | yes | TEST project URL |
| `SUPABASE_ANON_KEY` | yes | Publishable / anon key (server config only — never in browser JS) |
| `SUPABASE_SERVICE_ROLE_KEY` | yes | Secret / service_role key (server only) |
| `OTP_PEPPER`, `SESSION_SECRET`, `CSRF_SECRET` | yes | Long random strings |

Never hard-code or log these values. Keys are read only from the environment via `api/_lib/env.js`.

## 2. Run migrations (TEST only)

Install the CLI once (any directory):

```powershell
npm install -g supabase
```

Or use `npx` without a global install.

From the repo root (`D:\CSL 10-10`):

```powershell
# Sign in to Supabase (browser)
npx supabase login

# Link this folder to the TEST project only (Dashboard → Project Settings → General → Reference ID)
npx supabase link --project-ref YOUR_TEST_PROJECT_REF

# Apply every file under supabase/migrations/ in filename order
npx supabase db push
```

Confirm the linked project is TEST before `db push`. To check:

```powershell
npx supabase projects list
# and open supabase/.temp/project-ref if present — it must be the TEST ref
```

### Alternative: Database URL (TEST connection string only)

In Dashboard → Project Settings → Database, copy the URI (prefer session mode / direct). Put it in `.env.local` as `DATABASE_URL` (never commit). Then:

```powershell
npx supabase db push --db-url $env:DATABASE_URL
```

Or inline (PowerShell):

```powershell
npx supabase db push --db-url "postgresql://postgres:YOUR_PASSWORD@db.YOUR_TEST_REF.supabase.co:5432/postgres"
```

Migrations are additive and ordered by filename (`20261209120000_…` through `20261209150000_…`). Re-running on another empty database uses the same folder.

## 3. Seed test users (`APP_ENV=test` only)

`SUPABASE_SERVICE_ROLE_KEY` must be the **secret** key (`sb_secret_…` or legacy `service_role` JWT). The publishable key (`sb_publishable_…`) belongs in `SUPABASE_ANON_KEY` only — using it for seed yields `permission denied for table …`.

Set `EMAIL_CONFIRM_REQUIRED=false` for TEST (true in production). Set `AUTH_REDIRECT_BASE` to the public origin used in password-reset emails.

If seed fails with `permission denied` after keys are correct, apply `scripts/sql/test-db-catchup.sql` (or migrations `…51000` / `…52000`) in Dashboard → SQL, then re-seed.

```powershell
npm run seed:test
```

The script refuses unless `APP_ENV=test`. It creates users in **Supabase Auth** (passwords stay there) plus member rows / roles. Credentials print once to `tmp/test-users.json`.

Sign in: `POST /api/auth/sign-in` with email + password.

## 4. What migrations create

Members (`users` + `display_id`), contacts, profiles, consent records/events, roles (`roles_permissions`: free_member, daily_member, expert, staff, admin), sessions, OTP challenges, prefs, commerce placeholders, MFA secrets, attribution/analytics. Every table has RLS enabled; anon has no private reads; members access only their own rows; experts see only assigned rows; staff/admin via role grants + service-role API.

**TEST database = synthetic data only.** Never import production members, real emails, or health payloads into the TEST project.
