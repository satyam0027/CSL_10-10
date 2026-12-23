# Part 07 known issues

These items are accepted as deferred. Do not treat them as closed.

The list is in four groups. Each line points to the numbered note further down (the detailed record kept step by step) where there is one.

## 1. Fix before launch

These must be done before Part 7 goes to production.

- **Archive and remove all Part 7 test data.** None of it may reach production or be mixed with the real 60 topics.
  - Test modules with `zz-` slugs: CSL-KM-901 (the test number the seeds keep free for a module made by hand in the admin screen), CSL-KM-902 to 906 (`zz-lib-*` library seeds, points 37 and 50), CSL-KM-911 to 935 (`zz-Import Test` CSV fixtures, point 27; 911 to 915 are the ones the test files import first).
  - Test pathways and IP assets made on csl-test while testing Step 9 (any pathway or asset whose title starts with `zz`), with their link rows.
  - The older `test-learn-*` learning items (`test-learn-breath-basics`, `-nidra-intro`, `-daily-rhythm`, `-ayurveda-start`, `-attention`, `-rest`).
  - Learning analytics rows created by test members on csl-test (`learning_analytics_events`; point 109).
- **Remove the `APP_ENV=test` seed paths from the production plan.** `npm run seed:test` with `--learning-modules` and `--learning-content` refuses to run unless `APP_ENV=test` and the csl-test project ref are given; production must never have `APP_ENV=test` set, and none of these seeds may be run there.
- **Apply and verify every Part 7 migration on csl-test, then test there.** Steps 1 to 10 (points 1, 30, 39, 82, 88, 104). Nothing in Part 7 has run against Supabase yet.
- **Hosted media upload is not built.** A module's main media can be a YouTube video id only (point 6). Audio or video files in the private Supabase bucket, and the link to the Part 6 player, are not built.
- **The approved 60-topic list has not been supplied.** The CSV import exists and creates drafts only (points 20 to 29), but there is nothing real to import yet. The library and Home must not show a fixed 60 (point 58).
- **Hindi review.** Every member string added in Part 7 has a first-draft Hindi translation waiting for Sarvesh in `app/i18n/HI-REVIEW.md` (points 48, 77, 87, 100). `hi.json` is still missing four older `dashboard.entry*` keys.
- **DRAFT COPY waiting for approval.** The perspective note, the "not medical, psychological or financial advice" line, the public knowledge-type explanations, review steps, access note, the softened label wording, and the free Learning Library versus paid Academy lines (points 48, 77, 87, 121).
- **Browser, phone and screen-reader checks.** Every Part 7 screen was tested with a fake DOM only (points 10, 26, 38, 52, 61, 70, 80, 103, 118). Each needs a pass in a real browser, on a phone at 320px and with a screen reader on csl-test.
- **Time a real CSV import on csl-test** before importing the 60 topics (point 28).
- **Service worker stamp.** Commit `app/sw.js` with each step before any push (point 120).

## 2. Decide with Sarvesh

- **Small counts in the learning report.** Follows Part 6: no suppression, groups with no events are left out, and the report and CSV say "Small counts come from very few members. Treat them as indicative." Revisit suppression for the breakdown tables when the member base grows (point 108).
- **Deleted accounts keep their anonymous learning rows**, as in Part 6. The rows hold no member id and cannot be traced back without the secret (point 110).
- **How long to keep analytics rows.** There is no automatic clean-up. `docs/part-07-cost-note.md` estimates the growth; deleting rows older than 13 months would keep the 12-month report working.
- **Approval kept when a published module is edited** (point 4).
- **`/practices` duplicate list page**, and whether `/my-account`, `/login` and `/register` stay in the sitemap (points 73, 74).
- **`open` access level.** Whether modules with `access_level` `open` should open without sign-in, and the module page and library should change together (point 40).
- **Expert type list** (point 19).
- **The shared `/app/` meta description still says Coming Soon** (point 51).

## 3. Later parts

- **Payments, Daily Member content and the paid Academy** are Part 10. The Academy pages say courses are Coming Soon and no payment is collected.
- **Certificates** are Part 10.
- **Hosted audio and video in modules, and the Part 6 player link** (point 6).
- **Re-ordering, access level and translation groups in the admin screen** (point 5).
- **A Hindi version of the public pages** (point 75).
- **Bringing all public pages back in line with `scripts/render-site.mjs`** (point 72).
- **Transactions for multi-step writes** (points 2, 12, 20, 90).

## 4. Known limits

These are accepted behaviour, written down so nobody mistakes them for bugs.

- **Learning analytics.**
  - Estimated minutes count a re-completion on a later day twice (point 107).
  - The anonymous id is pseudonymous: the same learner always gets the same code, so a learner's events can be linked to each other but not to the person. The code is never shown, never put in the report, CSV or audit log, and never listed (point 105).
  - Changing `SESSION_SECRET` gives every learner a new code (point 105).
  - Nothing before Step 10 is counted; there is no backfill (point 109).
  - Members who opened a module before the Step 10 migration count as resuming, not starting, when they open it again (point 115).
  - Practice referrals count clicks, not plays (point 116).
- **Search and filters run in the browser** on at most 500 published modules (point 34).
- **Reflection answers are lost when the page closes**; they are never stored (point 47).
- **A module change, a pathway list save and an import are not single transactions** (points 2, 20, 90).
- **Menus are not permission-aware**; the page itself refuses (points 99, 117).
- **Picker lists are capped** (points 17, 98).
- **IP secret check is a heuristic** (point 96).

---

## Detailed notes by step

1. **Part 7 migrations are not applied to csl-test yet.**  
   Step 2A (module admin, server side) is tested with the memory store and a PostgREST double whose columns are read from `supabase/migrations`. It has not run against csl-test. Until the nine `20261219100000…100800_part07_*.sql` files are applied, `/api/admin/modules` returns a store error on csl-test.

2. **A module change is not one database transaction.**  
   PostgREST cannot wrap the item update, the link replacement and the revision insert together. The order is: update the item (with an optimistic check on status and content_version), then links, then the revision.
   - If the revision insert fails, the API answers 500 `revision_failed` and the audit row records `revision_failed: true`. The change itself is kept; the history has a gap at that version.
   - Links are replaced by adding the new set first and then removing the rest, so a failure part-way leaves extra links, never missing ones.
   - A true transaction needs a database function (RPC), which needs a migration. Not done in Step 2A.

3. **Slug is fixed after create.**  
   Public URLs are never renamed, so the admin cannot change a module slug. A rename would need a 301 plan first.

4. **Approval is kept when a published module is edited.**  
   A valid edit of a published module bumps content_version and writes a revision, but `approved_by` / `approved_at` stay from the original publish. To re-approve, unpublish, move back to draft, submit and publish again.

