# Part 07 approval checklist

Status on 23 December 2026, branch `feature/part-7-learning` (not pushed).

**How to read the status**
- **BUILT**: done and fully shown by the files and automated tests; nothing left to check in a browser or database.
- **BUILT - NEEDS BROWSER TEST**: the code is written and the automated tests pass, but it depends on a real browser, a phone, YouTube playback or Supabase, and none of those have been tried. Most points are here because **no Part 7 migration has been applied to csl-test yet and no Part 7 screen has been opened in a real browser.**
- **PARTIAL**: some of it is built; the rest is named in the note.
- **NOT BUILT** / **NOT APPLICABLE YET**: as written.

Automated suite: **945 tests, 0 failures**. Every test uses the in-memory store, a PostgREST double that reads tables, columns and functions from `supabase/migrations`, a fake DOM built from the real HTML, or PGlite (verify files).

**Totals:** BUILT 2 · BUILT - NEEDS BROWSER TEST 22 · PARTIAL 3 · NOT BUILT 0 · NOT APPLICABLE YET 0.

---

### 1. Existing public Knowledge Hub identity preserved
**Status:** BUILT - NEEDS BROWSER TEST  
**Evidence:** `/knowledge` keeps its address, header, footer, GA4 and verification tags. Only `knowledge/index.html` and the new `knowledge/learning/index.html` were regenerated (`render-site.mjs --only=`). Public articles stay at `/blog`. No `knowledge_articles` table and no `/knowledge/articles` route. `tests/public-knowledge-seo.test.mjs`.  
**Note:** Not opened in a real browser. Several new public lines are DRAFT COPY waiting for Sarvesh (known issues, points 77 and 87).

### 2. Five original Knowledge Domains correct
**Status:** BUILT - NEEDS BROWSER TEST  
**Evidence:** `supabase/migrations/20261219100000_part07_knowledge_domains.sql` seeds exactly five: Understanding the Human Being, Living Well, Meaning and Inner Development, Relationships and Society, Future and Contribution, matching `/knowledge`. A test keeps the public Hindi titles in sync with the migration.  
**Note:** The table exists only in the migration; it is not on csl-test until the migrations are applied. Hindi descriptions are empty (NULL) and wait for the Hindi review.

### 3. No unauthorised change to the nine HOS Dimensions
**Status:** BUILT  
**Evidence:** `supabase/migrations/20261219100100_part07_hos_dimensions.sql` seeds the same nine names, in the same order, as `/human-operating-system`: Body, Mind, Emotion, Energy, Relationships, Purpose, Work & Wealth, Consciousness, Legacy. `human-operating-system/index.html` has not changed in any Part 7 commit. No rename, merge or new dimension.  
**Note:** Hindi titles are empty (NULL) on purpose until Sarvesh supplies them.

### 4. Knowledge Domains and HOS Dimensions kept separate
**Status:** BUILT - NEEDS BROWSER TEST  
**Evidence:** Two separate tables. A module points to one domain with `knowledge_domain_id` (never `domain_key`, which stays the Part 5 check-in area) and to one or more dimensions through `learning_item_dimensions`. The publish gate needs both. The library shows domain chips and dimension tags separately. `tests/api/admin-modules.test.mjs`, `tests/api/learning-library.test.mjs`.  
**Note:** Database rules not yet run on Supabase.

### 5. System to import the 60 modules
**Status:** PARTIAL  
**Evidence:** CSV import in `/app/admin/modules/`: UTF-8 only, at most 500 rows and 1 MB, dry run first, creates drafts only, safe to re-run. `tests/api/module-import-csv.test.mjs` with three fixture files.  
**Note:** The tool is built, but the approved 60-topic list has not been supplied, so nothing real has been imported. The import has never run against csl-test or on Vercel and has not been timed; split files into 100 to 150 rows until it is (known issues, point 28).

