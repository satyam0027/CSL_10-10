# Part 08 known issues

Updated 26 December 2026 at Step 3, branch `feature/part-8-experts` (not pushed). These items are accepted as open. Do not treat them as closed.

The list is in four groups: fix before launch, decide with Sarvesh, later steps of Part 8, and technical notes.

## 1. Fix before launch

- **Apply and verify the Step 3 migration on csl-test.** The five Step 1 files (`supabase/migrations/20261224100000` to `20261224100400`) are applied on csl-test and must not be edited. The new file `supabase/migrations/20261226100000_part08_book_free_with_records.sql` is **not applied**. Until it is applied, a free booking on csl-test cannot save the consent and the pre-session form in the same transaction, and the member booking route will fail when it calls that function. Show the file for review before applying. Apply to csl-test only.
- **Remove all Part 8 test data before production.**
  - The three test experts: `zz-yoga-expert`, `zz-ayurveda-educator`, `zz-ayurveda-doctor`. Remove them with their credentials, services (`zz-*` service codes) and availability rules.
  - Their member accounts: `test.expert.yoga@`, `test.expert.ayurveda@` and `test.expert.doctor@curesoullife.test`, including their expert role grants.
  - The legal entity `zz-test-entity` ("zz Test Entity (TEST)").
  - Any expert, service, block or legal entity whose name starts with `zz` that was made by hand in the admin screen.
  - Any appointment, consent, intake row or notification created while testing free booking.
  - The test fee (₹499, stored as 49900 paise) is marked approved only on these `zz` rows. The service summary says "Fee approved for testing only; not a real price". No real fee has been approved.
- **Keep `--experts` out of production.** It refuses unless `APP_ENV=test`, the environment is not production, and `SUPABASE_URL` is exactly `<ref>.supabase.co` for the csl-test ref given with `--expect-ref=<ref>` or `CSL_TEST_SUPABASE_REF`. Production must never have `APP_ENV=test`. Test experts appear on the member Experts list only when `APP_ENV=test`.
- **Two-step sign-in for the test experts is not pre-enrolled**, the same as the existing staff seeds. Each test expert sets up an authenticator at first sign-in. `tmp/test-users.json` records this. If pre-enrolled test secrets are wanted, that is a seed change to ask for.
- **Browser, phone and screen-reader checks.** `/app/admin/experts/` and the Step 3 member pages (`/app/experts/`, `/app/experts/book/`, `/app/appointments/`, `/app/appointments/detail/`) were checked from the files and automated tests only. They need a pass in a real browser, on a phone at 320px and with a screen reader, after the Step 3 migration is applied.
- **DRAFT COPY waiting for Sarvesh's and legal approval.** Everything on the admin experts screen, the booking form, the emergency notice, the confirmation notice and the My Appointments pages is marked DRAFT COPY. New Step 3 lines are listed in `app/i18n/HI-REVIEW.md`. The lines that most need review:
  - "This is not an emergency service. In an emergency, contact local emergency services. In India, call 112."
  - "I accept the booking terms (draft)."
  - "Paid booking opens soon."
  - "Rescheduling and cancellation are coming soon."
  - The in-app confirmation: "Appointment confirmed" / "Your appointment is confirmed for DATE TIME." The existing notification filter replaces any text that contains the word "session", so the notice uses "appointment".
  - The refusal messages for a taken time, a used free session, a full free day, and a missing consent.
  - "Medical consultation: OFF. Needs legal sign-off and a verified practitioner."
  - "No automatic deletion."
- **Service worker stamp.** Step 3 changed files in the service worker SHELL list (`js/auth-api.js`, `app/css/app.css`, `app/i18n/en.json`, `app/i18n/hi.json`). `npm run stamp` must be run and `app/sw.js` committed before any push.

## 2. Decide with Sarvesh