5. **Re-ordering, access level and translation groups are not editable yet.**  
   `sequence_number` and `module_code` are locked by the database once set. `sort_order` (re-ordering, admin only), `access_level` (stays `free_member`) and `translation_group_id` have no admin action yet.

6. **Hosted media is refused for now.**  
   `main_media_kind` accepts `none` or `youtube`. `hosted` returns "Hosted media is added in a later step." `media_id` is not writable.

7. **`ip:manage` permission exists but nothing uses it yet.**  
   It is granted to staff and admin for the IP register step.

8. **Larger request body for `/api/admin/modules` only.**  
   The shared limit stays 16,000 characters. `guardPost` now takes an optional `maxBody`; the modules route uses 160,000 so 20,000 characters of Hindi written content fit. The local dev server allows 256,000 bytes for that one path. Vercel's own request limit (about 4.5 MB) is far above this.

9. **Archive and back-to-draft write no revision.**  
   Revisions are written on submit, publish, unpublish and every save of a published module (content or links), as specified. Archive and back-to-draft are recorded in the audit log only.

10. **Admin screen added in Step 2B (`/app/admin/modules/`).**  
    Tested with a fake DOM built from the real HTML file, not in a real browser. Phone width (320px), keyboard order, focus rings and screen-reader output still need a manual check in Chrome and Safari on csl-test once the migrations are applied.

11. **Service worker stamp.**  
    `js/auth-api.js` is in the SHELL list. `npm run stamp` was run again in Step 2B (`adminModulesGet` now passes `view` and `exclude`) and `app/sw.js` changed; commit it with this step before any push. The admin page, script and stylesheet are not in the SHELL list, and `/app/admin` is never cached.

12. **One Save can create two versions on a published module.**  
    The screen sends `save` (fields) and then `set_links` (only the link sets that changed). On a published module each call that changes something writes its own revision, so changing fields and links in one Save gives two versions. Merging them needs one server action for both, which is deferred.

13. **Fields saved but links refused.**  
    If `save` succeeds and `set_links` is then refused (for example a practice was unpublished in the meantime), the fields stay saved and the screen says "Fields were saved, but the links were not." The person fixes the links and saves again.

14. **Stale detection compares `updated_at` exactly.**  
    The editor sends the `updated_at` it loaded as `expected_updated_at`; a different value gives 409 `stale` and a "Reload module" button. This relies on every module write changing `updated_at` (the Supabase store sets it on every update). Clients that send no `expected_updated_at` skip the check; the content_version / status lock inside the update still applies.

15. **Leaving with unsaved changes.**  
    Back to list and the admin navigation links show an in-page "Leave without saving?" message. Closing the tab or typing a new address can only be caught by the browser's own `beforeunload` prompt (its wording cannot be changed); no `alert()` or `confirm()` is used.

16. **Revision history shows short ids.**  
    Editor and approver are shown as the first 8 characters of their user id. Names would need a staff lookup, which is deferred.

17. **Picker lists are capped.**  
    `?view=link_options` returns at most 500 published practices and 1,000 modules, with no search. A practice linked earlier that is no longer published shows as "Practice no longer published (id)" and stays ticked until someone unticks it.

18. **Permission hints are a convenience only.**  
    GET responses include `permissions` (edit / review / publish) so the screen can disable buttons with a reason. The server still checks the permission on every action.

19. **Expert type is a fixed list.**  
    The editor offers psychology, medical, financial, yoga, ayurveda and other, matching the server. Changing the list needs both the server and the page.

20. **CSV import is not one transaction.**  
    `import_commit` creates the modules one by one (module row, then its dimension links). If a row fails part-way, earlier rows stay created as drafts and the response lists the lines that were and were not created. Running the same file again skips rows already imported (same sequence number, title and knowledge domain) and adds links to drafts that are missing them.

21. **Large imports and the Vercel time limit.**  
    500 rows means about 1,000 small database writes. This has only been run against the in-memory store and the PostgREST double, never against csl-test or on Vercel. A function timeout during a big import would be handled the same way as point 20: check and import again.

22. **Import counts while a file has problems.**  
    The dry run still reports `will_create` for the rows that are valid, even when other rows have errors. Import is refused while there is any problem at all, so the number is only a preview.

23. **Duplicate titles in one file ignore case.**  
    "zz-Import Test One" and "ZZ-import test one" in the same file are reported as duplicates. Duplicate titles across the database are not refused (only sequence, module code and slug are), matching the single-module editor.

24. **Import sizes.**  
    At most 500 data rows and 300,000 characters (after removing a leading BOM). The route accepts up to 920,000 bytes for the two import actions only, because 300,000 Hindi characters can be up to 900,000 bytes; every other module action keeps the 160,000-byte limit. The local dev server allows 1,000,000 bytes for `/api/admin/modules` so the route's own limit is what a tester sees.

25. **Blank template has no BOM.**  
    The downloaded template is the header row only, UTF-8 without a BOM. Some older Excel versions then guess the wrong encoding for Hindi; saving as "CSV UTF-8" fixes it. A BOM in an uploaded file is accepted and removed.

26. **Import screen not tried in a real browser.**  
    The import block is tested with the fake-document tests (file chooser, check, import, problems, size and type messages). It has not been clicked through in a real browser or on a phone.

27. **Import test data.**  
    The fixtures use only obviously fake `zz-Import Test` titles with sequence numbers 911 to 935. They are test files only and must never be imported into production. The approved 60 topics have not been imported.

28. **Import in chunks of 100 to 150 rows for now.**  
    The admin function has `maxDuration` 120 seconds in `vercel.json`, and an import makes about 3 database calls per row (about 190 calls for 60 rows). Nobody has timed a real import on csl-test yet, and if Vercel and Supabase are in different regions each call can take 200 ms or more. Until a real import has been timed on csl-test, split big files into chunks of 100 to 150 rows. The limit of 500 rows per file stays as it is.

29. **A re-run after a timeout is safe.**  
    If the function times out (504) part-way, rows already created stay as drafts. Check the same file again and import again: rows with the same sequence number, title and domain are skipped, and a draft that has no dimension links gets them added. A timeout may leave out the audit row for that run, because it is written at the end; the modules themselves are still correct.

## Step 4: member learning library

30. **The library needs the Part 7 migrations on csl-test.**  
    `GET /api/member/learning?view=library` reads the Part 7 columns and tables (module fields, `knowledge_domains`, `hos_dimensions`, `learning_item_dimensions`, `content_progress.declared_completed_at`). Until those migrations are applied to csl-test the endpoint returns 500 `unavailable` and the page shows "The learning library could not load". No new migration was added in Step 4.

31. **What "in progress" means.**  
    A module is Completed only when the member has said they finished it (`declared_completed_at`). It is In progress when the member has a progress row for it or has opened it (a `recently_viewed` row). Otherwise it is Not started. Since Step 5 the module page writes the view when it opens and sets or clears `declared_completed_at` with "Mark as completed" (see point 42).