### 6. No change to the list and order without permission
**Status:** BUILT - NEEDS BROWSER TEST  
**Evidence:** `module_code` (CSL-KM-###) and `sequence_number` are locked by the database once set; the server gives the code and refuses a change. There is no re-order action at all, so nobody can change the order yet. `tests/api/admin-modules.test.mjs`, verify files in PGlite.  
**Note:** The admin-only re-ordering action is not built (known issues, point 5). The database lock has run in PGlite, not on Supabase.

### 7. Dynamic Learning Module template ready
**Status:** BUILT - NEEDS BROWSER TEST  
**Evidence:** `/app/learn/module/?m=<slug>`: title, domain, dimensions, knowledge-type labels, YouTube video or written lesson, key insights, reflection, daily action, references, related practices and modules, Save and Mark as completed. `tests/learn-module-page.test.mjs`, `tests/api/learning-module.test.mjs`.  
**Note:** Not opened in a real browser. No YouTube id is seeded, so playback has never been seen.

### 8. Public Knowledge and private Member Activity separate
**Status:** BUILT - NEEDS BROWSER TEST  
**Evidence:** Public `/knowledge` pages hold no member data. Member pages under `/app/learn/` need sign-in and are noindex; drafts return 404. Progress, saves and history are per member, identity from the session only. Learning analytics are in a separate anonymous table with no member id (Step 10). `tests/access-rules.test.mjs`, `tests/api/learning-analytics-events.test.mjs`.  
**Note:** Row security for the new tables has run in PGlite only.

### 9. Free Learning Library available without payment
**Status:** BUILT - NEEDS BROWSER TEST  
**Evidence:** `/app/learn/` opens with a free member account. No payment code anywhere in Part 7. Module access level defaults to `free_member`. `/knowledge/learning`: "No payment is needed." `tests/learn-library-page.test.mjs`.  
**Note:** Not tried in a real browser on csl-test.

### 10. Free Library versus paid Academy clear
**Status:** BUILT - NEEDS BROWSER TEST  
**Evidence:** `/knowledge/learning` now says, under the access note: "Free and paid learning are kept apart. The Learning Library is free for members, and it stays free. The CureSoulLife Academy is a separate, structured, paid offering. It is not part of this library." `/academy` now says, under its Coming Soon note: "The Academy is a separate, paid offering. It is not part of the Learning Library, which is free for members and stays free." with a link to `/knowledge/learning`. These sit alongside the existing lines: "No payment is needed" (`/knowledge/learning`), "Free membership never becomes paid automatically" (`/app/learn/`) and "Course library Coming Soon … No payment is collected here" (`/academy`). `tests/public-knowledge-seo.test.mjs` checks that both lines are on the pages, marked DRAFT COPY, listed in `app/i18n/HI-REVIEW.md`, and contain no price, date, certificate or "will"/"soon" wording.  
**Note:** Both lines are DRAFT COPY waiting for Sarvesh. Neither page has been looked at in a real browser. The paid Academy itself does not exist yet (Part 10); the copy promises no dates, prices, certificates or features.

### 11. Search and filters work
**Status:** BUILT - NEEDS BROWSER TEST  
**Evidence:** Domain chips, All / Saved / In progress / Completed tabs, search, language and time filters, all in the browser; search text is never sent, stored or put in analytics. `tests/learn-library-page.test.mjs`.  
**Note:** Fake DOM only. Capped at 500 published modules.

### 12. Video and audio connected to Part 06
**Status:** PARTIAL  
**Evidence:** Module video is a YouTube id (11 characters, never a URL) played from `youtube-nocookie.com`. Related practices link to the Part 6 practice player.  
**Note:** Hosted audio and video for modules (private Supabase bucket through the storage adapter) and playing module media in the Part 6 player are deferred. The admin refuses `hosted` media ("Hosted media is added in a later step").

### 13. Written content, references and reflection sections available
**Status:** BUILT - NEEDS BROWSER TEST  
**Evidence:** Limited Markdown only (no raw HTML), always escaped; references show at most one https link each; reflection questions with boxes that are never stored. `tests/api/learning-markdown.test.mjs`, `tests/learn-module-page.test.mjs`.  
**Note:** Print and Copy tested with the fake DOM only.

### 14. Related guided practices open correctly
**Status:** BUILT - NEEDS BROWSER TEST  
**Evidence:** Only published linked practices are listed, linking to `/app/practices/player/?slug=`. A click records an anonymous `related_practice_open` without holding up the link. `tests/learn-module-page.test.mjs`, `tests/api/learning-analytics-events.test.mjs`.  
**Note:** Never clicked through to the real player. The content seed links a module to a `test-` practice only if csl-test has one.

### 15. Saved learning linked to the account
**Status:** BUILT - NEEDS BROWSER TEST  
**Evidence:** Save and Remove through the existing saved-items path with CSRF; identity from the session; only published modules can be saved; unpublished ones show "No longer available" with Remove. `tests/api/learning-member-pages.test.mjs`, `tests/progress-page.test.mjs`, `tests/api/learning-member-pages-supabase-store.test.mjs`.  
**Note:** Not tried on csl-test.

### 16. Learning progress records correctly
**Status:** BUILT - NEEDS BROWSER TEST  
**Evidence:** Opening a module marks it In progress; "Mark as completed" is the member's own statement and can be undone; "X of N modules completed" counts published modules only and never shows a fixed 60. `tests/api/learning-module.test.mjs`, `tests/api/learning-member-pages.test.mjs`.  
**Note:** YouTube watching is never measured, by design.

### 17. Continue Learning on the dashboard
**Status:** BUILT - NEEDS BROWSER TEST  
**Evidence:** Home shows Continue learning, Start learning, a "completed every module" state, or nothing when no module is published. `tests/api/dashboard-home.test.mjs`.  
**Note:** Not tried on csl-test.

### 18. Assessment recommendations linked to modules
**Status:** BUILT - NEEDS BROWSER TEST  
**Evidence:** Staff tick check-in areas on a module; a signed-in member's check-in result suggests up to 3 published modules for their chosen (or highest-scored) area, skipping completed ones. `tests/api/checkin-module-suggestions.test.mjs`.  
**Note:** The check-in result route was not run end to end; the tests drive the added step directly (known issues, point 67).

### 19. Admin can create and publish a module
**Status:** BUILT - NEEDS BROWSER TEST  
**Evidence:** `/app/admin/modules/` with module:edit, module:review and module:publish on existing staff and admin (no new roles). The publish gate needs title, domain, at least one dimension, language, main media or written content, author, reviewer, last-reviewed date, rights confirmed, approval, and a named expert when expert review is required; `[REVIEW NEEDED]` is refused. `tests/api/admin-modules.test.mjs`, `tests/admin-modules-page.test.mjs`, `tests/api/admin-modules-supabase-store.test.mjs`.  
**Note:** Not tried on csl-test.

### 20. Content version and approval history preserved
**Status:** BUILT - NEEDS BROWSER TEST  
**Evidence:** Each submit, publish, unpublish and published edit writes a revision with the version number, editor and approver; the audit log records every action. `tests/api/admin-modules.test.mjs`.  
**Note:** Archive and back-to-draft write an audit row but no revision (point 9). Editing a published module keeps the original approval (point 4). History shows short user ids, not names (point 16). A change and its revision are not one transaction (point 2).

### 21. Author, reviewer and copyright records
**Status:** BUILT - NEEDS BROWSER TEST  
**Evidence:** Module fields: author, reviewer, expert reviewer and expert type, last-reviewed date, rights confirmed, approved by and approved at; all needed to publish. The IP register records the owner, status and reference number per asset. `tests/api/admin-modules.test.mjs`, `tests/api/admin-ip.test.mjs`.  
**Note:** Names are free text typed by staff.

### 22. Basic IP Asset Register ready
**Status:** BUILT - NEEDS BROWSER TEST  
**Evidence:** `/app/admin/ip/` with ip:manage: CSL-IP-### codes from the server, type, status (registered needs a reference), owner, notes, links to modules and practices, archive, CSV export with an audit row. `tests/api/admin-ip.test.mjs`, `tests/admin-pathways-ip-pages.test.mjs`, `tests/api/pathways-ip-supabase-store.test.mjs`.  
**Note:** Needs the Step 9 migration on csl-test. The older IP columns from Step 1 are kept but not shown (point 94).

### 23. Private reflection not mandatory
**Status:** BUILT - NEEDS BROWSER TEST  
**Evidence:** Reflection boxes are optional, have no form or name, and their text is never sent, saved, logged or kept in browser storage. Completing a module never needs them. `tests/learn-module-page.test.mjs`.  
**Note:** Answers are lost on reload, with no warning (point 47).

### 24. Public SEO and sitemap correct
**Status:** BUILT - NEEDS BROWSER TEST  
**Evidence:** The sitemap is generated, lists only indexable 200 public pages on `https://curesoullife.org`, and leaves out member pages, drafts and redirected addresses. Member pages are noindex; drafts return 404. `/knowledge/learning` has canonical, meta, Twitter tags and JSON-LD. `tests/public-knowledge-seo.test.mjs`, `tests/access-rules.test.mjs`.  
**Note:** Not checked on a deployed site or in Google's Rich Results test. `/practices` and `/my-account` decisions are open (points 73, 74).

### 25. Mobile PWA and desktop layout correct
**Status:** BUILT - NEEDS BROWSER TEST  
**Evidence:** New screens use the design-token variables, 44px touch targets, the existing five bottom tabs and table layouts that stack on narrow screens. The service worker is re-stamped (`csl-app-shell-bc20f296dd41b3f4`).  
**Note:** **Never tested on a real phone, and no Part 7 screen has been looked at in any browser at any width.** 320px, keyboard, focus and screen reader are all unchecked.

### 26. Cost estimate available
**Status:** BUILT  
**Evidence:** `docs/part-07-cost-note.md`: no AWS; what runs on Vercel Pro and on the Supabase free tier; what Part 7 adds; the limits that force a paid Supabase plan (database size, storage, 50 MB per file, bandwidth, pausing); trigger points (about 5,000 to 10,000 daily users, or hosted video).  
**Note:** No prices on purpose; it says to check current pricing. Analytics growth figures are estimates from column sizes.

### 27. Staging link and functional test report available
**Status:** PARTIAL  
**Evidence:** Staging link: **test.curesoullife.org** (csl-test). `docs/part-07-test-report.md` lists every area with what to check, how, the automated tests and the browser status.  
**Note:** Every browser status is "not yet tested". The Part 7 branch has not been pushed, so the staging link does not run Part 7 yet, and the Part 7 migrations are not on csl-test.
