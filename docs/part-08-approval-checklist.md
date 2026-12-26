# Part 08 approval checklist

Started 24 December 2026 at Step 2, branch `feature/part-8-experts` (not pushed). The 30 points are the "Part 08 — Functional approval" list from the Part 8 PDF, in the same order. Point 30 originally asked for an AWS cost estimate; the stack is now Vercel and Supabase only.

**How to read the status**
- **BUILT**: done and fully shown by the files and automated tests; nothing left to check in a browser or database.
- **BUILT - NEEDS BROWSER TEST**: the code is written and the automated tests pass, but it depends on a real browser, a phone or Supabase, and none of those have been tried. **No Part 8 migration has been applied to csl-test yet, and no Part 8 screen has been opened in a real browser.**
- **PARTIAL**: some of it is built; the rest is named in the note.
- **NOT BUILT** / **NOT APPLICABLE YET**: as written.

Automated suite after Step 2: **1101 tests, 0 failures**. Every test uses the in-memory store, a PostgREST double that reads tables, columns and functions from `supabase/migrations`, a fake DOM built from the real HTML, or PGlite (the Step 1 database rules).

**Totals:** BUILT 0 · BUILT - NEEDS BROWSER TEST 2 · PARTIAL 16 · NOT BUILT 11 · NOT APPLICABLE YET 1.

---

### 1. Both expert profile templates ready
**Status:** PARTIAL  
**Evidence:** Step 2 admin screen `/app/admin/experts/` edits the profile data: display name, title, limited-Markdown bio (HTML refused), languages en/hi, categories, time zone, slug. `tests/api/admin-experts.test.mjs`.  
**Note:** The public templates `/expert-guidance/` and `/expert-guidance/<slug>/` are not built. Photo upload is not built.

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
- Tests: `tests/api/admin-experts.test.mjs`, `tests/admin-experts-page.test.mjs`, `tests/rls/part08-schema-guards.test.mjs`.

**Note:** Not opened in a real browser. Not run on csl-test. Evidence file upload is not built.

### 3. Free and paid services configurable separately
**Status:** BUILT - NEEDS BROWSER TEST  
**Evidence:**
- Service add, edit, activate and deactivate.
- Fees are entered in rupees and stored as paise.
- A paid service goes on sale only with an owner-approved fee and a legal entity picked from the list (never typed).
- Changing an approved fee withdraws the approval.
- Every fee shows "Proposed, not approved" until approved.
- Durations, buffers and booking windows live in the database.
- Tests: `tests/api/admin-experts.test.mjs`, `tests/admin-experts-page.test.mjs`.

**Note:** Not run on csl-test. No member-facing service list yet.

### 4. Free initial session limit works
**Status:** PARTIAL  
**Evidence:** One free session per member per category (with one no-show rebooking) is enforced by the Step 1 booking function and unique rules, tested in PGlite (`tests/rls/part08-booking.test.mjs`). The limits are admin-editable settings (Step 2 Settings tab, owner only).  
**Note:** No member booking route or screen yet. The admin "grant another free session" action is not built.

### 5. Booking linked to member account
**Status:** PARTIAL  
**Evidence:** Step 1 booking functions take the member from the signed-in session, never from the request. Tested in PGlite.  
**Note:** No booking route or screen yet.

### 6. Expert availability calendar correct
**Status:** PARTIAL  
**Evidence:** Weekly availability rules: add, edit and remove, with weekday, local start and end, IANA time zone and slot kind (Step 2). Calendar blocks are typed in the expert's time zone and stored in UTC.  
**Note:** Slot generation and the member-facing calendar are not built.

### 7. Free and paid slots on one calendar
**Status:** PARTIAL  
**Evidence:** Each availability rule has a slot kind of free, paid or any. The seed creates free 10:30–11:50 and paid 14:00–15:20, Monday to Saturday, Asia/Kolkata.  
**Note:** The combined calendar view is not built.

### 8. No double booking
**Status:** PARTIAL  
**Evidence:** The database refuses two active bookings, including holds, for the same expert at overlapping times. This uses an exclusion rule from Step 1, tested in PGlite, including repeated requests.  
**Note:** Not yet on csl-test. No booking route or screen yet.

### 9. Payment hold and expiry work
**Status:** PARTIAL  
**Evidence:** Step 1 functions for the paid hold and hold expiry. Hold minutes are an admin setting (Step 2).  
**Note:** Razorpay test checkout and the expiry run are not wired.