32. **Save uses the existing saved-items path.**  
    Save and Remove go through `POST /api/member/activity` (`save` / `unsave`, item kind `learning_item`, the slug as the key) with CSRF, like practice favourites. The server now saves or marks viewed only a published learning item; removing works whatever the status, so a module unpublished later can still be removed from Saved. A refused save now returns 422 instead of ok (for practices too), so the Save button does not claim success. Since the Part 7 loose ends, a refused save writes nothing at all; the `content_saved` event is written only after the save succeeds (point 111). The library never returns item ids.

33. **Saved items for unpublished modules stay in the table.**  
    If a module is unpublished after a member saved it, the saved row remains but the module disappears from the library and the Saved tab. Home and activity lists no longer show an unpublished learning item's title. Clearing those rows is not automated. Since Step 6 the Saved list on My Progress shows such a row as "No longer available" with only a Remove button (point 54).

34. **Search and filters are browser-only.**  
    The library is loaded once; domain chips, tabs, search, language and time filters run in memory. Search text is never sent, logged, put in a URL or in analytics. The server ignores any `q` parameter. The list is capped at 500 published modules.

35. **The module page was a placeholder in Step 4.**  
    Replaced in Step 5 by the real member module page at the same address, `/app/learn/module/?m=<slug>`. It is still a static, member-only, noindex file, so it needs no `vercel.json` rewrite.

36. **Learn pages are now member-only.**  
    `/app/learn/` and `/app/learn/module/` load the session guard and send signed-out visitors to sign-in with the return path. The old Coming Soon cards on `/app/learn/` were replaced by the library; the access-rules note stays. The public `/blog` articles are unchanged.

37. **Library test modules.**  
    Five synthetic modules (`zz-lib-*`, sequences 902 to 906, five domains, one in Hindi) are seeded with `npm run seed:test -- --learning-modules --expect-ref=<csl-test project ref>`. The run needs `APP_ENV=test`, the service-role key in `.env.local`, the Part 7 migrations, and the test admin account from a normal `npm run seed:test`. It refuses unless the Supabase URL is the named csl-test project, refuses if 902 to 906 is used by another item, and leaves already-published seeds alone. These rows must be removed before production with the other zz- data.

38. **Not tried in a real browser.**  
    The library and placeholder pages are tested with the fake-document tests (cards, chips, tabs, filters, states, Save, sign-in redirect, Hindi text, no innerHTML). They have not been clicked through in a real browser, with a screen reader, or on a phone at 320px.

## Step 5: member module page

39. **The module page needs the Part 7 migrations on csl-test.**  
    `GET /api/member/learning?view=module&m=<slug>` reads the same Part 7 columns and link tables as the library. Until the migrations are applied the endpoint returns 500 `unavailable` and the page shows the error panel with "Try again". No new migration or table was added in Step 5.

40. **Only `free_member` modules open; the library still lists `open` ones.**  
    The module view returns a module only when it is a published module with `is_published` true and `access_level` exactly `free_member`; everything else gets the same 404. The Step 4 library still lists published modules with `access_level` `open`. None exist today, because the admin screen cannot change `access_level` (point 5). When `open` becomes settable, decide whether the module page should show those too, and change both places together.

41. **No Content-Security-Policy, so no `vercel.json` change.**  
    The site sends no CSP header (a test checks this), and Permissions-Policy and COOP do not block the embed. The YouTube iframe therefore needed no header change. If a CSP is added later it must include `frame-src https://www.youtube-nocookie.com`. Real playback has not been tried: no YouTube id is seeded (one will be added through the admin screen), and the page has not been opened in a real browser.

42. **"Mark as completed" is the member's own statement.**  
    It sets `declared_completed_at` for this member and module only, and "Mark as not completed" clears it (the module goes back to In progress). Both are idempotent. The measured `completed` column is not touched. `lesson_complete` is written only on the first completion ever (dedupe key `lesson_complete:module:<slug>`), so completing again after un-completing writes no new event. Home's "continue" list now skips modules the member marked completed and links modules to their page. Since Step 6 modules have left that list; Home shows one "Continue learning" card instead (point 56).

43. **Opening a module.**  
    Each open updates the member's `recently_viewed` row. `lesson_start` is written once ever per member and module (dedupe key `lesson_start:module:<slug>`), so reloads do not flood events. Opening does not create a `content_progress` row; the view alone makes the module In progress. YouTube watching is never measured or counted.

44. **Rate limit on the new module actions only.**  
    `module_open`, `module_complete` and `module_uncomplete` go through `POST /api/member/activity` with CSRF and the shared API rate limiter. The older activity actions keep their previous behaviour (no extra limiter), to avoid changing practice tracking in this step.

45. **Generic activity events now refuse unpublished learning items.**  
    For learning item and lesson events the server now looks up the item itself and ignores any `subject_id` sent by the browser. An event for a learning item that is not published returns 422 `validation` (`subject_key`) before anything is written. Before Step 5 such an event was stored with the browser's id.

46. **Related practices are filtered by "published" only.**  
    The module page lists linked practices that are published and links them to the practice player (`/app/practices/player/?slug=`). Whether the member may play a practice (for example a Daily Member practice) is decided by the player, as on the Practice tab.

47. **Reflection answers live only in the open page.**  
    The boxes have no name and no form; the text is never sent, saved, logged or written to localStorage or sessionStorage (tests check the network stubs, activity calls and both storages). Print and Copy read the boxes in memory. The answers are lost when the page is closed or reloaded, and there is no warning about that. Print hides the rest of the page with print CSS; this was tested with the fake document only, not with a real printer or "Save as PDF".

48. **Draft copy waiting for approval.**  
    The perspective note (shown for Ancient wisdom, Philosophical interpretation and Founder perspective) and the general "not medical, psychological or financial advice" line are DRAFT COPY in English and Hindi. Both are flagged in `app/i18n/HI-REVIEW.md` for Sarvesh's approval.

49. **References show at most one link each.**  
    The first `https://` address in a reference becomes a link (rel `noopener noreferrer nofollow`); the rest of the text stays plain. A reference that contains a `javascript:`, `vbscript:`, `data:` or other non-https address is left out completely.

50. **Module content seed not run.**  
    `npm run seed:test -- --learning-content --expect-ref=<csl-test project ref>` fills the five `zz-lib-*` modules (902 to 906) with synthetic lesson text, insights, questions, a daily action, references and knowledge types, puts an expert reviewer on 904, links 902 to the first published `test-` practice that is not one of the ten real practices, and links 903 to 904. It never changes status, slug, code, sequence, approval or media and is safe to run again. It needs `APP_ENV=test`, the csl-test ref, the Part 7 migrations and a prior `--learning-modules` run. It has not been run here, so whether csl-test has a suitable `test-` practice is unknown; if it has none, the seed links nothing and says so. No YouTube id is seeded.

