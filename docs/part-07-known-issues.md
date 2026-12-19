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

10. **No admin screen yet.**  
    Step 2B adds the admin pages. Until then the API is reachable only by staff/admin with MFA through `js/auth-api.js` (`adminModulesGet`, `adminModulesPost`).

11. **Service worker stamp.**  
    `js/auth-api.js` is in the SHELL list. `npm run stamp` was run and `app/sw.js` changed; commit it with this step before any push.
