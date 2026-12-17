# Part 06 known issues

These items are accepted as deferred cleanup. Do not treat them as closed.

## KNOWN_ISSUES

1. **Video can still overflow the player frame on the Vercel test site.**  
   A wide or tall practice video can still push the player card past the frame on the deployed preview, even after the local CSS constrain work.

2. **Captions do not load on the Vercel test site.**  
   Captions fail on the deployed preview. The server log line `[csl-captions] failed <reason>` records why, using one of: `not_published`, `no_access`, `no_caption_key`, `storage_error`, `not_webvtt`, `too_large`.