51. **Shared app description still mentions Coming Soon.**  
    Every `/app/` page shares one `<meta name="description">` that says "Coming Soon areas only". The module page keeps it because changing it changes every app page; the visible Coming Soon eyebrow was removed.

52. **Module page not tried in a real browser.**  
    Tested with fake-document tests (all sections, iframe attributes, lesson rebuild, references, states, Save, Mark as completed, Print, Copy, Hindi, language switch). It has not been checked in a real browser, with a screen reader, or on a phone at 320px.

## Step 6: modules on the existing member pages

53. **Everything lives on the existing pages and routes.**  
    Saved, Recently viewed, the new Learning history panel and "X of N modules completed" are on My Progress (`/app/progress/`), fed by `GET /api/member/activity?view=saved|recent|history|progress`. The Home card comes from `GET /api/member/home`. Both are one-segment addresses in the existing member catch-all, so there is no `vercel.json` change, and the function count stays 9. No new page, table, migration, role or permission was added. Like Steps 4 and 5, all of this needs the Part 7 migrations on csl-test. If the learning tables cannot be read, saved modules are left out, the Learning history panel shows its empty note, the modules block is hidden and the Home card is hidden; practices still show.

54. **"No longer available" keeps the saved row's own id.**  
    A saved module that is no longer a published `free_member` module comes back as `{ item_kind, item_id, available: false, saved_at }` only: no title, slug, link, summary or domain. `item_id` is needed for Remove, and it is the id the member's own `saved_items` row already points to. Remove uses the existing `unsave` action with CSRF, and the server deletes only the signed-in member's row. A saved learning item that is not a module (for example an older `test-learn-*` article) is shown the same way.

55. **Learning history is built from two existing columns.**  
    "Opened" is the member's last `recently_viewed.viewed_at` for a module, so there is one Opened entry per module (the latest open), not one per visit. "Completed" is `content_progress.declared_completed_at`. Entries for modules that are not published now are left out entirely. The list is newest first and capped at 50. Un-completing a module removes its Completed entry, because the column is cleared.

56. **Home "Continue learning" card.**  
    It shows the most recently opened published module the member has not completed ("Continue learning"). Otherwise it shows the first published module by sequence that they have not completed ("Start learning"). When every published module is completed it shows a friendly "You have completed every module" state that links to the library. When no module is published the card is hidden. Learning items were removed from Home's old "continue" list, which now holds practices only. Weekly activity on Home also drops lesson events for modules that are not published now.

57. **Home database calls.**  
    Measured with the Supabase store over the PostgREST double for a signed-in member with one in-progress practice, one saved module and published modules. Before Step 6: 21 database requests in 24 sequential rounds. After: 24 requests in 10 rounds. The three new reads are the published module index, the member's learning progress and the member's module views. The per-row learning lookups that the old continue list made were removed. The first-screen reads now run in one `Promise.all`, with announcements still read afterwards. Not timed on csl-test or Vercel.

58. **"Learning modules" on My Progress changed meaning.**  
    The figure is now labelled "Modules completed". It counts the member's declared completions of modules that are published now, completed inside the chosen range. For "All time" it equals X in "X of N modules completed". Before Step 6 it counted lesson events and progress rows, including opens. The "X of N" block counts only published `free_member` modules, never shows a fixed 60, and is hidden when N is 0.

59. **Older wildcard selects not changed.**  
    The Step 6 store read (`listPublishedModuleIndex`) selects 11 named columns, checked against the migrations by the store-double test. Some older Part 3 and 4 member reads that these pages still call use `select("*")`: saved items, recently viewed, content progress, sessions, and Home's "newest learning" slice (`listNewestPublishedLearningItems`). They are server-side only and their output is allow-listed before it reaches the browser. Narrowing them was out of scope for this step. (Since Step 7, `listNewestPublishedLearningItems` selects the same 11 named columns and only published `free_member` modules; see point 63.)

60. **What to click on csl-test to see each state.**  
    First apply the Part 7 migrations, then run `--learning-modules` and `--learning-content`, so `zz-lib-understanding` (902), `zz-lib-living` (903, Hindi), `zz-lib-meaning` (904), `zz-lib-relationships` (905) and `zz-lib-future` (906) are published. Then sign in as a synthetic test member.
    - **Start learning:** a member who has opened nothing sees Home's card with 902.
    - **Continue learning:** open 904 from the library, go back to Home, and the card shows 904.
    - **Next module:** on 904 press "Mark as completed"; Home falls back to the most recent other open module, or to Start with 902.
    - **All done:** mark 902 to 906 completed; Home shows "You have completed every module".
    - **No modules:** with nothing published, the card is hidden.
    - **X of N:** My Progress shows "N of 5 modules completed" with a bar.
    - **Saved and history:** Save 905, then open My Progress. Saved shows its title, domain, minutes, language and progress badge, and Learning history shows Opened and Completed entries with dates.
    - **Unpublished module:** as staff, unpublish 905 in `/app/admin/modules/`. The member's Saved shows "No longer available" with Remove only, Learning history and Recently viewed drop 905, and N becomes 4. Remove clears the row.
    - **Republish:** move back to draft, submit and publish again (point 4). Republishing needs a reviewer and approver.

61. **Not tried in a real browser.**  
    My Progress and the Home card are tested with fake-document tests (bar, hidden block, history labels, Saved rows, neutral row, Remove success, failure and 401, Hindi strings, no innerHTML). They have not been opened in a real browser, with a screen reader, or on a phone at 320px. CSS for the new rows uses existing variables and 44px buttons and links, but it has not been checked visually.

62. **Service worker stamp.**  
    `app/js/app.js`, `app/css/app.css`, `app/i18n/en.json` and `app/i18n/hi.json` are in the SHELL list and changed. `npm run stamp` was run, and `app/sw.js` is now `csl-app-shell-dd03dbad4ce41f1d`. Commit it with this step before any push. `js/progress-page.js` is not in the SHELL list, and `/app/progress` is never cached.

## Step 7: check-in result to module suggestions

63. **Every learning suggestion now uses the published-module rule.**  
    The check-in result's "Suggested free practices" list, the detailed report's resource list and Home's "Recommended for you" used to accept any `learning_items` row with `is_published` true and linked it to the generic `/app/learn/`. They now accept only modules with `publication_status` published, `is_published` true and `access_level` `free_member` (in the query and again in the code), and link to `/app/learn/module/?m=<slug>`. Older `test-learn-*` articles therefore no longer appear in those lists. A report generated earlier that listed such an article now shows "No longer available" for that line. The library and "Learn" navigation links to `/app/learn/` (Home's Explore card, the onboarding suggestions, the "all done" card) are library links, not item suggestions, and are unchanged.

