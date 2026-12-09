-- Content progress; assessment and restricted expert data kept in separate tables.
-- No assessment payloads in expert_appointments.

CREATE TABLE public.content_progress (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  content_kind text NOT NULL
    CHECK (content_kind IN ('practice', 'article', 'module', 'other')),
  content_key text NOT NULL,
  progress_pct numeric(5, 2) NOT NULL DEFAULT 0
    CHECK (progress_pct >= 0 AND progress_pct <= 100),
  completed_at timestamptz,
  last_position text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT content_progress_key_nonempty CHECK (length(btrim(content_key)) > 0),
  CONSTRAINT content_progress_user_content_unique UNIQUE (user_id, content_kind, content_key)
);

CREATE INDEX content_progress_user_id_idx ON public.content_progress (user_id);

COMMENT ON TABLE public.content_progress IS 'Member content progress markers. Not an LMS gradebook; no assessment answers.';

-- Sensitive reflective / assessment storage — isolated table
CREATE TABLE public.assessment_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  assessment_key text NOT NULL,
  status text NOT NULL DEFAULT 'in_progress'
    CHECK (status IN ('in_progress', 'completed', 'archived')),
  answers jsonb NOT NULL DEFAULT '{}'::jsonb,
  insights jsonb NOT NULL DEFAULT '{}'::jsonb,
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT assessment_records_key_nonempty CHECK (length(btrim(assessment_key)) > 0)
);

CREATE INDEX assessment_records_user_id_idx ON public.assessment_records (user_id);

COMMENT ON TABLE public.assessment_records IS 'Member assessment/check-in records. Separate from expert tables. Sensitive reflective data.';
COMMENT ON COLUMN public.assessment_records.answers IS 'Member answers JSON. Not shared via expert_appointments.';

-- Appointment metadata only — no assessment answers, no restricted clinical-style notes
CREATE TABLE public.expert_appointments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  member_user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  expert_user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'requested'
    CHECK (status IN ('requested', 'scheduled', 'completed', 'cancelled', 'no_show')),
  scheduled_start timestamptz,
  scheduled_end timestamptz,
  timezone text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT expert_appointments_distinct_parties CHECK (member_user_id <> expert_user_id)
);

CREATE INDEX expert_appointments_member_idx ON public.expert_appointments (member_user_id);
CREATE INDEX expert_appointments_expert_idx ON public.expert_appointments (expert_user_id);

COMMENT ON TABLE public.expert_appointments IS 'Scheduling metadata only. Do not store assessment answers or restricted expert notes here.';

-- Restricted expert-held records — separate from assessment_records and appointments
CREATE TABLE public.restricted_expert_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  member_user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  expert_user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  appointment_id uuid REFERENCES public.expert_appointments (id) ON DELETE SET NULL,
  record_kind text NOT NULL DEFAULT 'note'
    CHECK (record_kind IN ('note', 'summary', 'attachment_meta')),
  body jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT restricted_expert_records_distinct_parties CHECK (member_user_id <> expert_user_id)
);

CREATE INDEX restricted_expert_records_member_idx ON public.restricted_expert_records (member_user_id);
CREATE INDEX restricted_expert_records_expert_idx ON public.restricted_expert_records (expert_user_id);

COMMENT ON TABLE public.restricted_expert_records IS 'Expert-only restricted notes/summaries. Separate from assessment_records. Least-privilege RLS.';
COMMENT ON COLUMN public.restricted_expert_records.body IS 'Restricted expert content. Not card data. Not assessment answer store.';
