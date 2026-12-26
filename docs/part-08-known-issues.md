# Part 08 known issues

Started 24 December 2026 at Step 2, branch `feature/part-8-experts` (not pushed). These items are accepted as open. Do not treat them as closed.

The list is in four groups: fix before launch, decide with Sarvesh, later steps of Part 8, and technical notes.

## 1. Fix before launch

- **Apply and verify the Part 8 migrations on csl-test.** The five Step 1 files (`supabase/migrations/20261224100000` to `20261224100400`) and `supabase/verify/part08_step1_verify_combined.sql` have run only in PGlite inside the tests. Nothing in Part 8 has run against Supabase. The admin experts screen and `--experts` seed need these tables. Until the migrations are applied, the screen answers with a server error and the seed stops with "Part 8 tables are missing".
- **Remove all Part 8 test data before production.**
  - The three test experts: `zz-yoga-expert`, `zz-ayurveda-educator`, `zz-ayurveda-doctor`. Remove them with their credentials, services (`zz-*` service codes) and availability rules.
  - Their member accounts: `test.expert.yoga@`, `test.expert.ayurveda@` and `test.expert.doctor@curesoullife.test`, including their expert role grants.
  - The legal entity `zz-test-entity` ("zz Test Entity (TEST)").
  - Any expert, service, block or legal entity whose name starts with `zz` that was made by hand in the admin screen.
  - The test fee (₹499, stored as 49900 paise) is marked approved only on these `zz` rows. The service summary says "Fee approved for testing only; not a real price". No real fee has been approved.
- **Keep `--experts` out of production.** It refuses unless `APP_ENV=test`, the environment is not production, and `SUPABASE_URL` is exactly `<ref>.supabase.co` for the csl-test ref given with `--expect-ref=<ref>` or `CSL_TEST_SUPABASE_REF`. Production must never have `APP_ENV=test`.
- **Two-step sign-in for the test experts is not pre-enrolled**, the same as the existing staff seeds. Each test expert sets up an authenticator at first sign-in. `tmp/test-users.json` records this. If pre-enrolled test secrets are wanted, that is a seed change to ask for.
- **Browser, phone and screen-reader checks.** `/app/admin/experts/` was tested with a fake DOM built from the real HTML only. It needs a pass in a real browser, on a phone at 320px and with a screen reader, on csl-test after the migrations are applied.
- **DRAFT COPY waiting for Sarvesh's and legal approval.** Everything on the admin experts screen is marked DRAFT COPY. The lines that most need review:
  - "Medical consultation: OFF. Needs legal sign-off and a verified practitioner."
  - "No automatic deletion."
  - The role note: "This screen never creates accounts or grants roles. The owner grants the expert role in the existing Roles screen; the expert then sets up two-step sign-in at their next sign-in."
  - The block warning: "This block overlaps N confirmed appointments. Nothing was cancelled. Contact those members and reschedule or cancel each appointment separately."
  - The "Proposed, not approved" fee label.
  - The refusal messages for paid activation, medical services and the verifier rule.
  - The seeded service titles and summaries.
- **Service worker stamp.** `js/auth-api.js` changed in Step 2. `npm run stamp` was run and `app/sw.js` must be committed with this step before any push.

## 2. Decide with Sarvesh

- **Who holds the new admin sub-roles.** `admin:expert_ops`, `admin:scheduling` and `admin:owner` are permissions on existing admin sub-roles; no new role was added. The owner assigns them in the existing Roles screen. "Marketing" has no separate role today; the tests treat the content admin and plain staff as marketing and both are refused.
- **An account that holds the expert role loses every admin and staff permission**, even if it is also an owner. The brief asked for this ("nobody with an expert role may use any admin route"). It applies to all admin screens, not only Experts. Someone who is both an owner and an expert therefore needs two separate accounts.
- **A change to an approved fee withdraws the approval** and takes a paid service off sale until the owner approves the new fee.
- **Editing a verified credential sends it back to pending** and hides it from the profile until it is verified again. Rejecting a verified registration removes the registered-practitioner flag.
- **The slug is locked once the expert is active**, so the public address `/expert-guidance/<slug>/` cannot change under members' bookmarks.
- **Calendar blocks start as "requested"** and need approving by someone with `admin:scheduling`. The booking functions treat requested and approved blocks as busy, so a requested block already stops new bookings.
- **A block never cancels appointments.** It returns the count of overlapping confirmed appointments as a warning. Staff contact those members by hand until the rescheduling step is built.

## 3. Later steps of Part 8

- Public pages `/expert-guidance/` and `/expert-guidance/<slug>/`, plus links from the existing `/guidance/*` pages.
- Member booking: slot list from the availability rules, free booking, paid hold and Razorpay test checkout, confirmation on verified payment.
- Pre-session form and consent, optional check-in sharing, meeting links (Google Meet and Zoom over https only), My Appointments.
- Expert desk at `/app/expert/`: own appointments, private notes, member summary, follow-up and shared resources.
- Rescheduling, cancellation, manual refund recording, reminders (10-minute cron, Resend), feedback (rating plus fixed reasons).
- The emergency notice on every booking page and confirmation.
- Expert performance analytics and the aggregate-only management view.
- Expert photo and credential evidence upload to the private Storage bucket. The columns `photo_storage_key` and `evidence_storage_key` exist but are never read in Step 2.
- A separate, audited path for the medical switch and the legal sign-off. Step 2 shows both read-only on purpose; no screen or route can change them.

## 4. Technical notes

- **Overlap count.** The block warning counts appointments with status `confirmed`, or the legacy `scheduled`, whose scheduled start and end overlap the block. It reads appointment ids only. It does not include the service buffer that the booking rule adds around each appointment, and it does not count unexpired holds. It scans up to 1000 rows.
- **Block times** are typed in the expert's time zone and converted to UTC on the server (daylight saving handled through the built-in time zone data). The list shows UTC.
- **Stale edits.** Edits from the screen send the record's last `updated_at`. If someone else changed the record meanwhile, the server answers "stale" and the screen reloads the latest version.
- **No pagination** on the expert list. That is fine for a handful of experts; revisit past about 200.
- **Test harness change.** The store spy in `tests/helpers/admin-http.mjs` used to wrap every spied method as `async`. That broke synchronous methods such as `expertsAdmin()`. It now returns whatever the real method returns; async methods behave exactly as before. The `user()` helper also accepts `"admin:<sub-role>"` and a list of roles.
- **What the memory store does and does not prove.** The memory store copies the Step 1 database rules (unique slug and member, activation needs verification, practitioner flag, credential and service checks), so the HTTP tests behave like the database. The database itself is the source of truth and has only run in PGlite.
