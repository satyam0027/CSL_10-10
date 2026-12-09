# Incident response (Part 03)

Operational guide for security or availability incidents affecting CureSoulLife auth, member data, or `/api`.

## Severity

| Level | Examples | Initial response |
|---|---|---|
| Sev-1 | Confirmed data exposure; mass session compromise; production auth down | Page owner, revoke sessions, rotate secrets, preserve logs |
| Sev-2 | Elevated error rate; OTP delivery outage; single-account compromise | Contain, notify affected members if needed, fix forward |
| Sev-3 | Soft rate-limit abuse; failed MFA for one staff user | Monitor, tighten limits, reset MFA via owner |

## First 30 minutes

1. **Stop the bleed** — Disable compromised API keys in the host env (Supabase service role, `SESSION_SECRET`, `OTP_PEPPER`, `CSRF_SECRET`, Resend). Prefer rotate over reuse.
2. **Revoke sessions** — For a known member: staff with support/privacy uses logout-all or suspend. For mass event: rotate `SESSION_SECRET` (invalidates all hashed session tokens) and redeploy.
3. **Preserve evidence** — Export recent `audit_logs` rows (no OTP/email in details by design). Capture edge request IDs from the host.
4. **Do not** paste OTPs, tokens, or raw contacts into tickets, chat, or analytics.

## Account compromise

1. Suspend the account (`admin:members` suspend) — revokes sessions.
2. Verify identity out of band (see `docs/account-recovery.md`).
3. Restore only after OTP re-auth on a trusted device; require MFA for staff/expert.
4. Audit: confirm `member_suspended` / `member_restored` / `mfa_verified` rows.

## Secret leak

| Secret | Action |
|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` | Rotate in Supabase; update host env; redeploy |
| `SESSION_SECRET` | Rotate; all sessions end; members sign in again |
| `OTP_PEPPER` | Rotate; outstanding OTP challenges fail; request new codes |
| `CSRF_SECRET` | Rotate; clients refresh CSRF cookie |
| `RESEND_API_KEY` | Rotate at Resend; update env |

Secrets are server-only (`.env` / host env). Never commit real values; never put them in client JS.

## Abuse / OTP flooding

- IP and account rate limits apply to request-code and verify-code.
- Challenge max attempts: 5; resend cooldown: 60s.
- If abuse continues: tighten limiter env defaults, block abusive IPs at the edge, keep delivery in `stub_fail` off production.

## Privacy / export incident

- Marketing or member exports require `admin:members_export` and write audit rows.
- If an export was broader than authorised: delete distributed files, notify privacy owner, review `members_export` / `marketing_export` audit entries.

## Communications

- Member-facing: facts only; no speculation; no invented medical or legal claims.
- Internal: severity, systems touched, secrets rotated (yes/no), member impact count (not lists of emails in chat).

## After-action

1. Timeline and root cause (brief).
2. Gaps fixed (headers, limits, RLS, process).
3. Update this doc if a new playbook step was needed.
