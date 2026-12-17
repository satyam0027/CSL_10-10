# Part 06 known issues

These items are accepted as deferred cleanup. Do not treat them as closed.

## KNOWN_ISSUES

1. **Video can still overflow the player frame on the Vercel test site.**  
   A wide or tall practice video can still push the player card past the frame on the deployed preview, even after the local CSS constrain work.

2. **Captions do not load on the Vercel test site.**  
   Captions fail on the deployed preview. The server log line `[csl-captions] failed <reason>` records why, using one of: `not_published`, `no_access`, `no_caption_key`, `storage_error`, `not_webvtt`, `too_large`.

3. **Monthly analytics needs migration `20261217160300_part06_step10_analytics_monthly.sql` on csl-test.**  
   Piece 4 reads only `practice_analytics_monthly` and `practice_analytics_monthly_totals`. If those functions are not applied, the admin Monthly report returns a store error. The migration was not applied in this piece.

4. **Month unique listeners cannot be added up from the per-practice rows.**  
   The same anonymous listener can open more than one practice. The totals strip and CSV TOTAL row use the totals function for that reason.

5. **Library cards still show category only.**  
   Template extras appear on the member player and the public landing page. They are not added to the library allow-list because the library does not display them.

6. **Service worker stamp is a manual pre-push step.**  
   Before every push that changes any file listed in the service worker SHELL list, run npm run stamp and commit app/sw.js. Do not add a buildCommand to vercel.json (it breaks the Vercel build).
