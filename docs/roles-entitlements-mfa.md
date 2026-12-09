# Roles, entitlements, and MFA

Enforcement lives in the API (`authorize`, `access`, entitlement helpers) and Postgres RLS. Hiding a button is not security.

## Roles (architecture access tables)

Every signed-in person is a `users` row (Member). Elevated work uses `roles_permissions`:

| Role | Surfaces | Notes |
|---|---|---|
| Visitor | Public site | No session |
| Member | `/app/*`, account | Own data only |
| Expert | Expert workspace | Assigned appointments; consented fields only |
| Instructor | Academy tools | Assigned courses / enrolment progress |
| Admin | Console | Scoped by `admin_sub_role` |

Admin sub-roles: `owner`, `content`, `support`, `scheduling`, `finance`, `privacy`, `expert_ops`.

API checks use `api/_lib/roles.js` + `api/_lib/authorize.js` (`requirePermission` / `requireRole`). RLS keeps deny-by-default; members may `SELECT` only their own role grants and entitlements.

## MFA (mandatory for staff and experts)

Roles `expert`, `instructor`, and `admin` require TOTP MFA and **staff** session TTL (`AUTH_STAFF_SESSION_HOURS`, default 8).

1. OTP login creates a short staff session with `mfa_verified_at` unset.
2. Response flags `mfa_enrollment_required` or `mfa_required`.
3. `POST /api/auth/mfa` with `action=enroll_start` → `enroll_confirm` (first time) or `action=verify`.
4. Elevated APIs call `requirePermission` / `requireMfaIfNeeded` and return `403 mfa_required` until verified.

Secrets are stored encrypted in `mfa_totp_secrets` (service role only; no authenticated RLS policies).

## Entitlements (per product, not free/premium)

`product_entitlements` rows carry:

- `product_id`, `user_id` (member)
- `starts_at`, `ends_at`
- `status`: `active` | `expired` | `revoked`
- `purchase_reference` (required for `order` / `subscription` sources)
- `usage_limit` / `usage_count`

Access for paid catalogue items is built only from **server-verified** entitlement rows (`buildMemberAccessContext`). Client payment success pages never grant access. Expiry or revoke removes **only that product benefit**; free library and other purchases stay.

## Legal entity gating

Each product/service maps to a configurable legal entity:

- `products.legal_entity_id` — required before `is_published` (DB trigger + store guard).
- `service_entity_mapping` — service codes → entity.

A product without an entity is inactive (`product_inactive_until_legal_entity`).

## Staging test accounts

```bash
# With staging Supabase credentials in the environment:
node scripts/seed-staging-accounts.mjs
```

Creates (idempotent):

| Key | Default email | Roles |
|---|---|---|
| member | `staging.member@curesoullife.test` | member only |
| expert | `staging.expert@curesoullife.test` | expert |
| admin | `staging.admin@curesoullife.test` | admin + owner |

Override with `STAGING_MEMBER_EMAIL`, `STAGING_EXPERT_EMAIL`, `STAGING_ADMIN_EMAIL`.

## Admin members console

Protected route: `/app/admin/members/` · API: `/api/admin/members`.

| Capability | Permission | Notes |
|---|---|---|
| Totals + search + suspend/restore | `admin:members` (support, privacy, or owner) + MFA | Totals: members, verified, active, paid from live data |
| Member export | `admin:members_export` (privacy or owner) + MFA | Audit `members_export`. No health/assessment fields |
| Marketing export | same export permission | Only consented channel; audit `marketing_export`; no health data |

Search filters: name, Member ID, verified contact, created date range, country, registration source, status, product SKU.
