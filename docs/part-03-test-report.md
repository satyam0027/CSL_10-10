# Part 03 test report

**Date:** 2026-12-09  
**Runner:** `node --test` (local Windows)  
**Rule:** Only items below were executed in this pass. Untested items are listed as not run.

## Suite run (automated)

Command:

```bash
node --test tests/part03-security.test.mjs tests/api/auth-otp.test.mjs tests/sessions-devices.test.mjs tests/roles-entitlements-mfa.test.mjs tests/analytics-attribution.test.mjs tests/rls/schema-guards.test.mjs tests/rls/member-isolation.test.mjs tests/admin-members.test.mjs
```

**Result:** 87 passed, 0 failed.

### OTP limits — tested

| Check | Result | Where |
|---|---|---|
| IP rate limit on request-code | Pass | `part03-security`, `auth-otp` |
| Account rate limit on verify-code | Pass | `part03-security` |
| Resend cooldown 60s | Pass | `auth-otp` |
| Max 5 wrong OTP attempts | Pass | `part03-security`, `auth-otp` |
| OTP stored hashed (no plaintext pack) | Pass | `auth-otp` |

### Other-member access — tested

| Check | Result | Where |
|---|---|---|
| Distinct sessions for two members | Pass | `part03-security` |
| RLS: member A cannot SELECT member B rows (users, contacts, profiles, sessions, prefs, consents, roles, progress, assessments, appointments, entitlements, orders, privacy, audit) | Pass | `rls/member-isolation` (PGlite) |
| `otp_challenges` deny-by-default for authenticated | Pass | `rls/member-isolation` |

### Role access — tested

| Check | Result | Where |
|---|---|---|
| Member cannot `admin:console` | Pass | `roles-entitlements-mfa`, `part03-security` |
| Support cannot `admin:members_export`; privacy can | Pass | `part03-security`, `admin-members` |
| MFA required for elevated `requirePermission` | Pass | `roles-entitlements-mfa` |
| Staff short session TTL | Pass | `sessions-devices`, `roles-entitlements-mfa` |

### Expired entitlement — tested

| Check | Result | Where |
|---|---|---|
| Expired entitlement inactive | Pass | `part03-security`, `roles-entitlements-mfa` |
| Other product entitlement remains | Pass | both |
| Publish without legal entity blocked | Pass | `roles-entitlements-mfa` |
| Order entitlement requires `purchase_reference` | Pass | `roles-entitlements-mfa` |

### Logout-all — tested

| Check | Result | Where |
|---|---|---|
| logout-all revokes all sessions immediately | Pass | `part03-security`, `auth-otp`, `sessions-devices` |
| logout revokes current session | Pass | `sessions-devices`, `auth-otp` |

### Security posture checks — tested (static / unit)

| Check | Result | Where |
|---|---|---|
| HSTS + nosniff + frame deny in `vercel.json` | Pass | `part03-security` |
| API `no-store` header source in vercel + `json()` | Pass | `part03-security` / code review in tests |
| TOTP AES encrypt/decrypt | Pass | `part03-security` |
| No `SUPABASE_SERVICE_ROLE_KEY` in client `auth-api.js` | Pass | `part03-security` |
| Client sends `x-csl-device-id` | Pass | `part03-security` |
| SW denies `/api`, `/app/account`, `/app/admin` | Pass | `part03-security` |
| Schema guards (RLS force, MFA table, analytics PII CHECKs) | Pass | `rls/schema-guards` |
| Attribution channels + GA allow-list + consultation pages omit GTM | Pass | `analytics-attribution` |
| Admin members totals/search/suspend/export permissions | Pass | `admin-members` |

### Backup restore drill — tested

| Check | Result | Where |
|---|---|---|
| Logical subset dump → restore in PGlite | Pass | `node scripts/test-backup-restore.mjs` (verified `CSL-M-009999`) |

## Explicitly not tested in this pass

- Live production HTTPS redirect / HSTS from a public URL (declared in `vercel.json`; edge behaviour not probed)
- Multi-instance distributed rate-limit store (in-memory limiter only)
- Browser bfcache Back-button UI with a real browser automation run (`session-guard.js` present; no Playwright/Puppeteer pass here)
- Two physical phones / OS multi-user profiles
- Live Supabase PITR restore
- Load / penetration testing
- Payment / purchase events (reserved)
- Real Resend OTP delivery in production

## Controls present (verified in code + unit/static tests above)

- HTTPS expectation via host + `Strict-Transport-Security` header config
- Security headers on API responses and edge config
- Rate limits: OTP IP/account, verify account, general API limiter on MFA/admin/analytics
- Sensitive TOTP field encryption; OTP/session hashing; secrets in env only
- Service worker never caches `/api` or private `/app` routes
- Logout sets `Clear-Site-Data: "cache"`; client clears member sessionStorage keys; private pages load `session-guard.js`
- Device id in `sessionStorage` + server `device_key` binding so sessions stay member-scoped on a shared phone browser profile