64. **Learn more is for signed-in members only.**  
    Module pages are member-only, and skipping completed modules needs the member's identity, so guests see the result without the block (and without any extra database read). The block shows at most 3 modules for one area. That area is the one picked in question 31 ("Which area of your life would you like to work on first right now?"). If the person picked "Not decided yet" or skipped the question, it is the highest-scored area instead, with ties going to the earlier area in the usual order. If every area scores 0 or has too few answers, there is no area and no block. Nothing else from the check-in is used, and there are no typed answers in the check-in.

65. **Nothing new is stored.**  
    The block is worked out each time the result page loads and is never saved: no new table, no new column, no analytics event, nothing sent to ad platforms. The existing stored report resources are unchanged. The wording names only the area ("Because you looked at: Rest and Energy") and adds "Optional learning modules. They are not a diagnosis or medical advice."

66. **The map lives in `recommendation_map`, set from the admin screen.**  
    Each ticked area is one row: `map_key` `checkin_module`, `source_kind` `tag`, `source_value` `checkin:<area>`, `target_kind` `learning_item`, `target_ref` the module slug, `weight` 0. Saving replaces that module's `checkin:*` tag rows (whatever their `map_key`) and touches no other row. It adds the new rows first and then deletes the old ones by id, so a failure part-way leaves an extra area, never a missing one (as in point 2). The audit row `module_checkin_areas` holds only `area_count`, `added_count` and `removed_count`. Areas can be set on a module in any status; they only take effect while it is published. Order on the result page: highest weight first (only a seeded row could have a weight), then library sequence. Home's "Recommended for you" ignores `checkin:` rows.

67. **The check-in result route was not run end to end.**  
    `/api/checkin/result/<id>` builds the result with its own Supabase client, so the tests drive `attachCheckinLearnMore` (the step the route adds) directly, over the Supabase store and a PostgREST double. A Vercel-style routing test checks that the route is still reached at its rewritten address. The route catches any error from the block and still returns the result, logging only `checkin_result:learn_more_failed`. Not tried on csl-test or in a real browser, and it needs the Part 7 migrations there.

68. **What to tick on csl-test, and how to land on each area.**  
    With the `zz-lib-*` modules seeded and published (point 60), sign in as staff with MFA, open `/app/admin/modules/`, open each module and use "Check-in areas" then "Save check-in areas":

    | Module | Tick |
    | --- | --- |
    | `zz-lib-understanding` (902) | Thinking Patterns, Emotional Patterns, Rest and Energy |
    | `zz-lib-living` (903, Hindi) | Rest and Energy |
    | `zz-lib-meaning` (904) | Rest and Energy, Intention to Action |
    | `zz-lib-relationships` (905) | Relationships and Personal Boundaries |
    | `zz-lib-future` (906) | Decisions and Direction |

    Then sign in as a synthetic test member, take the Life Reset Check-in, and on question 31 choose:
    - **Thinking** for Thinking Patterns: 902.
    - **Emotions** for Emotional Patterns: 902.
    - **Sleep and energy** for Rest and Energy: 902, 903 and 904. Four areas point at Rest only if you also tick it on 906; then still only 3 show, in sequence order.
    - **Relationships** for Relationships and Personal Boundaries: 905.
    - **Habits** for Intention to Action: 904.
    - **Life direction** for Decisions and Direction: 906.
    - **Not decided yet**: the highest-scored area is used. Answer the Rest questions with "8–14 days" and the others with "Never" to land on Rest.

    To see the other states: mark 902 as completed on its module page and check-in again with Thinking (no block, because nothing is left); unpublish 905 and choose Relationships (no block); sign out and open a result (no block). The Hindi module 903 shows its title in Hindi; switch the app to Hindi to see the block's own labels in Hindi.

69. **Home reads the module index once.**  
    The Continue learning card and the recommendations now share one published-module index read per Home request, and recommendation targets are looked up in it instead of one `getLearningItemBySlug` call per map row. The "newest modules" fallback is still a separate small read.

70. **Not tried in a real browser.**  
    The result block and the admin "Check-in areas" section are tested with fake-document tests (cards, links, hostile titles as text, hidden when empty, Hindi labels, save, refusals, 403 and 401, no module:edit). They have not been opened in a real browser, with a screen reader, or on a phone at 320px. The cards use existing variables, 44px minimum height and a visible focus ring.

71. **Service worker stamp.**  
    `app/css/app.css`, `app/i18n/en.json` and `app/i18n/hi.json` are in the SHELL list and changed. `npm run stamp` was run, and `app/sw.js` is now `csl-app-shell-f5b65867f060845a`. Commit it with this step before any push. `js/checkin-result.js`, the result page HTML and the admin files are not in the SHELL list.

## Step 8: public knowledge hub, learning overview, SEO and sitemap

72. **Rendering only the knowledge pages.**  
    The committed public HTML has drifted from `scripts/render-site.mjs` output (most pages by one whitespace line; the ten legacy `/practices/<slug>` pages, the guidance pages, membership and login/register by more, because other scripts edited them later). A full render would rewrite all of them. Step 8 therefore added `node scripts/render-site.mjs --only=knowledge/index.html,knowledge/learning/index.html`, which writes just the named pages and skips `robots.txt` and the app shell. Only those two pages were regenerated. Bringing the generator and the other committed pages back in line is a separate clean-up.

73. **The sitemap lists only indexable 200 pages, on the production host.**  
    The ten `/practices/<slug>` addresses were removed because `vercel.json` redirects them (308) to `/guided-practices/<slug>`. `/practices` itself stays: it has no redirect, returns the static "Public practices" page and has its own canonical. It duplicates `/guided-practices/`; deciding whether to 301 it is a separate decision (a URL is never removed without a redirect plan). `/guided-practices` is now listed as `/guided-practices/`, the canonical the list page actually serves. `/knowledge/learning` was added. The sitemap now always uses `https://curesoullife.org`, the host every static canonical uses; before, it used `AUTH_REDIRECT_BASE` / `SITE_URL`, so a Preview deployment listed its own host. Published practice landing pages still build their canonical from that environment value, which is the production host in production.

74. **`/practices` and `/my-account`, `/login`, `/register` stay in the sitemap.**  
    They return 200 with no noindex and were listed before. `/my-account` is a Coming Soon page and login/register are sign-in screens, so they add little to search; noindexing them would be a content decision, not done here.

75. **No Hindi version of the public pages.**  
    Public pages are English (`<html lang="en">`) with Hindi phrases marked `lang="hi"`. There is no `hreflang` because there are no Hindi URLs. The five domains show their Hindi titles from the knowledge_domains migration (a test keeps them in sync).