- **Who holds the new admin sub-roles.** `admin:expert_ops`, `admin:scheduling` and `admin:owner` are permissions on existing admin sub-roles; no new role was added. The owner assigns them in the existing Roles screen. "Marketing" has no separate role today; the tests treat the content admin and plain staff as marketing and both are refused.
- **An account that holds the expert role loses every admin and staff permission**, even if it is also an owner. The brief asked for this ("nobody with an expert role may use any admin route"). It applies to all admin screens, not only Experts. Someone who is both an owner and an expert therefore needs two separate accounts.
- **A change to an approved fee withdraws the approval** and takes a paid service off sale until the owner approves the new fee.
- **Editing a verified credential sends it back to pending** and hides it from the profile until it is verified again. Rejecting a verified registration removes the registered-practitioner flag.
- **The slug is locked once the expert is active**, so the public address `/expert-guidance/<slug>/` cannot change under members' bookmarks.
- **Calendar blocks start as "requested"** and need approving by someone with `admin:scheduling`. The booking functions treat requested and approved blocks as busy, so a requested block already stops new bookings.
- **A block never cancels appointments.** It returns the count of overlapping confirmed appointments as a warning. Staff contact those members by hand until the rescheduling step is built.
- **Free-session grants.** An admin can grant another free session in the database design, but Step 3 has no member or admin screen for that grant.

## 3. Later steps of Part 8

- Public pages `/expert-guidance/` and `/expert-guidance/<slug>/`, plus links from the existing `/guidance/*` pages.
- Paid hold and Razorpay test checkout, confirmation on verified payment. Step 3 shows a paid service with "Paid booking opens soon" and no booking button.
- Optional check-in sharing, and meeting-link editing by the expert. A meeting link is shown to the member only when one already exists and it is an https Google Meet or Zoom address.
- Expert desk at `/app/expert/`: own appointments, private notes, member summary, follow-up and shared resources.
- Rescheduling, cancellation, manual refund recording, reminders (10-minute cron, Resend), feedback (rating plus fixed reasons). Step 3 sends the in-app confirmation only. No email is sent.
- Expert performance analytics and the aggregate-only management view.
- Expert photo and credential evidence upload to the private Storage bucket.
- A separate, audited path for the medical switch and the legal sign-off. Medical services stay hidden and unbookable while the switch is off.

## 4. Technical notes

- **One transaction.** PostgREST calls are separate transactions, so Step 3 adds `appointment_book_free_with_records`. It calls the unchanged Step 1 `appointment_book_free`, then writes both consents and the intake row. If either write fails, the booking rolls back. A repeated request key returns the same booking and does not write a second consent or form.
- **Slot grid.** The member slot list uses the same rule as `appointment_slot_fits_availability`: local start seconds are 0, and the start is the rule start plus a whole number of (duration + buffer) steps. Busy time comes from `appointment_expert_busy` (active bookings, including holds that have not passed, plus requested and approved calendar blocks). A hold that has passed is free.
- **Time zones.** Slot times are returned in UTC, in the expert's zone, and in the member's zone. The member zone is the profile time zone when it is a valid IANA name, otherwise the browser zone after the same check. An unknown zone is refused.
- **Overlap count.** The block warning counts appointments with status `confirmed`, or the legacy `scheduled`, whose scheduled start and end overlap the block. It reads appointment ids only. It does not include the service buffer that the booking rule adds around each appointment, and it does not count unexpired holds. It scans up to 1000 rows.
- **Block times** are typed in the expert's time zone and converted to UTC on the server (daylight saving handled through the built-in time zone data). The list shows UTC.
- **Stale edits.** Edits from the screen send the record's last `updated_at`. If someone else changed the record meanwhile, the server answers "stale" and the screen reloads the latest version.
- **No pagination** on the expert list. That is fine for a handful of experts; revisit past about 200.
- **What the memory store does and does not prove.** HTTP tests use the in-memory store, which copies the booking outcomes needed for those tests. The database grid, the one-transaction booking function, consent rows and the exclusion rule are proved in PGlite. The memory store does not apply admin free-session grants.
- **Member pages use query strings** (`?service=` and `?id=`), so Step 3 adds no new rewrite. `/api/member/experts` and `/api/member/appointments` are one path segment inside the existing member catch-all. The function count stays 9.
