# Part 07 cost note

What the Learning Library (Part 7) runs on, what it adds, and when it would push the project onto a paid plan. No prices are given here on purpose: **check the current Vercel and Supabase pricing pages** before deciding, because plans and limits change.

## No AWS

Part 7 uses no AWS service. Nothing is stored in S3, nothing runs on Lambda directly, and there is no AWS key in the project. Media rules stay as in Part 6: private Supabase Storage buckets behind the storage adapter, or a YouTube video id played from `youtube-nocookie.com`.

## What runs where

| Piece | Where it runs | Plan today |
| --- | --- | --- |
| Public pages, `/app/` pages, scripts and styles | Vercel static hosting | Vercel Pro |
| `/api` (9 serverless functions; limit 12) | Vercel functions | Vercel Pro |
| Database (members, modules, progress, pathways, IP register, anonymous analytics) | Supabase Postgres | Supabase free tier |
| Private media (Part 6 practice audio and captions) | Supabase Storage, private buckets | Supabase free tier |
| Module video | YouTube (embedded from `youtube-nocookie.com`) | No cost to CureSoulLife |
| Sign-in emails | Resend is not connected yet | Not yet |

## What Part 7 adds

- **No new Vercel function.** All Part 7 routes live in the existing catch-all files. The function count stays at 9. The admin function's `maxDuration` is 120 seconds for CSV imports.
- **Database tables and columns, all small:**
  - module columns on the existing `learning_items` table (written content up to 20,000 characters per module);
  - `knowledge_domains` (5 rows), `hos_dimensions` (9 rows) and the module link tables;
  - module revisions (one row per published change, holding a copy of the module);
  - learning pathways and the IP register with their link tables;
  - `learning_analytics_events` (Step 10), the only table that grows with daily use.
- **No media storage.** Modules use YouTube ids only, so Part 7 adds nothing to Supabase Storage today.
- **Database calls per page.** The member library, module page and Home each make a handful of small reads. Home was measured at 24 requests in 10 rounds over the test double (known issues, point 57). Not timed on Supabase.

### How fast the analytics table grows (rough estimate)

One row is about 250 bytes including its three indexes. Each member makes at most one row per kind of event, per module, per day.

| Daily learners | Rows per day (about 2 to 3 each) | Growth per month |
| --- | --- | --- |
| 1,000 | 2,000 to 3,000 | about 15 to 25 MB |
| 5,000 | 10,000 to 15,000 | about 75 to 110 MB |
| 10,000 | 20,000 to 30,000 | about 150 to 225 MB |

These are estimates from the column sizes, not measurements. There is no automatic clean-up of old rows yet; how long to keep them is a decision for Sarvesh (a yearly delete of rows older than 13 months would keep the 12-month report working).

## Limits that would force a paid Supabase plan

Check the current figures on the Supabase pricing page. The ones that matter for Part 7 are:

- **Database size.** The free tier has a small database size cap (it has been 500 MB). The analytics table is the part most likely to reach it, followed by module revisions.
- **Storage size.** The free tier includes a small amount of file storage (it has been 1 GB). Part 6 practice audio already uses it. Part 7 adds nothing until hosted media is built.
- **50 MB per file.** The free tier refuses uploads larger than 50 MB. A 10-minute 1080p video is usually larger than that, so **hosted video is not possible on the free tier**. Audio practices fit.
- **Bandwidth (egress).** Serving files from Storage counts against a monthly allowance. Hosted video would use it up quickly; YouTube does not.
- **Pausing.** Free projects can be paused after a period of no activity. A production site must not run on a project that can pause.

## Trigger points

Move to a paid Supabase plan (and review the Vercel plan) when any of these happens:

1. **About 5,000 to 10,000 daily users**, or the database passes about 70% of the free cap, whichever comes first. At that point the analytics table alone can add 75 to 225 MB a month.
2. **Hosted video is needed** in modules or practices (the 50 MB file limit and bandwidth).
3. **Before production launch**, so the project cannot be paused and has daily backups (check what each plan includes).

Until then, the free tier is enough for csl-test and for a small launch, as long as old analytics rows are cleared on a schedule.

## Not covered here

- Resend (sign-in email) costs, when it is connected.
- Payments, Daily Member content and certificates (Part 10).
- Any price. Check current pricing.
