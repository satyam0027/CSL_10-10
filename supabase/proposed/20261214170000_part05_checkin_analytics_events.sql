-- PROPOSED — NOT APPLIED. Lives outside supabase/migrations on purpose.
-- Move into supabase/migrations only after review.
--
-- Part 05 Step 9: anonymous check-in analytics.
-- Additive: one new table. No existing table, policy or grant is changed.
--
-- A row can hold ONLY: an event name from a fixed list, a question number,
-- an anonymous id and a timestamp. There is no column for an answer, a score,
-- free text, a user id or an attempt id.

CREATE TABLE IF NOT EXISTS public.checkin_analytics_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_name text NOT NULL
    CHECK (event_name IN (
      'checkin_started',
      'question_answered',
      'question_skipped',
      'checkin_completed'
    )),
  question_number smallint
    CHECK (question_number IS NULL OR (question_number >= 1 AND question_number <= 33)),
  anon_id text NOT NULL
    CHECK (anon_id ~ '^[a-f0-9]{32}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  -- A question number goes with answered/skipped events and with nothing else.
  CONSTRAINT checkin_analytics_question_matches_event CHECK (
    (event_name IN ('question_answered', 'question_skipped')) = (question_number IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS checkin_analytics_events_created_idx
  ON public.checkin_analytics_events (created_at DESC);
CREATE INDEX IF NOT EXISTS checkin_analytics_events_anon_idx
  ON public.checkin_analytics_events (anon_id);

COMMENT ON TABLE public.checkin_analytics_events IS
  'Anonymous check-in funnel events: event name, question number, anonymous id, timestamp only. No answers, scores, free text or user ids. Server (service_role) only.';

-- Same lock-down as the other Part 5 attempt tables: RLS on, no anon/authenticated access.
ALTER TABLE public.checkin_analytics_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.checkin_analytics_events FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.checkin_analytics_events FROM PUBLIC;
REVOKE ALL ON TABLE public.checkin_analytics_events FROM anon;
REVOKE ALL ON TABLE public.checkin_analytics_events FROM authenticated;
GRANT ALL ON TABLE public.checkin_analytics_events TO service_role;
