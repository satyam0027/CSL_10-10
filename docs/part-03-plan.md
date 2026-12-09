# Part 03 plan — auth, session, member identity

**Status:** Planning only. No implementation in this document.  
**Rules:** `.cursor/rules/csl-part-03.mdc`  
**Context:** Part 02 delivered the vanilla `/app/` shell, shared `return` path helpers, PWA, and Coming Soon auth placeholders. Architecture target is in `docs/architecture.md`. Existing server surface is `api/enquiry.js` (FormSubmit). No Supabase folder, no root `package.json` for product code yet.

**Part 03 in / out of scope (from rules)**

| In scope | Out of scope (explicit) |
| --- | --- |
| Join Free / Login session | Payments |
| Member row + profile prefs | Bookings / appointments |
| Consent for account basics | Assessment logic / check-in scoring |
| Server `/api` + RLS | LMS / courses / enrolments |
| CSRF, no-store, env secrets | Client Supabase keys or private data in `localStorage` |

Pages stay vanilla HTML/CSS/JS. `package.json` only for `/api` and tests.

---

## 1. Current baseline

| Area | Today |
| --- | --- |
| Public auth pages | `/login/`, `/register/` — Coming Soon, enquiry CTAs, shared `js/auth-return.js` |
| App auth pages | `/app/login/`, `/app/register/` — placeholders; same return-path module |
| Return path | Query `return=`; allow-listed internal paths; fallback `/app/` |
| Member shell | `/app/*` templates; UI language in `localStorage` only (`csl-app-lang`); no personal cache |
| API | `/api/enquiry` → FormSubmit; rate limit in-memory; no auth |
| Database | None in repo; no `supabase/migrations` |
| Hosting | `vercel.json` exists (`/app` redirect, SW headers, noindex for `/app`) |

---

## 2. Files to add (proposed)

No renames of existing public URLs. Additive only.

### 2.1 Server / API

| Path | Role |
| --- | --- |
| `package.json` | Dependencies and scripts **only** for `/api` and tests |
| `package-lock.json` | Lockfile for the above |
| `.env.example` | Named secrets (no real values): Supabase URL/service role, session/CSRF secrets, mail/OTP provider keys |
| `api/_lib/env.js` | Read and validate required env vars server-side |
| `api/_lib/supabase.js` | Server-only Supabase client (service role or user-scoped via session — never exposed to browser) |
| `api/_lib/session.js` | Create/read/destroy httpOnly session; bind `member_id` from session only |
| `api/_lib/csrf.js` | Issue and verify CSRF tokens for state-changing requests |
| `api/_lib/rate-limit.js` | Shared limiter (replace/extend enquiry in-memory map for multi-instance later) |
| `api/_lib/errors.js` | Safe JSON errors; no OTP/token/contact/health in logs |
| `api/_lib/audit.js` | Write `audit_events` without logging secrets |
| `api/csrf.js` | `GET` — issue CSRF cookie/header pair for forms |
| `api/auth/register/start.js` | Start Join Free (email / channel); create pending credential challenge |
| `api/auth/register/verify.js` | Verify OTP/link; create `members` + session |
| `api/auth/login/start.js` | Start login challenge |
| `api/auth/login/verify.js` | Verify challenge; create session |
| `api/auth/logout.js` | Destroy session |
| `api/auth/session.js` | `GET` — public-safe session summary (`signed_in`, display fields allowed); `Cache-Control: no-store` |
| `api/member/me.js` | `GET`/`PATCH` — own profile prefs (locale placeholders); identity from session |
| `api/member/consents.js` | `GET`/`POST` — own `account_basic` (and listed purposes when approved) |
| Keep `api/enquiry.js` | Unchanged delivery behaviour unless CSRF/rate-limit shared helpers are adopted carefully |

Exact Vercel function filenames may use `api/auth/...` folder layout as supported by the host; the route table in §3 is normative.

### 2.2 Database

| Path | Role |
| --- | --- |
| `supabase/migrations/YYYYMMDDHHMMSS_part03_members_auth.sql` | Additive: members, credentials, profiles, consents, auth challenges, audit, RLS |
| `supabase/config.toml` (optional) | Local Supabase project config if used for dev |

### 2.3 Tests

