# Part 08 approval checklist

Updated 26 December 2026 at Step 3, branch `feature/part-8-experts` (not pushed). The 30 points are the "Part 08 — Functional approval" list from the Part 8 PDF, in the same order. Point 30 originally asked for an AWS cost estimate; the stack is now Vercel and Supabase only.

**How to read the status**
- **BUILT**: done and fully shown by the files and automated tests; nothing left to check in a browser or database.
- **BUILT - NEEDS BROWSER TEST**: the code is written and the automated tests pass, but it depends on a real browser, a phone or Supabase, and none of those have been tried for this step. **The Step 3 migration has not been applied to csl-test, and no Part 8 member booking page has been opened in a real browser.**
- **PARTIAL**: some of it is built; the rest is named in the note.
- **NOT BUILT** / **NOT APPLICABLE YET**: as written.

The five Step 1 migrations are applied on csl-test. The Step 3 function `appointment_book_free_with_records` is written and runs in PGlite only. It is not applied.

**Totals:** BUILT 0 · BUILT - NEEDS BROWSER TEST 10 · PARTIAL 12 · NOT BUILT 7 · NOT APPLICABLE YET 1.

---

### 1. Both expert profile templates ready
**Status:** PARTIAL  
**Evidence:** Step 2 admin screen `/app/admin/experts/` edits the profile data: display name, title, limited-Markdown bio (HTML refused), languages en/hi, categories, time zone, slug. `tests/api/admin-experts.test.mjs`.  
**Note:** The public templates `/expert-guidance/` and `/expert-guidance/<slug>/` are not built. Photo upload is not built. The member list at `/app/experts/` shows active experts and their services.

### 2. Expert qualification verification system available
**Status:** BUILT - NEEDS BROWSER TEST  
**Evidence:**
- Credentials can be added, edited, verified and rejected.
- A registration needs its number and authority.
- The verifier cannot be the expert, for both credential checks and activation.
- An expert becomes active only with a verified, unexpired credential and a staff verifier who is not the expert.
- A credential shows on the profile only once verified, and editing a verified credential sends it back to pending.
- Every change writes an audit row.
- The database enforces the same rules (Step 1 migrations).
- The member list shows an expert only when status is active and a verified, unexpired credential exists.
- Tests: `tests/api/admin-experts.test.mjs`, `tests/admin-experts-page.test.mjs`, `tests/rls/part08-schema-guards.test.mjs`, `tests/api/member-booking.test.mjs`.

**Note:** Not opened in a real browser. Evidence file upload is not built.

### 3. Free and paid services configurable separately
**Status:** BUILT - NEEDS BROWSER TEST  
**Evidence:**
- Service add, edit, activate and deactivate.
- Fees are entered in rupees and stored as paise.
- A paid service goes on sale only with an owner-approved fee and a legal entity picked from the list (never typed).
- Changing an approved fee withdraws the approval.
- Every fee shows "Proposed, not approved" until approved.
- Durations, buffers and booking windows live in the database.
- The member list shows a price only when `fee_approved` is true. A paid service shows "Paid booking opens soon" and no booking button.
- Tests: `tests/api/admin-experts.test.mjs`, `tests/admin-experts-page.test.mjs`, `tests/api/member-booking.test.mjs`.

**Note:** Paid checkout is not built. Member pages have not been opened in a real browser.

### 4. Free initial session limit works
**Status:** BUILT - NEEDS BROWSER TEST  
**Evidence:** One free session per member per category (with one no-show rebooking) is enforced by the Step 1 booking function, tested in PGlite (`tests/rls/part08-booking.test.mjs`). The member booking route returns a plain message when the free session is already used or another free booking is still open (`tests/api/member-booking.test.mjs`). The limits are admin-editable settings.  
**Note:** The admin "grant another free session" action is not built. Not tried on csl-test, because the Step 3 migration is not applied.

### 5. Booking linked to member account
**Status:** BUILT - NEEDS BROWSER TEST  
**Evidence:** The member id comes from the signed-in session. A member id in the request body is refused. Another member's appointment id returns the same "not found" as a missing id. Tests: `tests/api/member-booking.test.mjs`, `tests/rls/part08-booking.test.mjs`.  
**Note:** Not tried on csl-test with the Step 3 function.

