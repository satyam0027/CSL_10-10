-- Part 07 migration — NOT APPLIED YET. Apply to csl-test only after review.
--
-- Part 07 Step 10: anonymous learning analytics, built the same way as Part 6
-- (practice_analytics_events + practice_analytics_monthly / _totals).
--
-- One row = one kind of event, one module, one anonymous learner, one UTC day.
-- Columns: event name, module id, anonymous id, date. No user id, no time of day,
-- no search text, no free text, no reflection or assessment answers, no health data.
-- The primary key keeps at most one row per event kind, module, learner and day,
-- so reloads and repeated clicks never inflate the counts.
--
-- The two report functions group in the database so the admin API never reads
-- raw event rows. Estimated learning minutes = completions x the module's
-- estimated_minutes (we do not measure watch or reading time). Months use UTC.

CREATE TABLE IF NOT EXISTS public.learning_analytics_events (
  event_name text NOT NULL
    CHECK (event_name IN (
      'module_start',
      'module_complete',
      'module_saved',
      'learning_resume',
      'related_practice_open'
    )),
  learning_item_id uuid NOT NULL REFERENCES public.learning_items (id) ON DELETE CASCADE,
  anon_id text NOT NULL
    CHECK (anon_id ~ '^[a-f0-9]{32}$'),
  event_date date NOT NULL DEFAULT ((now() AT TIME ZONE 'UTC')::date),
  CONSTRAINT learning_analytics_events_pkey
    PRIMARY KEY (event_name, learning_item_id, anon_id, event_date)
);

CREATE INDEX IF NOT EXISTS learning_analytics_events_date_idx
  ON public.learning_analytics_events (event_date);

CREATE INDEX IF NOT EXISTS learning_analytics_events_item_date_idx
  ON public.learning_analytics_events (learning_item_id, event_date);

COMMENT ON TABLE public.learning_analytics_events IS
  'Anonymous learning events: event name, module id, anonymous id, UTC date only. No user id, no time of day, no free text. One row per event, module, learner and day. service_role only.';
COMMENT ON COLUMN public.learning_analytics_events.anon_id IS
  'HMAC of the member id with a server secret (label learning-analytics-v1). Cannot be turned back into a member id.';

ALTER TABLE public.learning_analytics_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.learning_analytics_events FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.learning_analytics_events FROM PUBLIC;
REVOKE ALL ON TABLE public.learning_analytics_events FROM anon;
REVOKE ALL ON TABLE public.learning_analytics_events FROM authenticated;
-- Rows are written once and never changed, so service_role gets no UPDATE.
REVOKE ALL ON TABLE public.learning_analytics_events FROM service_role;
GRANT SELECT, INSERT, DELETE ON TABLE public.learning_analytics_events TO service_role;

