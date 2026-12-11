-- Part 04: extend Part 03 preference / progress / notification tables (additive only).
-- No DROP of tables, no renames, no data deletes. CHECK widen uses DROP CONSTRAINT + ADD wider CHECK.

-- ---- preferences: language, interests, country (alongside existing key/value rows) ----
ALTER TABLE public.preferences
  ADD COLUMN IF NOT EXISTS language text,
  ADD COLUMN IF NOT EXISTS interests jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS country text;

COMMENT ON COLUMN public.preferences.language IS
  'Optional UI / content language preference (e.g. en, hi). Does not replace preference_key rows.';
COMMENT ON COLUMN public.preferences.interests IS
  'Optional interest tags as JSON array of strings. Default empty array.';
COMMENT ON COLUMN public.preferences.country IS
  'Optional country preference (ISO-style or free text). Not required for membership.';

-- ---- notification_preferences: channel, reminder time, language, consent ----
ALTER TABLE public.notification_preferences
  ADD COLUMN IF NOT EXISTS channel text,
  ADD COLUMN IF NOT EXISTS reminder_time time without time zone,
  ADD COLUMN IF NOT EXISTS language text,
  ADD COLUMN IF NOT EXISTS reminder_consent boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.notification_preferences.channel IS
  'Preferred reminder channel (e.g. email, push, none). Null means unset.';
COMMENT ON COLUMN public.notification_preferences.reminder_time IS
  'Preferred local time of day for practice reminders. Null means unset.';
COMMENT ON COLUMN public.notification_preferences.language IS
  'Preferred language for reminder copy. Null means use profile locale.';
COMMENT ON COLUMN public.notification_preferences.reminder_consent IS
  'Explicit consent to send reminders on the chosen channel. Default false.';

ALTER TABLE public.notification_preferences
  DROP CONSTRAINT IF EXISTS notification_preferences_channel_check;

ALTER TABLE public.notification_preferences
  ADD CONSTRAINT notification_preferences_channel_check
  CHECK (
    channel IS NULL
    OR channel IN ('email', 'push', 'whatsapp', 'none')
  );

-- ---- content_progress: cover practices and learning items ----
-- Widen content_kind to include learning_item (keep existing values).
ALTER TABLE public.content_progress
  DROP CONSTRAINT IF EXISTS content_progress_content_kind_check;

ALTER TABLE public.content_progress
  ADD CONSTRAINT content_progress_content_kind_check
  CHECK (
    content_kind IN (
      'practice',
      'learning_item',
      'article',
      'module',
      'other'
    )
  );

ALTER TABLE public.content_progress
  ADD COLUMN IF NOT EXISTS content_id uuid,
  ADD COLUMN IF NOT EXISTS position_seconds integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS completed boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS completed_on timestamptz;

ALTER TABLE public.content_progress
  DROP CONSTRAINT IF EXISTS content_progress_position_seconds_check;

ALTER TABLE public.content_progress
  ADD CONSTRAINT content_progress_position_seconds_check
  CHECK (position_seconds >= 0);

COMMENT ON COLUMN public.content_progress.content_id IS
  'Optional UUID of practices.id or learning_items.id. content_key remains the stable slug/key.';
COMMENT ON COLUMN public.content_progress.position_seconds IS
  'Playback or reading position in seconds. Default 0.';
COMMENT ON COLUMN public.content_progress.completed IS
  'True when the member marked this item complete. Default false.';
COMMENT ON COLUMN public.content_progress.completed_on IS
  'When completed became true. completed_at is retained for Part 03 compatibility.';

CREATE INDEX IF NOT EXISTS content_progress_user_content_id_idx
  ON public.content_progress (user_id, content_id)
  WHERE content_id IS NOT NULL;
