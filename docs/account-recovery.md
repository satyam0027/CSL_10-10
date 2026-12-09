# Account recovery — lost email access

Documentation only. Describes the **support process** when a member can no longer receive one-time codes at their verified email. It does not invent a self-serve “recover by name” path and does not weaken identity checks.

Related: `/app/account/` privacy controls, `/api/auth/*`, `audit_logs`, draft Privacy Policy (pending legal approval).

---

## 1. Principles

1. **Email is the verified channel**, not a Member ID substitute. Member ID (`CSL-M-######`) is display-only and is never enough alone to take over an account.
2. **No merge on name or unverified contact.** Support never links accounts because two people share a display name.
3. **OTP to the old mailbox is preferred** when any access remains. Lost-email recovery is the exception path.
4. **Every recovery step is audited** (`audit_logs`) without storing OTPs, raw session tokens, full email bodies, or health data in `details`.
5. **Staff sessions stay short.** Recovery tools used by support run under staff accounts with short session TTL (see `AUTH_STAFF_SESSION_HOURS`).

---

## 2. When this process applies

Use this process only when:

- the member cannot receive OTP / service mail at the verified address, **and**
- changing email via the in-product flow (old + new OTP after recent re-auth) is impossible.

Do **not** use this process for:

- forgotten “password” (CureSoulLife uses email OTP, not passwords)
- suspended or closed accounts (follow suspension / deletion policy first)
- requests that ask support to skip identity checks

---

## 3. Identity checks (required)

Support must collect and record (in the ticket / case system, not in marketing tools):

| Check | Requirement |
| --- | --- |
| Member ID | Exact `CSL-M-######` from the member |
| Full name on account | Matches `display_name` on the member profile |
| Approximate account created date | Aligns with `users.created_at` |
| Recent activity | Last login window or a practice/programme the member used, if any exist |
| Previous contact channel | Last verified email domain or prior support thread, if available |
| Declaration | Member confirms they no longer control the old mailbox and that the new address is theirs |

Optional stronger checks when risk is higher (paid purchases, open appointments, staff-flagged risk):

- last four digits / approximate amount of a prior invoice (never full card data — none are stored)
- copy of a prior CureSoulLife receipt the member already has
- video or voice callback arranged by support (consent noted; call recording only if a separate call-recording consent exists)

If checks fail or conflict: **do not change the email**. Ask for more evidence or escalate to privacy/owner.

---

## 4. Support workflow

1. **Open a recovery case** linked to the Member ID (internal UUID in systems of record; Member ID in member-facing mail).
2. **Write audit event** `account_recovery_started` with actor (staff user id), subject (member user id), resource type `account_recovery`. No email plaintext in `details`.
3. **Complete identity checks** (§3). Write `account_recovery_identity_checked` (pass/fail flag only).
4. On pass: **place a temporary hold** if needed (support may suspend login challenges until the change completes — owner policy).
5. **Collect the new email.** Send a verification OTP **only** to the new address using purpose `verify_contact` / recovery tooling. Do not mark the new address verified until the OTP succeeds.
6. After new-address OTP success: **replace the primary verified email** with the same server rules as in-product email change (unique per channel; no duplicate accounts).
7. **Revoke all sessions** for that member (`logout-all` semantics) so the next request is blocked even if an old cookie has not reached `expires_at`.
8. **Notify both addresses** where possible: new address confirms the change; old address gets a notice if the mailbox still accepts mail (“If this was not you, contact support”). Do not include OTPs in notices.
9. Write audit events: `account_recovery_email_replaced`, `account_recovery_sessions_revoked`, `account_recovery_completed`.
10. Ask the member to sign in on each device with OTP (new device and post-recovery always require OTP).

---

## 5. What support must not do

- Reset access from Member ID alone
- Accept an unverified phone number or social profile as sufficient proof
- Email or chat a long-lived session token
- Promise instant erasure of invoices, tax, legal or medical records as part of recovery
- Use marketing or WhatsApp preference channels as the recovery proof channel

---

## 6. Product behaviour this process relies on

| Behaviour | Implementation note |
| --- | --- |
| Persistent member session | Suggested **60 days** with **sliding renewal** on use (`AUTH_SESSION_DAYS`). Confirm with the client if a different window is required. |
| New device | Device fingerprint on the session; mismatch requires OTP sign-in again |
| Expiry | Expired session → OTP |
| Sensitive changes | Recent OTP re-auth (`AUTH_REAUTH_MINUTES`) before email change |
| Email change (when old inbox works) | Verify old + new OTP after re-auth (`/api/member/email`) |
| Logout / logout all | Sets `revoked_at` immediately so the **next** request fails even if `expires_at` is still in the future |
| Staff sessions | `session_kind = staff`, short TTL (`AUTH_STAFF_SESSION_HOURS`) |

---

## 7. Audit log expectations

`audit_logs.action` values for recovery (additive; exact codes may be extended):

- `account_recovery_started`
- `account_recovery_identity_checked`
- `account_recovery_email_replaced`
- `account_recovery_sessions_revoked`
- `account_recovery_completed`
- `account_recovery_rejected`

`details` may include booleans and opaque case ids only — **never** OTP, session token, full email, phone, or health payloads.

---

## 8. Member-facing wording (support)

> We can help restore access if you no longer use your old email. We will ask for your Member ID and a few details that only the account holder should know. We will verify a new email with a one-time code. After the change, you will need to sign in again on each device. We will not ask for card numbers, bank passwords or medical records for this process.

---

## 9. Open confirmation

- **Member session length:** implemented default **60 days** with sliding renewal. **Confirm with the client** before production freeze if they prefer 30/90 days or a non-sliding absolute expiry.