76. **Structured data and social tags.**  
    The site already used JSON-LD on published practice landings (a plain `WebPage`). The two knowledge pages follow that: one `WebPage` block with `isPartOf` (WebSite), `publisher` (Organization: name and URL only, no logo, address or social profiles) and a `BreadcrumbList` that matches the visible breadcrumb. No medical, review or rating schema. Twitter tags (`summary` card, title, description) were added to these two pages only; no other public page has them yet. Neither page has an `og:image`, like the other non-blog pages.

77. **New DRAFT COPY waiting for approval.**  
    The perspectives line, the general learning line, the seven knowledge-type explanations, the five review steps, the reflection and progress lines and the new access note are marked `DRAFT COPY (Part 7 Step 8` in `scripts/render-site.mjs` and listed in `app/i18n/HI-REVIEW.md` for Sarvesh. The old "Join Free is Coming Soon." line on `/knowledge` was replaced, because joining is live.

78. **The review steps describe modules, not blog posts.**  
    "Reviewed before it is published" describes the module publish rule (author, reviewer, last-reviewed date, rights, approval, named expert when required), which the database enforces. The existing `/blog` articles were not written through that process, and the page does not say they were.

79. **Reachability.**  
    `/knowledge/learning` is linked from two places on `/knowledge`: the "What the knowledge library is" card and the Learning Library section. No other page links to it yet. From the home page it is two clicks: home links to `/knowledge` in several places. The shared header and footer were not changed, because that would rewrite every public page (point 72).

80. **Not checked on a real deployment.**  
    The sitemap, redirects and static routing are tested by simulating Vercel's order (redirects, then files, then rewrites) from `vercel.json`. The pages were not opened in a real browser, on a phone at 320px, with a screen reader, or in Google's Rich Results test. `scripts/check-links.mjs` was already failing before this step (it treats root-relative links such as `/js/csl-analytics.js` as missing and is not part of `npm test`); the new route was added to its list, and the new `tests/public-knowledge-seo.test.mjs` does the link check for the two pages.

81. **Service worker stamp.**  
    No file in the SHELL list changed. `npm run stamp` was run and `app/sw.js` stayed `csl-app-shell-f5b65867f060845a`.

## Step 9 (first round): migration written, label wording softened

82. **Step 9 migration is written but NOT applied.**  
    `supabase/migrations/20261222100000_part07_step9_pathway_ip_columns.sql` adds `learning_pathways.language` and `updated_at`; `ip_assets.asset_type`, `status`, `reference_number`, `notes` and `archived_at`, plus checks on all of them; a `CSL-IP-###` format check and a lock on `asset_code`; an `updated_at` trigger for both tables; and the new `ip_asset_practice_links` table. It waits for review and has not been run on csl-test or any other database. Like every Part 7 migration it needs the Step 1 files applied first. `supabase/verify/part07_step9_verify_combined.sql` is the read-only check to run afterwards (61 rows, all should be `passed = true`).

83. **Practice links are a separate table, not a column on `ip_asset_links`.**  
    `ip_asset_links.learning_item_id` is part of that table's primary key, so it can never be NULL. A practice-only row there would need the primary key dropped, which is not additive. `ip_asset_practice_links (ip_asset_id, practice_id)` has its own primary key, so an asset can be linked to the same practice only once, and modules stay in `ip_asset_links`.

84. **No `updated_at` trigger existed in Part 7.**  
    Module saves set `updated_at` from the app. Step 9 adds `part07_touch_updated_at()`, the same `NEW.updated_at := now()` step the Part 6 practices trigger uses, for `learning_pathways` and `ip_assets` only. `learning_items` is unchanged.

85. **IP codes stop at CSL-IP-999.**  
    The format check allows three digits, like module codes. The server will generate the next number (highest + 1); if two staff create an asset at the same moment, the unique rule refuses the second and the server tries the next number.

86. **Checked in PGlite only.**  
    The migration and the verify file were run against the in-memory PGlite copy used by the RLS tests (all earlier migrations, then Step 9 twice), with 42 behaviour checks: allowed and refused values, the registered-needs-reference rule, length limits, the code lock, `updated_at` moving, duplicate links refused, links deleted with the asset, members refused. PGlite is close to Supabase Postgres but not identical.

87. **Knowledge-type labels are optional; the public wording now says so.**  
    The three sentences on `/knowledge` and `/knowledge/learning` that said every module carries labels now say a module can carry them (DRAFT COPY, listed in `app/i18n/HI-REVIEW.md`). Only those two pages were regenerated, with `--only`. The admin module editor shows a reminder when no label is ticked; it never disables Save or Publish, and labels are still not part of the publish gate.

## Step 9 (second round): learning pathways and the IP register

88. **Built against the Step 9 migration, which I have not applied.**  
    Every new select and write uses only columns from `20261222100000_part07_step9_pathway_ip_columns.sql` and the earlier migrations. `tests/api/pathways-ip-supabase-store.test.mjs` runs the pathway admin, member pathway and IP services over the real Supabase store against the PostgREST double, whose columns are read from `supabase/migrations`, and fails on any unknown column. Until the migration is on csl-test, the new admin actions and member views will return server errors there (the old columns `language`, `asset_type`, `status`, `archived_at` and the `ip_asset_practice_links` table do not exist yet).

89. **Pathway admin is a sibling page, `/app/admin/pathways/`, not a section of the modules page.**  
    Each admin area in this project is one static page with its own script (members, dashboard, practices, modules). The modules page and `js/admin-modules.js` (about 1,460 lines) are already the largest; a separate page keeps them unchanged and lets the pathways screen load only what it needs. The actions still go to `/api/admin/modules` (`pathway_*`), so no route or function was added.

90. **Saving the module list is two writes, not one transaction.**  
    `pathway_set_modules` first claims the pathway (a guarded update on `updated_at` and status, so a stale page gets 409), then deletes the rows that left the list and upserts the rest with their new positions. If the second write fails, the pathway's `updated_at` has moved but the list is unchanged; the admin sees an error and can save again. The `(pathway_id, position)` uniqueness is deferred to the end of each statement, which is what lets one upsert swap positions. This behaviour was checked in PGlite for the migration, but the PostgREST upsert path was only exercised in the double.

91. **Status changes only through the workflow buttons.**  
    Save never changes a pathway's status. Draft → Submit for review (needs a title, a slug and at least 2 modules of any status) → Publish (also needs at least 2 modules that are published free_member modules right now, and no `[REVIEW NEEDED]` in the title or summary) → Unpublish. Archive from any state; Back to draft (module:review) from in review, unpublished or archived. The slug is locked while published, archived pathways cannot be edited, and a published pathway cannot be cut below 2 published modules (unpublish first).

92. **What members see in a pathway.**  
    A pathway appears only while it is published. Inside it, a module appears only while it is a published free_member module; the rest are skipped and not counted, so "X of N completed" can change when a module is unpublished. A published pathway whose modules are all unpublished disappears from the list and its page returns the same 404 as a missing one. "Completed" means the member pressed Mark as completed on the module page (the Part 7 Step 6 rule); nothing else counts.

