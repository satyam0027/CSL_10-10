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