### 10. Paid appointment confirms only on verified payment
**Status:** PARTIAL  
**Evidence:** The Step 1 confirm-payment function covers late payments and repeated payment messages, which create exactly one booking and one order.  
**Note:** The Razorpay webhook route is not built.

### 11. Free appointment confirms without payment
**Status:** PARTIAL  
**Evidence:** The Step 1 free-booking function confirms at once. Tested in PGlite.  
**Note:** No route or screen yet.

### 12. Pre-session form and consent work
**Status:** PARTIAL  
**Evidence:** The consent and intake tables exist with their own permissions (Step 1). Intake answers are never readable by service_role directly; reads go through audited functions.  
**Note:** No form or screen yet.

### 13. Assessment sharing optional and authorised
**Status:** PARTIAL  
**Evidence:** The per-appointment check-in share table and audited read functions exist (Step 1). Nothing is shared by default.  
**Note:** No screen yet.

### 14. Meeting link management works
**Status:** NOT BUILT  
**Evidence:** Meeting-link columns exist in the Step 1 migrations.  
**Note:** No route or screen. Only Google Meet and Zoom over https will be allowed.

### 15. My Appointments section ready
**Status:** NOT BUILT  
**Evidence:** Member store reads exist (Step 1, `tests/api/appointments-supabase-store.test.mjs`).  
**Note:** No page.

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
**Evidence:** The reschedule settings exist and are admin-editable (Step 2).  
**Note:** No reschedule flow.

### 21. Cancellation and refund workflow ready
**Status:** NOT BUILT  
**Evidence:** The refund record table exists (Step 1). Refunds will be made by hand in the Razorpay dashboard and recorded in the app.  
**Note:** No route or screen.

### 22. Booking reminders work
**Status:** NOT BUILT  
**Evidence:** The reminder settings and reminder log table exist.  
**Note:** The 10-minute cron and Resend emails are not built.

### 23. Expert leave and holidays block correctly
**Status:** PARTIAL  
**Evidence:**
- Calendar blocks (leave, holiday, recording, content) can be added, approved and cancelled by `admin:scheduling` (Step 2).
- A new block over confirmed appointments returns the count as a warning and cancels nothing (`tests/api/admin-experts.test.mjs`, `tests/admin-experts-page.test.mjs`).
- The Step 1 busy-time function treats requested and approved blocks as busy.

**Note:** Not run on csl-test. No member booking screen yet to show blocked slots.

### 24. Medical and non-medical services clearly separate
**Status:** PARTIAL  
**Evidence:**
- Every service is either wellness or medical.
- A medical service is refused unless the expert is a verified registered practitioner and the category is Ayurveda; the screen shows why it is disabled.
- The medical switch is OFF and read-only: "Medical consultation: OFF. Needs legal sign-off and a verified practitioner."
- The seeded doctor's medical service stays unbookable while the switch is off.

**Note:** Public pages are not built. Legal sign-off has not been recorded.

### 25. Emergency service disclaimer available
**Status:** NOT BUILT  
**Evidence:** None yet.  
**Note:** It must appear on every booking page and every confirmation ("not an emergency service; in India call 112"). There are no booking pages yet. The wording is DRAFT COPY.

### 26. Expert performance analytics correct
**Status:** NOT BUILT  
**Evidence:** None yet.  
**Note:** Not built.

### 27. Marketing team gets no private consultation notes
**Status:** PARTIAL  
**Evidence:**
- Step 1: note bodies and intake answers cannot be selected by service_role, and the only read path is the assigned expert, with an audit row.
- Step 2: support, marketing (content), finance, privacy and plain staff are refused on `/api/admin/experts` before any data is read.

**Note:** The aggregate-only management view is not built.

### 28. International medical booking properly restricted
**Status:** PARTIAL  
**Evidence:** The Step 1 booking functions refuse medical bookings outside India and while the switch is off, using the self-declared country plus a declaration. Tested in PGlite.  
**Note:** No booking screen yet.

### 29. Mobile PWA and desktop testing complete
**Status:** NOT BUILT  
**Evidence:** Only fake-DOM tests so far.  
**Note:** No real browser or phone test has been done for any Part 8 screen.

### 30. Cost estimate and staging functional report available (Vercel and Supabase)
**Status:** NOT APPLICABLE YET  
**Evidence:** None yet.  
**Note:** Both will be written once the booking flow runs on csl-test. The function count is 9 of the 12 allowed.
