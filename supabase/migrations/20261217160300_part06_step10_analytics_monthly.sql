-- Part 06 migration — NOT APPLIED YET. Apply to csl-test only after review.
--
-- Part 06 Step 10d: monthly practice analytics aggregates.
-- Groups in the database so the admin API does not read raw event rows.
-- Anonymous only: no user id, no search text, no discomfort notes.
-- Listening minutes are an estimate: complete_count * duration_seconds / 60.
-- Transfer bytes are an estimate: play_count * streaming_file_bytes when size is known.
-- Month bounds use UTC.

CREATE OR REPLACE FUNCTION public.practice_analytics_monthly(p_month date)
RETURNS TABLE (
  practice_id uuid,
  practice_slug text,
  practice_title text,
  duration_seconds integer,
  open_count bigint,
  play_count bigint,
  pause_count bigint,
  complete_count bigint,
  unique_listener_count bigint,
  streaming_file_bytes bigint,
  estimated_transfer_bytes bigint,
  estimated_listening_minutes numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  month_start timestamptz;
  month_end timestamptz;
BEGIN
  IF p_month IS NULL THEN
    RAISE EXCEPTION 'practice_analytics_monthly: month is required'
      USING ERRCODE = 'null_value_not_allowed';
  END IF;

  month_start := (date_trunc('month', p_month::timestamp) AT TIME ZONE 'UTC');
  month_end := month_start + interval '1 month';

  RETURN QUERY
  SELECT
    p.id,
    p.slug,
    p.title,
    p.duration_seconds,
    COUNT(*) FILTER (WHERE e.event_name = 'practice_open')::bigint,
    COUNT(*) FILTER (WHERE e.event_name = 'practice_play')::bigint,
    COUNT(*) FILTER (WHERE e.event_name = 'practice_pause')::bigint,
    COUNT(*) FILTER (WHERE e.event_name = 'practice_complete')::bigint,
    COUNT(DISTINCT e.anon_id)::bigint,
    m.streaming_file_bytes,
    CASE
      WHEN m.streaming_file_bytes IS NULL THEN NULL
      ELSE (
        COUNT(*) FILTER (WHERE e.event_name = 'practice_play')
        * m.streaming_file_bytes
      )::bigint
    END,
    ROUND(
      (
        COUNT(*) FILTER (WHERE e.event_name = 'practice_complete')
        * COALESCE(p.duration_seconds, 0)
      )::numeric / 60.0,
      2
    )
  FROM public.practices AS p
  LEFT JOIN public.practice_analytics_events AS e
    ON e.practice_id = p.id
   AND e.created_at >= month_start
   AND e.created_at < month_end
  LEFT JOIN public.practice_media AS m
    ON m.practice_id = p.id
  GROUP BY
    p.id,
    p.slug,
    p.title,
    p.duration_seconds,
    m.streaming_file_bytes
  HAVING COUNT(e.id) > 0
  ORDER BY p.title, p.slug;
END;
$$;

CREATE OR REPLACE FUNCTION public.practice_analytics_monthly_totals(p_month date)
RETURNS TABLE (
  open_count bigint,
  play_count bigint,
  pause_count bigint,
  complete_count bigint,
  unique_listener_count bigint,
  estimated_transfer_bytes bigint,
  transfer_size_unknown_practices bigint,
  estimated_listening_minutes numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  month_start timestamptz;
  month_end timestamptz;
BEGIN
  IF p_month IS NULL THEN
    RAISE EXCEPTION 'practice_analytics_monthly_totals: month is required'
      USING ERRCODE = 'null_value_not_allowed';
  END IF;

  month_start := (date_trunc('month', p_month::timestamp) AT TIME ZONE 'UTC');
  month_end := month_start + interval '1 month';

  RETURN QUERY
  WITH month_events AS (
    SELECT e.practice_id, e.event_name, e.anon_id
    FROM public.practice_analytics_events AS e
    WHERE e.created_at >= month_start
      AND e.created_at < month_end
  ),
  per_practice AS (
    SELECT
      me.practice_id,
      COUNT(*) FILTER (WHERE me.event_name = 'practice_play')::bigint AS play_count,
      COUNT(*) FILTER (WHERE me.event_name = 'practice_complete')::bigint AS complete_count,
      p.duration_seconds,
      m.streaming_file_bytes
    FROM month_events AS me
    JOIN public.practices AS p
      ON p.id = me.practice_id
    LEFT JOIN public.practice_media AS m
      ON m.practice_id = p.id
    GROUP BY me.practice_id, p.duration_seconds, m.streaming_file_bytes
  )
  SELECT
    (SELECT COUNT(*) FROM month_events WHERE event_name = 'practice_open')::bigint,
    (SELECT COUNT(*) FROM month_events WHERE event_name = 'practice_play')::bigint,
    (SELECT COUNT(*) FROM month_events WHERE event_name = 'practice_pause')::bigint,
    (SELECT COUNT(*) FROM month_events WHERE event_name = 'practice_complete')::bigint,
    (SELECT COUNT(DISTINCT anon_id) FROM month_events)::bigint,
    (
      SELECT COALESCE(SUM(pp.play_count * pp.streaming_file_bytes), 0)::bigint
      FROM per_practice AS pp
      WHERE pp.streaming_file_bytes IS NOT NULL
    ),
    (
      SELECT COUNT(*)::bigint
      FROM per_practice AS pp
      WHERE pp.play_count > 0
        AND pp.streaming_file_bytes IS NULL
    ),
    (
      SELECT ROUND(
        COALESCE(
          SUM(pp.complete_count * COALESCE(pp.duration_seconds, 0)::numeric / 60.0),
          0
        ),
        2
      )
      FROM per_practice AS pp
    );
END;
$$;

REVOKE ALL ON FUNCTION public.practice_analytics_monthly(date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.practice_analytics_monthly(date) FROM anon;
REVOKE ALL ON FUNCTION public.practice_analytics_monthly(date) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.practice_analytics_monthly(date) TO service_role;

REVOKE ALL ON FUNCTION public.practice_analytics_monthly_totals(date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.practice_analytics_monthly_totals(date) FROM anon;
REVOKE ALL ON FUNCTION public.practice_analytics_monthly_totals(date) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.practice_analytics_monthly_totals(date) TO service_role;

COMMENT ON FUNCTION public.practice_analytics_monthly(date) IS
  'Per-practice monthly anonymous counts. Listening minutes and transfer bytes are estimates. SECURITY DEFINER; service_role execute only.';
COMMENT ON FUNCTION public.practice_analytics_monthly_totals(date) IS
  'Month totals, including distinct anonymous listeners. Listening minutes and transfer bytes are estimates. SECURITY DEFINER; service_role execute only.';