| Path | Role |
| --- | --- |
| `tests/api/auth-session.test.mjs` | Session cookie, no body `member_id` trust |
| `tests/api/csrf.test.mjs` | State-changing without CSRF rejected |
| `tests/api/rls-members.test.mjs` | Member A cannot read Member B (service tests / SQL policies) |
| `tests/auth-return.test.mjs` | Already exists — keep; ensure post-login redirect still uses allow-list |

### 2.4 Client (vanilla only — no secrets)

| Path | Role |
| --- | --- |
| `js/auth-api.js` | `fetch('/api/...')` helpers; CSRF header; no tokens in `localStorage` |
| Update `login/index.html`, `register/index.html` | Real forms when ready; still no fake success without API |
| Update `/app/login/`, `/app/register/` via `scripts/render-app.mjs` | Same auth system; after success navigate to sanitized `return` |
| Update `app/js/app.js` (via render-app) | Optional: call `/api/auth/session` to toggle Sign in vs Profile chrome; **do not** store private payloads in `localStorage` |
| Update `app/sw.js` | Keep denying `/api/*`; never cache private JSON |

### 2.5 Docs / config

| Path | Role |
| --- | --- |
| `docs/part-03-plan.md` | This plan |
| Later: `docs/part-03-test-results.md` | After implementation tests |
| `vercel.json` | Merge env-agnostic headers if needed (`no-store` can also be set in API handlers) |

---

## 3. API routes (Part 03)

All browser traffic to backend goes through `/api` only. Private responses: `Cache-Control: no-store`. Mutations: CSRF required. Authorise on server; never trust `member_id` from query/body.

