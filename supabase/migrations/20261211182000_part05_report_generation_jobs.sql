-- Part 05 Step 7 / migration 3
-- PDF generation queue after verified payment. No answers/scores in this table.

CREATE TABLE IF NOT EXISTS public.report_generation_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id uuid NOT NULL REFERENCES public.reports (id) ON DELETE CASCADE,
  order_id uuid NOT NULL REFERENCES public.orders_payments (id) ON DELETE CASCADE,
  attempt_id uuid NOT NULL REFERENCES public.assessment_attempts (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'ready', 'failed')),
  attempt_count integer NOT NULL DEFAULT 0
    CHECK (attempt_count >= 0),
  max_attempts integer NOT NULL DEFAULT 5
    CHECK (max_attempts >= 1),
  last_error_code text,
  staff_retry_requested boolean NOT NULL DEFAULT false,
  locked_at timestamptz,
  locked_by text,
  next_run_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT report_generation_jobs_error_code_safe CHECK (
    last_error_code IS NULL
    OR last_error_code !~* '(answer|score|otp|token|email|phone|card)'
  )
);

COMMENT ON TABLE public.report_generation_jobs IS
  'Detailed report PDF jobs after paid order. Status and error codes only — never answers, scores, or contacts.';

COMMENT ON COLUMN public.report_generation_jobs.locked_at IS
  'Set when a worker claims the job. Used to detect stuck running jobs after a crash.';

COMMENT ON COLUMN public.report_generation_jobs.staff_retry_requested IS
  'Staff may set true to re-queue a failed job without a new payment.';

-- One active job row per report (retries update the same row).
CREATE UNIQUE INDEX IF NOT EXISTS report_generation_jobs_report_uidx
  ON public.report_generation_jobs (report_id);

CREATE INDEX IF NOT EXISTS report_generation_jobs_order_idx
  ON public.report_generation_jobs (order_id);

CREATE INDEX IF NOT EXISTS report_generation_jobs_poll_idx
  ON public.report_generation_jobs (status, next_run_at)
  WHERE status IN ('queued', 'running', 'failed');

CREATE INDEX IF NOT EXISTS report_generation_jobs_user_idx
  ON public.report_generation_jobs (user_id);

-- Link reports.order_id to orders_payments when both present (additive FK if missing).
-- reports.order_id already exists as uuid without FK in Part 05 schema.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'reports_order_id_fkey'
      AND conrelid = 'public.reports'::regclass
  ) THEN
    ALTER TABLE public.reports
      ADD CONSTRAINT reports_order_id_fkey
      FOREIGN KEY (order_id) REFERENCES public.orders_payments (id) ON DELETE SET NULL;
  END IF;
EXCEPTION
  WHEN others THEN
    -- Skip if orphan order_id values block FK; app still joins by id.
    RAISE NOTICE 'reports_order_id_fkey not added: %', SQLERRM;
END $$;
