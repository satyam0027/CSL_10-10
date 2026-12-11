-- Part 05: retake interval for Life Reset Check-in (default 30 days).
-- 0 means immediate retake; API only honours 0 when APP_ENV=test.

ALTER TABLE public.report_pricing
  ADD COLUMN IF NOT EXISTS retake_interval_days integer NOT NULL DEFAULT 30;

ALTER TABLE public.report_pricing
  DROP CONSTRAINT IF EXISTS report_pricing_retake_interval_days_check;

ALTER TABLE public.report_pricing
  ADD CONSTRAINT report_pricing_retake_interval_days_check
  CHECK (retake_interval_days >= 0 AND retake_interval_days <= 365);

COMMENT ON COLUMN public.report_pricing.retake_interval_days IS
  'Days between completed Life Reset Check-ins before a new attempt is allowed. Default 30. 0 (immediate) is only honoured when APP_ENV=test.';

UPDATE public.report_pricing
SET
  metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
    'retake_interval_days_default', 30,
    'retake_interval_note', '0 allowed for APP_ENV=test immediate retest'
  ),
  updated_at = now()
WHERE assessment_key = 'life_reset';
