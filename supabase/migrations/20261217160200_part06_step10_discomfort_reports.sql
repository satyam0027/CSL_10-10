-- Part 06 migration — NOT APPLIED YET. Apply to csl-test only after review.
--
-- Part 06 Step 10c: signed-in member discomfort reports.
-- practice_id uses ON DELETE RESTRICT so a practice with reports cannot be deleted.
-- user_id is stored only when contact_ok is true.
-- Staff/admin read through the service_role API. No anon or authenticated access.
-- Row security on and forced. No member/visitor policies.

CREATE TABLE IF NOT EXISTS public.practice_discomfort_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  practice_id uuid NOT NULL REFERENCES public.practices (id) ON DELETE RESTRICT,
  content_version integer NOT NULL DEFAULT 1
    CHECK (content_version >= 1),
  reason_code text NOT NULL
    CHECK (reason_code IN (
      'pain_physical',
      'dizziness_breath',
      'emotional_distress',
      'felt_unsuitable',
      'player_technical',
      'other'
    )),
  note text
    CHECK (note IS NULL OR char_length(note) <= 280),
  contact_ok boolean NOT NULL DEFAULT false,
  user_id uuid REFERENCES public.users (id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'new'
    CHECK (status IN ('new', 'reviewed')),
  reviewed_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT practice_discomfort_contact_requires_user
    CHECK (
      (contact_ok = false AND user_id IS NULL)
      OR (contact_ok = true AND user_id IS NOT NULL)
    ),
  CONSTRAINT practice_discomfort_reviewed_when_set
    CHECK (
      (status = 'new' AND reviewed_at IS NULL)
      OR (status = 'reviewed' AND reviewed_at IS NOT NULL)
    )
);

CREATE INDEX IF NOT EXISTS practice_discomfort_reports_created_idx
  ON public.practice_discomfort_reports (created_at DESC);

CREATE INDEX IF NOT EXISTS practice_discomfort_reports_practice_idx
  ON public.practice_discomfort_reports (practice_id, created_at DESC);

CREATE INDEX IF NOT EXISTS practice_discomfort_reports_status_created_idx
  ON public.practice_discomfort_reports (status, created_at DESC);

COMMENT ON TABLE public.practice_discomfort_reports IS
  'Signed-in member discomfort reports. Optional short note. user_id only when contact_ok is true. service_role only.';
COMMENT ON COLUMN public.practice_discomfort_reports.user_id IS
  'Set only when the member ticks contact_ok. Taken from the session, never from the request body.';
COMMENT ON COLUMN public.practice_discomfort_reports.status IS
  'new until staff or admin marks the report reviewed.';
COMMENT ON COLUMN public.practice_discomfort_reports.note IS
  'Optional short note, max 280 characters. Never copied into analytics.';

ALTER TABLE public.practice_discomfort_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.practice_discomfort_reports FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.practice_discomfort_reports FROM PUBLIC;
REVOKE ALL ON TABLE public.practice_discomfort_reports FROM anon;
REVOKE ALL ON TABLE public.practice_discomfort_reports FROM authenticated;
GRANT ALL ON TABLE public.practice_discomfort_reports TO service_role;

-- No anon or authenticated policies. API uses service_role after staff/admin checks.