93. **No database rule ties a pathway's publish state to its modules.**  
    The "at least 2 published modules" rule is checked by the server when publishing; if modules are unpublished later, the pathway stays published and members simply see fewer modules (point 92). The admin list shows "N (P published)" so staff can spot this.

94. **IP register: what is and is not exposed.**  
    The register screen and API use `title`, `asset_type`, `status`, owner (stored in `legal_entity`), `reference_number`, `notes`, `archived_at` and the two link tables. The older Part 7 Step 1 columns (`original_script_reference`, `author`, `contributors`, `created_on`, `first_published_on`, `copyright_owner`, `source_references`, `media_master_location`, `license`, `derivative_notes`) are left untouched and are not shown or exported. The owner field is free text with no default; nothing pre-fills an entity name.

95. **IP codes and status.**  
    The server gives each new asset `CSL-IP-` + (highest existing number + 1), three digits, retrying up to 5 times if two staff create at the same moment; past 999 it refuses with `code_full`. The code is never accepted from the browser (the update allow-list does not contain it, and the database lock refuses a change). New assets start as `claimed`; `registered` is only set when staff choose it, and needs a reference number (checked in the page, the server and the database).

96. **The secret check on IP text is a heuristic.**  
    Text that looks like a private key, a Stripe-style key, a JWT, an AWS access key, the words `service_role` or `password:` is refused. It catches obvious mistakes only; the notes hint tells staff never to put secrets in the register. "Human Operating System" followed by ® or (R) is refused; ™ is accepted.

97. **IP CSV export.**  
    Export downloads the assets shown by the current filter (current, current and archived, or archived only) as `ip-register-YYYY-MM-DD.csv`, `no-store`, with every cell passed through the Part 6 `csvCell` helper (cells starting with `=`, `+`, `-`, `@`, tab or carriage return get a leading apostrophe). Linked modules appear by module code and practices by slug. The export writes an audit row with the row count only.

98. **The IP link pickers list every module and practice, any status.**  
    An asset can be linked to a draft module or an unpublished practice. Archived modules are also listed. At most 100 module links and 100 practice links per asset.

99. **Menus are not permission-aware.**  
    "Pathways" and "IP Register" were added to the menu on all six admin pages. Staff without ip:manage still see the link; the IP page then shows "No access to the IP Register" and loads nothing. A member or signed-out visitor gets the same staff gate as the other admin pages.

100. **Member strings and Hindi.**  
    New member strings (`learn.pathways*`, `learnModule.partOf`, `learnPathway.*`) are in `en.json` and `hi.json` and listed in `app/i18n/HI-REVIEW.md` with a first-draft Hindi ("पथ" for pathway). Pathway titles and summaries are shown as staff typed them, with `lang` set from the pathway's language. The admin screens are English only. `hi.json` was already missing four `dashboard.entry*` keys before this step; that is unchanged.

101. **Generated pages.**  
    `/app/learn/`, `/app/learn/module/` and the new `/app/learn/pathway/` come from `scripts/render-app.mjs`. The generator was run and the two pages it rewrites differently from the committed versions (`app/practices/index.html`, `app/assessment/index.html`, which were edited by hand after earlier generations) were restored with `git checkout`, so only the three learn pages changed.

102. **Service worker stamp.**  
    `js/auth-api.js`, `app/i18n/en.json` and `app/i18n/hi.json` are in the SHELL list and changed. `npm run stamp` was run: `app/sw.js` is now `csl-app-shell-2637ff7adf758aec`. The new pages and scripts are not in the SHELL list.

103. **Not checked on a real deployment.**  
    Nothing in this step was run against Supabase or Vercel. The pages were tested with a fake DOM (rendering, clicks, text-only output), not in a real browser, on a phone at 320px or with a screen reader. The admin page tests send each call through the real `/api/admin` router (session, MFA, CSRF, permissions) over the memory store.

## Step 10: learning analytics, monthly learning report and clean-up

104. **Step 10 migration approved, not applied by me.**  
    `supabase/migrations/20261223100000_part07_step10_learning_analytics.sql` adds the `learning_analytics_events` table and the two report functions `learning_analytics_monthly` and `learning_analytics_monthly_totals`. It was approved as written and will be applied to csl-test by the project owner. `supabase/verify/part07_step10_verify_combined.sql` is the read-only check to run afterwards (28 rows, all should be `passed = true`); all 28 passed in PGlite. Until it is applied, recording fails quietly (member actions still work and nothing is recorded) and the learning report returns a server error.

105. **The anonymous id.**  
    Each row holds a 32-character code instead of the member: `HMAC-SHA256(key, member id)`, where the key is `HMAC-SHA256(SESSION_SECRET, "learning-analytics-v1")`. No new environment variable. `SESSION_SECRET` is already required in Preview and Production (production refuses to start with the `dev-` default). The code is pseudonymous: the same learner always gets the same code, which is what lets the report count learners and returning learners, but nobody can turn it back into a member without the secret. It is never shown on the report screen, never put in the CSV or the audit log, and never listed. The report functions return counts per module only. Changing `SESSION_SECRET` gives every learner a new code, so for that month a learner can be counted twice and a resume can look like a new learner.

106. **No usable secret means nothing is recorded.**  
    If `SESSION_SECRET` is missing, empty or the `dev-` default, the code is not made, nothing is written and the member's action (open, complete, save, practice click) still succeeds. The raw member id is never used as a fallback. A failing database write is caught and ignored the same way; it is never logged.

107. **Estimated minutes count a re-completion on a later day twice.**  
    Estimated learning minutes = each completion × the module's estimated minutes. A member who marks a module completed, then not completed, then completed again on a later day creates two `module_complete` rows, so the module's minutes are counted twice. Same-day repeats count once. Completions of modules with no estimated minutes add nothing; the report says how many there were.

108. **No small-count suppression (as Part 6).**  
    The report is staff-only and the member base is small at launch, so counts are shown as they are. Groups and modules with no events are left out. There is never a row per person. The page and the CSV both say "Small counts come from very few members. Treat them as indicative." Revisit suppression for the breakdown tables (domain, language, knowledge type, pathway) when the member base grows.

109. **No backfill.**  
    The table starts empty when the migration is applied. Earlier opens, saves and completions (in `member_activity_events`, which holds the member id) are not copied in. Test members' rows on csl-test must be deleted before launch with the other test data.

110. **Deleted accounts keep their anonymous rows.**  
    As in Part 6, deleting an account does not delete its learning analytics rows, because nothing in them points to the account. Decide with Sarvesh whether that is acceptable for the privacy policy.