### 6. Expert availability calendar correct
**Status:** BUILT - NEEDS BROWSER TEST  
**Evidence:** Weekly availability rules: add, edit and remove (Step 2). The member slot list uses the same grid as `appointment_slot_fits_availability`. A start that is not on that grid is refused. Tests: `tests/rls/part08-step3-booking.test.mjs`, `tests/api/member-booking.test.mjs`.  
**Note:** Not opened in a real browser. Not run against csl-test.

### 7. Free and paid slots on one calendar
**Status:** PARTIAL  
**Evidence:** Each availability rule has a slot kind of free, paid or any. The member slot list for a free service uses free and any rules.  
**Note:** Paid slot picking is not built. The combined calendar view is not built.

### 8. No double booking
**Status:** BUILT - NEEDS BROWSER TEST  
**Evidence:** The database refuses two active bookings, including holds, for the same expert at overlapping times (Step 1 exclusion rule). Two members booking the same slot: exactly one wins, in PGlite and through the member API. A repeated request key returns the same booking. Tests: `tests/rls/part08-booking.test.mjs`, `tests/rls/part08-step3-booking.test.mjs`, `tests/api/member-booking.test.mjs`.  
**Note:** The Step 3 function is not yet on csl-test.

### 9. Payment hold and expiry work
**Status:** PARTIAL  
**Evidence:** Step 1 functions for the paid hold and hold expiry. A hold that has passed is free in the busy-time function and in the member slot list. Hold minutes are an admin setting.  
**Note:** Razorpay test checkout and the expiry run are not wired.

### 10. Paid appointment confirms only on verified payment
**Status:** PARTIAL  
**Evidence:** The Step 1 confirm-payment function covers late payments and repeated payment messages, which create exactly one booking and one order.  
**Note:** The Razorpay webhook route is not built. Step 3 refuses paid booking.

### 11. Free appointment confirms without payment
**Status:** BUILT - NEEDS BROWSER TEST  
**Evidence:** A free booking confirms at once, with no payment. The member receives an in-app notice with the date and time and no health detail. The confirmation claim is stored so the notice is created once. The Home upcoming-session card shows the confirmed booking. Tests: `tests/api/member-booking.test.mjs`, `tests/rls/part08-step3-booking.test.mjs`.  
**Note:** No email is sent in this step. Not tried on csl-test.

### 12. Pre-session form and consent work
**Status:** BUILT - NEEDS BROWSER TEST  
**Evidence:** Booking requires the booking-terms consent and the emergency-notice acknowledgement. The form asks preferred language, a short purpose (plain text, up to 300 characters), experience, and safety options from the fixed list. It does not ask for a full medical history. The booking, both consents and the form are saved in one database call. Missing consent creates nothing. Tests: `tests/rls/part08-step3-booking.test.mjs`, `tests/api/member-booking.test.mjs`, `tests/member-booking-pages.test.mjs`.  
**Note:** The new database function is not applied. The wording is DRAFT COPY.

### 13. Assessment sharing optional and authorised
**Status:** PARTIAL  
**Evidence:** The per-appointment check-in share table and audited read functions exist (Step 1). Nothing is shared by default.  
**Note:** No screen yet.

### 14. Meeting link management works
**Status:** PARTIAL  
**Evidence:** The member appointment detail shows a meeting link only when one exists, only to that member, and only for https Google Meet or Zoom.  
**Note:** No expert screen to add or change the link.

### 15. My Appointments section ready
**Status:** BUILT - NEEDS BROWSER TEST  
**Evidence:** `/app/appointments/` lists upcoming and past sessions. `/app/appointments/detail/?id=` shows the display code, status, expert, service, and the time in the member's zone and the expert's zone. Links are on the Experts page and the Profile page. Another member's id is "not found". Reschedule and cancel say "coming soon". Tests: `tests/member-booking-pages.test.mjs`, `tests/api/member-booking.test.mjs`.  
**Note:** Not opened in a real browser.

### 16. Expert dashboard shows the correct member records
**Status:** NOT BUILT  
**Evidence:** Expert store reads are filtered to the expert's own appointments (Step 1).  
**Note:** The expert desk `/app/expert/` is not built.

