-- Part 04: real playback accumulation + completion percent setting (additive).

ALTER TABLE public.content_progress
  ADD COLUMN IF NOT EXISTS playback_seconds integer NOT NULL DEFAULT 0;

ALTER TABLE public.content_progress
  DROP CONSTRAINT IF EXISTS content_progress_playback_seconds_check;

ALTER TABLE public.content_progress
  ADD CONSTRAINT content_progress_playback_seconds_check
  CHECK (playback_seconds >= 0);

COMMENT ON COLUMN public.content_progress.playback_seconds IS
  'Accumulated real playback / listening seconds (monotonic). Used for practice minutes and completion percent. Not seek-ahead alone.';

-- Completion threshold lives in settings (module_status), never hard-coded only in pages.
INSERT INTO public.module_status (module_key, status, label, metadata, updated_at)
VALUES (
  'practice_completion',
  'available',
  'Practice completion percent',
  jsonb_build_object('completion_percent', 90),
  now()
)
ON CONFLICT (module_key) DO UPDATE
SET
  status = EXCLUDED.status,
  label = EXCLUDED.label,
  metadata = COALESCE(public.module_status.metadata, '{}'::jsonb)
    || jsonb_build_object(
      'completion_percent',
      COALESCE(
        (public.module_status.metadata ->> 'completion_percent')::numeric,
        90
      )
    ),
  updated_at = now();
