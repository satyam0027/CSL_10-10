# Part 07 known issues

These items are accepted as deferred. Do not treat them as closed.

## KNOWN_ISSUES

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
    Save and Remove go through `POST /api/member/activity` (`save` / `unsave`, item kind `learning_item`, the slug as the key) with CSRF, like practice favourites. The server now saves or marks viewed only a published learning item; removing works whatever the status, so a module unpublished later can still be removed from Saved. A refused save now returns 422 instead of ok (for practices too), so the Save button does not claim success; the `content_saved` activity event is still written first, as before. The library never returns item ids.

33. **Saved items for unpublished modules stay in the table.**  
    If a module is unpublished after a member saved it, the saved row remains but the module disappears from the library and the Saved tab. Home and activity lists no longer show an unpublished learning item's title. Clearing those rows is not automated.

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
    It sets `declared_completed_at` for this member and module only, and "Mark as not completed" clears it (the module goes back to In progress). Both are idempotent. The measured `completed` column is not touched. `lesson_complete` is written only on the first completion ever (dedupe key `lesson_complete:module:<slug>`), so completing again after un-completing writes no new event. Home's "continue" list now skips modules the member marked completed and links modules to their page.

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
