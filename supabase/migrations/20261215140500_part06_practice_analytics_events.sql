-- Part 06 migration — NOT APPLIED YET. Apply to csl-test only after review.
--
-- Part 06 Step 2f: anonymous practice analytics.
-- Columns: event name, practice id, anonymous id, time.
-- No user id, no search text, no free-text payload.

CREATE TABLE IF NOT EXISTS public.practice_analytics_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_name text NOT NULL
    CHECK (event_name IN (
      'practice_open',
      'practice_play',
      'practice_pause',
      'practice_complete'
    )),
  practice_id uuid NOT NULL REFERENCES public.practices (id) ON DELETE CASCADE,
  anon_id text NOT NULL
    CHECK (anon_id ~ '^[a-f0-9]{32}$'),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS practice_analytics_events_created_idx
  ON public.practice_analytics_events (created_at DESC);

CREATE INDEX IF NOT EXISTS practice_analytics_events_practice_idx
  ON public.practice_analytics_events (practice_id, created_at DESC);

CREATE INDEX IF NOT EXISTS practice_analytics_events_anon_idx
  ON public.practice_analytics_events (anon_id);

COMMENT ON TABLE public.practice_analytics_events IS
  'Anonymous practice events: event name, practice id, anonymous id, timestamp only. No user id, no search text. service_role only.';

ALTER TABLE public.practice_analytics_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.practice_analytics_events FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.practice_analytics_events FROM PUBLIC;
REVOKE ALL ON TABLE public.practice_analytics_events FROM anon;
REVOKE ALL ON TABLE public.practice_analytics_events FROM authenticated;
GRANT ALL ON TABLE public.practice_analytics_events TO service_role;
