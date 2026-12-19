-- Part 07 migration — NOT APPLIED YET. Apply to csl-test only after review.
--
-- Part 07 Step 1g: content_progress gets one new nullable column.
-- declared_completed_at records when a member said "I have finished this module".
-- It sits beside the measured completion (completed / completed_on / completed_at),
-- which is unchanged. Existing columns, checks and the own-row policy are not touched.

ALTER TABLE public.content_progress
  ADD COLUMN IF NOT EXISTS declared_completed_at timestamptz;

COMMENT ON COLUMN public.content_progress.declared_completed_at IS
  'When the member declared the item complete. Separate from measured completion. Nullable.';
