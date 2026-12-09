# Backup and restore

## What to protect

| Asset | Location | Notes |
|---|---|---|
| Postgres (members, sessions hashes, entitlements, audit) | Supabase project | Primary source of truth |
| Migrations | `supabase/migrations/` | Versioned in git |
| Secrets | Host environment only | Not in backups of git |
| Static site | Git + host | No member PII in HTML |

OTP plaintext is never stored. Session tokens are hashed. TOTP secrets are AES-GCM encrypted at rest (`secret_encrypted`).

## Production backup (Supabase)

1. Enable **Point-in-Time Recovery (PITR)** on the production Supabase project (dashboard → Database → Backups).
2. Keep at least one daily logical backup if PITR retention is shorter than policy requires:
   ```bash
   # Example — run from a locked-down operator machine with DB URL in env only:
   pg_dump "$DATABASE_URL" --format=custom --no-owner --file="csl-$(date -u +%Y%m%d).dump"
   ```
3. Store dumps encrypted at rest; never email dumps; never commit them.

## Restore (production)

1. Declare incident severity if member-facing downtime is expected (`docs/incident-response.md`).
2. Prefer PITR to a timestamp **before** the bad write.
3. Or restore a `pg_dump` into a **new** database, verify row counts and a sample member, then cut over DNS/env.
4. After restore: rotate `SESSION_SECRET` if session theft was in scope; ask members to sign in again.
5. Confirm RLS is still enabled (`FORCE ROW LEVEL SECURITY` on member tables).

## Restore drill (tested)

A logical subset backup → restore was executed locally on **2026-12-09**:

```bash
node scripts/test-backup-restore.mjs
```

**Result:** `ok: true` — restored member profile `CSL-M-009999` / display name `Backup Smoke` verified in a fresh PGlite database after applying migrations + dump (`tmp/backup-smoke.sql`).

This proves the documented smoke path. It is **not** a full production `pg_dump` of live data.

## What was not tested here

- Live Supabase PITR against production
- Cross-region dump transfer
- Partial table restore under load