### 17. An expert cannot see another expert's unauthorised records
**Status:** PARTIAL  
**Evidence:**
- Step 1: row security and the store filter return nothing for another expert's appointment (`tests/rls/part08-privacy.test.mjs`).
- Step 2: an account with the expert role is refused on every admin route, even if it also holds an admin sub-role (`tests/api/admin-experts.test.mjs`).

**Note:** The expert desk is not built, so its screens have not been tested.

### 18. Session completion and follow-up work
**Status:** NOT BUILT  
**Evidence:** The follow-up table exists (Step 1).  
**Note:** No route or screen.

### 19. Free practices and learning resources can be shared
**Status:** NOT BUILT  
**Evidence:** The shared-resources table exists (Step 1).  
**Note:** No route or screen.

### 20. Rescheduling works
**Status:** NOT BUILT  
**Evidence:** The reschedule settings exist and are admin-editable (Step 2). The member detail page says rescheduling is coming soon.  
**Note:** No reschedule flow.

### 21. Cancellation and refund workflow ready
**Status:** NOT BUILT  
**Evidence:** The refund record table exists (Step 1). Refunds will be made by hand in the Razorpay dashboard and recorded in the app. The member detail page says cancellation is coming soon.  
**Note:** No route or screen.

### 22. Booking reminders work
**Status:** PARTIAL  
**Evidence:** A successful free booking claims the `confirmation` row in `appointment_reminders_sent` and creates one in-app notice.  
**Note:** The 1-day and 30-minute reminders, the 10-minute cron and Resend emails are not built. No email is sent in Step 3.

### 23. Expert leave and holidays block correctly
**Status:** PARTIAL  
**Evidence:**
- Calendar blocks can be added, approved and cancelled by `admin:scheduling` (Step 2).
- A new block over confirmed appointments returns the count as a warning and cancels nothing.
- The slot list removes time covered by requested and approved blocks, through `appointment_expert_busy`.

**Note:** Not run on csl-test. The member calendar has not been opened in a real browser.

### 24. Medical and non-medical services clearly separate
**Status:** PARTIAL  
**Evidence:**
- Every service is either wellness or medical.
- A medical service is refused unless the expert is a verified registered practitioner and the category is Ayurveda.
- The medical switch is OFF. While it is off, a medical service is hidden from the member list, the service view, the slot list and booking (`tests/api/member-booking.test.mjs`).

**Note:** Public pages are not built. Legal sign-off has not been recorded.

### 25. Emergency service disclaimer available
**Status:** BUILT - NEEDS BROWSER TEST  
**Evidence:** The notice appears on the booking page, the confirmation, the appointment list and the appointment detail: not an emergency service; contact local emergency services; in India call 112. Booking requires the member to acknowledge it. The wording is DRAFT COPY and listed in `app/i18n/HI-REVIEW.md`. Tests: `tests/member-booking-pages.test.mjs`.  
**Note:** Not opened in a real browser.

### 26. Expert performance analytics correct
**Status:** NOT BUILT  
**Evidence:** None yet.  
**Note:** Not built. Step 3 sends no appointment id or health detail to analytics or ad platforms.

### 27. Marketing team gets no private consultation notes
**Status:** PARTIAL  
**Evidence:**
- Step 1: note bodies and intake answers cannot be selected by service_role, and the only read path is the assigned expert, with an audit row.
- Step 2: support, marketing (content), finance, privacy and plain staff are refused on `/api/admin/experts` before any data is read.
- Step 3 member appointment responses do not include intake answers or notes. The confirmation notice has no health detail.

**Note:** The aggregate-only management view is not built.

### 28. International medical booking properly restricted
**Status:** PARTIAL  
**Evidence:** The Step 1 booking functions refuse medical bookings outside India and while the switch is off. Step 3 never shows or accepts a medical service while the switch is off.  
**Note:** No medical booking screen, because medical stays off.

### 29. Mobile PWA and desktop testing complete
**Status:** NOT BUILT  
**Evidence:** Automated page checks only. The booking controls use 44px targets, and slots go full width at 320px.  
**Note:** No real browser or phone test has been done for any Part 8 screen.

### 30. Cost estimate and staging functional report available (Vercel and Supabase)
**Status:** NOT APPLICABLE YET  
**Evidence:** None yet.  
**Note:** Both will be written once the booking flow runs on csl-test. The function count is 9 of the 12 allowed.