-- Per-module counts for one month. Modules with no events that month are left out.
CREATE OR REPLACE FUNCTION public.learning_analytics_monthly(p_month date)
RETURNS TABLE (
  learning_item_id uuid,
  module_code text,
  module_slug text,
  module_title text,
  language text,
  knowledge_domain_slug text,
  knowledge_types text[],
  estimated_minutes integer,
  start_count bigint,
  complete_count bigint,
  saved_count bigint,
  resume_count bigint,
  practice_open_count bigint,
  learner_count bigint,
  estimated_learning_minutes bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  month_start date;
  month_end date;
BEGIN
  IF p_month IS NULL THEN
    RAISE EXCEPTION 'learning_analytics_monthly: month is required'
      USING ERRCODE = 'null_value_not_allowed';
  END IF;

  month_start := date_trunc('month', p_month::timestamp)::date;
  month_end := (month_start + interval '1 month')::date;

  RETURN QUERY
  SELECT
    li.id,
    li.module_code,
    li.slug,
    li.title,
    li.language,
    kd.slug,
    li.knowledge_types,
    li.estimated_minutes,
    COUNT(*) FILTER (WHERE e.event_name = 'module_start')::bigint,
    COUNT(*) FILTER (WHERE e.event_name = 'module_complete')::bigint,
    COUNT(*) FILTER (WHERE e.event_name = 'module_saved')::bigint,
    COUNT(*) FILTER (WHERE e.event_name = 'learning_resume')::bigint,
    COUNT(*) FILTER (WHERE e.event_name = 'related_practice_open')::bigint,
    COUNT(DISTINCT e.anon_id)::bigint,
    (
      COUNT(*) FILTER (WHERE e.event_name = 'module_complete')
      * COALESCE(li.estimated_minutes, 0)
    )::bigint
  FROM public.learning_analytics_events AS e
  JOIN public.learning_items AS li
    ON li.id = e.learning_item_id
  LEFT JOIN public.knowledge_domains AS kd
    ON kd.id = li.knowledge_domain_id
  WHERE e.event_date >= month_start
    AND e.event_date < month_end
  GROUP BY li.id, kd.slug
  ORDER BY li.module_code NULLS LAST, li.slug;
END;
$$;

-- Month totals, including distinct and returning anonymous learners.
CREATE OR REPLACE FUNCTION public.learning_analytics_monthly_totals(p_month date)
RETURNS TABLE (
  published_modules bigint,
  active_learners bigint,
  returning_learners bigint,
  repeat_learners bigint,
  start_count bigint,
  complete_count bigint,
  saved_count bigint,
  resume_count bigint,
  practice_open_count bigint,
  estimated_learning_minutes bigint,
  completed_without_minutes bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  month_start date;
  month_end date;
BEGIN
  IF p_month IS NULL THEN
    RAISE EXCEPTION 'learning_analytics_monthly_totals: month is required'
      USING ERRCODE = 'null_value_not_allowed';
  END IF;

  month_start := date_trunc('month', p_month::timestamp)::date;
  month_end := (month_start + interval '1 month')::date;

  RETURN QUERY
  WITH month_events AS (
    SELECT e.event_name AS ev, e.learning_item_id AS item, e.anon_id AS who, e.event_date AS day
    FROM public.learning_analytics_events AS e
    WHERE e.event_date >= month_start
      AND e.event_date < month_end
  ),
  learner_days AS (
    SELECT me.who, COUNT(DISTINCT me.day) AS days
    FROM month_events AS me
    GROUP BY me.who
  )
  SELECT
    (
      SELECT COUNT(*)
      FROM public.learning_items AS li
      WHERE li.item_kind = 'module'
        AND li.publication_status = 'published'
    )::bigint,
    (SELECT COUNT(*) FROM learner_days)::bigint,
    (SELECT COUNT(*) FROM learner_days AS ld WHERE ld.days >= 2)::bigint,
    (SELECT COUNT(DISTINCT me.who) FROM month_events AS me WHERE me.ev = 'learning_resume')::bigint,
    (SELECT COUNT(*) FROM month_events AS me WHERE me.ev = 'module_start')::bigint,
    (SELECT COUNT(*) FROM month_events AS me WHERE me.ev = 'module_complete')::bigint,
    (SELECT COUNT(*) FROM month_events AS me WHERE me.ev = 'module_saved')::bigint,
    (SELECT COUNT(*) FROM month_events AS me WHERE me.ev = 'learning_resume')::bigint,
    (SELECT COUNT(*) FROM month_events AS me WHERE me.ev = 'related_practice_open')::bigint,
    (
      SELECT COALESCE(SUM(COALESCE(li.estimated_minutes, 0)), 0)
      FROM month_events AS me
      JOIN public.learning_items AS li ON li.id = me.item
      WHERE me.ev = 'module_complete'
    )::bigint,
    (
      SELECT COUNT(*)
      FROM month_events AS me
      JOIN public.learning_items AS li ON li.id = me.item
      WHERE me.ev = 'module_complete'
        AND li.estimated_minutes IS NULL
    )::bigint;
END;
$$;

REVOKE ALL ON FUNCTION public.learning_analytics_monthly(date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.learning_analytics_monthly(date) FROM anon;
REVOKE ALL ON FUNCTION public.learning_analytics_monthly(date) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.learning_analytics_monthly(date) TO service_role;

REVOKE ALL ON FUNCTION public.learning_analytics_monthly_totals(date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.learning_analytics_monthly_totals(date) FROM anon;
REVOKE ALL ON FUNCTION public.learning_analytics_monthly_totals(date) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.learning_analytics_monthly_totals(date) TO service_role;

COMMENT ON FUNCTION public.learning_analytics_monthly(date) IS
  'Per-module monthly anonymous counts. Learning minutes are an estimate (completions x estimated_minutes). SECURITY DEFINER; service_role execute only.';
COMMENT ON FUNCTION public.learning_analytics_monthly_totals(date) IS
  'Month totals: published modules now, distinct and returning anonymous learners, event counts, estimated minutes. SECURITY DEFINER; service_role execute only.';