| Method | Route | Auth | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/csrf` | Public | Issue CSRF token for subsequent POSTs |
| `POST` | `/api/auth/register/start` | Public + CSRF + rate limit | Start Join Free (send OTP/magic link — provider TBD) |
| `POST` | `/api/auth/register/verify` | Public + CSRF + rate limit | Complete Join Free; create member; set session cookie |
| `POST` | `/api/auth/login/start` | Public + CSRF + rate limit | Start login challenge |
| `POST` | `/api/auth/login/verify` | Public + CSRF + rate limit | Complete login; set session cookie |
| `POST` | `/api/auth/logout` | Session + CSRF | Clear session |
| `GET` | `/api/auth/session` | Optional session | `{ signed_in, display_name?, locale? }` — no email/phone/health |
| `GET` | `/api/member/me` | Session required | Own non-sensitive profile |
| `PATCH` | `/api/member/me` | Session + CSRF | Update allowed prefs (e.g. UI locale sync server-side later) |
| `GET` | `/api/member/consents` | Session required | Own consent rows |
| `POST` | `/api/member/consents` | Session + CSRF | Grant/revoke allowed purposes |
| Existing | `/api/enquiry` | Public (current) | Keep; optional CSRF alignment in a follow-up |

**Explicitly not in Part 03**

- `/api/payments/*`, `/api/bookings/*`, `/api/assessment/*`, `/api/courses/*`, `/api/lms/*`
- Any route that accepts `member_id` as a client-supplied identifier for authorization

**Post-auth navigation:** server or client uses existing `CSLAuthReturn.sanitizeReturnPath` / `resolvePostAuthPath`; default `/app/`.

---

## 4. Tables (Part 03 migrations)

Additive SQL under `supabase/migrations`. Enable **RLS on every table**. Prefer policies: members select/update **own** rows where `member_id = auth identity mapped from session`; service role only on server.

### 4.1 Create in Part 03

| Table | Purpose | Notes |
| --- | --- | --- |
| `members` | `member_id` PK, status, display_name, created_at, closed_at | Created only after successful Join Free verify |
| `credentials` | `member_id`, provider, subject/email hash or verified email, metadata | No plaintext passwords in logs; prefer OTP/passwordless if chosen |
| `member_profiles` | `member_id`, locale, timezone, country (nullable Coming Soon fields) | Non-sensitive prefs only |
| `consent_records` | `member_id`, purpose, version, granted_at, revoked_at | At minimum `account_basic`; align with draft Privacy when approved |
| `auth_challenges` | Pending OTP/magic-link challenges | Store hash of secret only; short TTL; rate-limited |
| `audit_events` | actor, subject, action, resource, created_at | No OTP/token/contact/health payloads in `details` |

### 4.2 Map session → member

| Approach (choose in open questions) | Implication |
| --- | --- |
| Supabase Auth user id ↔ `credentials` / `members` | Server resolves session → `member_id`; APIs never take `member_id` from client |
| Custom httpOnly session cookie storing only opaque session id | Session store table or signed cookie with server-side lookup |

Recommended for rules compliance: **opaque server session** (or Supabase Auth cookie verified only on server) → lookup `member_id`. Browser never receives service-role key.

### 4.3 Defer (architecture lists them; Part 03 rules forbid product logic)

Do **not** create or wire in Part 03 unless a later part revises scope:

- `assessment_*`, `practice_plays` / playback APIs, `courses` / `enrolments`, `appointments*`, `payment_*`, `subscriptions*`, admin consoles, expert workspaces

Catalogue-only tables for practices/courses can wait until a content/LMS part — not Part 03.

---

## 5. Security risks

| Risk | Mitigation in Part 03 design |
| --- | --- |
| Client-side Supabase anon key used for private tables | Forbidden; browser calls `/api` only |
| Trusting `member_id` in URL/body | Forbidden; identity from session only |
| OTP / magic link / tokens in logs or analytics | Never log; GA stays label-only |
| CSRF on register/login/logout/profile | CSRF on all state-changing routes |
| Session fixation / XSS stealing tokens | httpOnly Secure SameSite cookies; no auth tokens in `localStorage` |
| Caching private JSON in SW/CDN | SW already skips `/api`; handlers send `Cache-Control: no-store` |
| RLS disabled “for speed” | RLS on every table; service role only in server env |
| Hiding Sign in / Install as “security” | UI is convenience only; APIs enforce auth |
| Rate-limit bypass on serverless | Shared store (Upstash/Redis/Supabase) for auth + enquiry; document single-node limit of current enquiry map |
| Enumeration via login/register responses | Constant-time style messages; generic errors |
| Open redirect after login | Reuse allow-listed `return` sanitizer |
| PII in `audit_events.details` | Structured action codes only |
| Scope creep into payments/bookings/assessment/LMS | Reject in review against Part 03 rules |
| Draft Privacy Policy vs real account processing | Legal approval gate before broad production Join Free |

---

## 6. Open questions

1. **Auth factor:** Email OTP, magic link, password, or passkey-first? (Affects `credentials` / `auth_challenges` and mail provider.)
2. **Identity provider:** Supabase Auth vs custom OTP on Supabase DB only?
3. **Session transport:** Supabase SSR cookies vs first-party opaque session table?
4. **Email/SMS vendor:** Who sends OTPs? Region and DPA?
5. **Join Free eligibility:** Email-only? Age gate? Geographic restriction?
6. **Consent copy versioning:** Which Privacy/Terms version string is stored until legal drafts are approved?
7. **`/my-account` vs `/app/account/`:** Keep both URLs; which is canonical after login?
8. **Public `/login` and `/register` vs `/app/*` only:** Confirm single HTML forms posting to the same `/api/auth/*` (planned yes).
9. **Session UX on `/app/`:** Soft-optional browse vs hard redirect to login for all `/app/*`?
10. **Linking enquiries:** After login, attach past Notify Me email to `member_id` or leave FormSubmit-only?
11. **Multi-device session revoke:** In Part 03 or later?
12. **Hosting secrets:** Vercel env names; separate prod/preview projects?
13. **Test strategy:** Local Supabase + vitest/node:test against policies — CI required in Part 03?
14. **Hindi auth strings:** Extend `app/i18n` and/or public pages for form errors?
15. **Account recovery:** In Part 03 minimal (“resend OTP”) or explicit recovery routes later?

---

## 7. Suggested implementation order (still no code in this doc)

1. Migrations + RLS for §4.1 tables  
2. Session + CSRF libraries and `/api/csrf`, `/api/auth/session`  
3. Register/login start/verify + logout  
4. Wire vanilla forms on public + app auth pages; honour `return`  
5. `/api/member/me` + consents  
6. Tests for CSRF, session binding, RLS isolation  
7. Part 03 test results doc  

---

## 8. Success criteria (for a later Part 03 build)

- Visitor can Join Free and Login without client secrets.  
- `member_id` never accepted from the client for authorization.  
- Private `/api` responses are `no-store`; mutations require CSRF.  
- RLS enabled on all new tables.  
- No payments, bookings, assessment logic, or LMS shipped.  
- Existing URLs preserved; enquiry flow still works.  

---

*Plan only. Implementation requires a separate build step and owner decisions on the open questions above.*