111. **Two older activity gaps: fixed in the Part 7 loose ends.**  
    Before: the generic `action: "event"` on `/api/member/activity` stored whatever `metadata` object the browser sent in `member_activity_events`, and a save with an empty key returned 200 and wrote a `content_saved` event without saving anything. Both were Part 4 behaviour. Now (`api/_lib/activity-service.js`, tests in `tests/api/activity-strict-input.test.mjs`):
    - **Event metadata is an allow-list.** Only `playback_delta_seconds` (whole seconds, 0 to 3,600) and `position_seconds` (0 to 86,400) are stored, read from the request or from inside `metadata`; anything that is not a number becomes the default (0 and empty). Every other key is dropped. These are the only metadata the pages send (the practice session, Home's `dashboard_view`); no page sends a `metadata` object.
    - **No other browser text is stored with an event.** `subject_kind` must be `practice`, `learning_item`, `lesson` or `dashboard` (otherwise 422). `subject_key` must be a slug of lower-case letters, digits and hyphens, at most 120 characters (otherwise 422). An event for a practice that does not exist is 422, like an unpublished learning item already was. The browser's `subject_id` and `occurred_at` are ignored: the id comes from the store lookup and the time from the server. A `dedupe_key` with anything other than letters, digits and `_ . : -`, or longer than 220 characters, is replaced by the server's own day key.
    - **Position `reason`** is stored as `via` only if it is one the players send (`interval`, `pause`, `seek`, `ended`, `exit`, `complete`, `position`); anything else is stored as `position`.
    - **Save.** A missing, empty, malformed or unknown key, an unknown item kind, or a practice given only by id is 422 `validation`, and nothing is written: the `content_saved` event is now written only after the save succeeds (point 32 said it was written first). Saving a learning item by its id still works when no key is sent.
    - **Recently viewed (`view`) for practices** looks the practice up by its slug only; a browser-sent practice id is ignored, so a practice given only by id is 422. Learning items are unchanged.
    - Not changed: `unsave` still accepts the item id (My Progress removes a "No longer available" module by id), and only ever deletes the signed-in member's own row.

112. **What the report counts.**  
    Months are UTC. "Published modules (now)" is today's count, not the count at the end of the chosen month. "Active learners" = different codes with any event in the month. "Returning learners" = codes with events on 2 or more different days in the month. "Repeat learning" = `learning_resume` events and the number of codes with one. Completion rate = completions ÷ starts in the month, so it can be over 100% when members finish modules they started in an earlier month. A module with two knowledge-type labels, or in two pathways, counts under each; the breakdown totals can therefore be larger than the tiles.

113. **The report lives in `/api/admin/modules`.**  
    `GET /api/admin/modules?view=report&month=YYYY-MM` (and `&format=csv`) needs module:review, checked before anything is read. The month must be one of the last 12 (UTC); anything else is 422. The CSV export writes one audit row (`learning_report_export`) holding the month and four counts only. Viewing the report writes no audit row. No new function, route file or rewrite (one segment after `/api/admin`); the function count stays 9.

114. **Event dedupe is per module, code and UTC day.**  
    The table's primary key is (event name, module, code, date), and writes use "insert, ignore duplicates". So each kind of event counts at most once per member, module and day, whatever the page does.

115. **`module_start` is once ever; earlier opens count as resumes.**  
    `module_start` is written only when the member's `lesson_start` activity event for that module is new, and that event's dedupe key (`lesson_start:module:<slug>`) has no date, so it happens once per member per module, ever. Members who opened a module before the Step 10 migration already have that event, so their next open is a `learning_resume` (if the module is not marked completed), not a start.

116. **Practice referrals count clicks.**  
    `related_practice_open` is sent when a member clicks a related practice on a module page (`keepalive` request, navigation is never held up). It is recorded only if the practice is published and linked to that published module. A middle-click or "open in new tab" from the context menu sends no click event and is not counted. Whether the practice was then played is not tracked here.

117. **"Learning report" is on every admin menu.**  
    Added to all seven admin pages. Like point 99, staff without module:review still see the link; the page then shows "No access to the learning report" and loads nothing.

118. **Report page not tried in a real browser.**  
    Tested with the fake DOM through the real admin router (tiles, note, 12 months, month change, CSV, 403, gate, MFA box, hostile titles shown as text). Not opened in a real browser, on a phone at 320px or with a screen reader. The tiles use a wrapping grid and the tables reuse the module table's phone layout.

119. **The four old test failures were stale tests.**  
    - `tests/access-rules.test.mjs` (2): still expected public practices at `/practices/<slug>/` with a Coming Soon page. Part 6 moved them to `/guided-practices/<slug>/` and the old pages became redirect stubs, with permanent redirects in `vercel.json`. The tests now check the new address, the redirect stubs and the redirects.
    - `tests/account-me.test.mjs`: expected the label "Free Member". Part 4 changed it to "Free member" (commit `0b39054`), which the server, roles and `en.json` use. The fallback in `js/account.js` still says "Free Member" and is only used if the server sends no label; left unchanged.
    - `tests/roles-entitlements-mfa.test.mjs`: the test's fixed clock is earlier than today, and the memory store sets an entitlement's start time from the real clock, so the new entitlement looked as if it had not started yet. The test now gives `starts_at` from its own clock. The real store uses the database default, so this was not a code bug.

120. **Service worker stamp.**  
    `js/auth-api.js` and `js/member-activity.js` are in the SHELL list and changed. `npm run stamp` was run: `app/sw.js` is now `csl-app-shell-bc20f296dd41b3f4`. Commit it with this step before any push. `js/learn-module.js`, the report page, its script and `css/admin-modules.css` are not in the SHELL list.

## Part 7 loose ends

121. **Free Learning Library versus paid Academy (DRAFT COPY).**  
    `/knowledge/learning` and `/academy` each gained one line saying the Learning Library is free for members and stays free, and the Academy is a separate, paid offering that is not part of it (approval checklist point 10). No dates, prices, certificates or features. Both lines are constants in `scripts/render-site.mjs` marked `DRAFT COPY (Part 7 loose ends` and listed in `app/i18n/HI-REVIEW.md`. Only those two pages were regenerated with `--only`. Regenerating `/academy` also re-indented one line of the existing GA4 script in its head (the generator drift in point 72); that line was put back as committed so the page's only change is the new sentence.

122. **Stricter activity input: what to watch for.**  
    Point 111 lists the rules. Every payload the current pages send was replayed through the real route in `tests/api/activity-strict-input.test.mjs` (Home's `dashboard_view`, the practice session's start, resume and complete events, the save buttons on the practice library, practice player, learning library and module page, Remove by id on My Progress, position saves with every player reason, view and restart). The Part 6 practice player's own analytics go to `/api/member/practice-play` and the check-in records its events through its own service, so neither is affected. Any older cached page still sending a malformed key would now get 422 instead of 200; no current page does. Service worker stamp: no SHELL file changed, `app/sw.js` stays `csl-app-shell-bc20f296dd41b3f4`.
