-- Part 05 Step 6: private report PDF storage + one detailed report per attempt.
-- Service role uploads via API. No storage.objects policies grant client access
-- to this bucket (RLS deny-by-default). Downloads use short-lived signed URLs only.

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'checkin-reports',
  'checkin-reports',
  false,
  10485760,
  ARRAY['application/pdf']::text[]
)
ON CONFLICT (id) DO UPDATE
SET
  public = false,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

COMMENT ON TABLE public.reports IS
  'Life Reset report artefacts. detailed PDF stored once in private bucket checkin-reports; never regenerate on view.';

CREATE UNIQUE INDEX IF NOT EXISTS reports_attempt_detailed_unique
  ON public.reports (attempt_id)
  WHERE report_kind = 'detailed';
