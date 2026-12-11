-- Part 04: shared catalog and settings (no user_id).
-- Read: any authenticated member. Write: staff/admin only (policies in later migration).

CREATE TABLE IF NOT EXISTS public.practices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL,
  title text NOT NULL,
  summary text,
  duration_seconds integer
    CHECK (duration_seconds IS NULL OR duration_seconds >= 0),
  is_published boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 0,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT practices_slug_nonempty CHECK (length(btrim(slug)) > 0),
  CONSTRAINT practices_slug_unique UNIQUE (slug)
);

COMMENT ON TABLE public.practices IS
  'Part 04 practice catalogue stub. Shared rows; no user_id. Prices/availability later via settings, not hard-coded claims.';

CREATE TABLE IF NOT EXISTS public.learning_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL,
  title text NOT NULL,
  summary text,
  item_kind text NOT NULL DEFAULT 'article'
    CHECK (item_kind IN ('article', 'module', 'course_unit', 'other')),
  is_published boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 0,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT learning_items_slug_nonempty CHECK (length(btrim(slug)) > 0),
  CONSTRAINT learning_items_slug_unique UNIQUE (slug)
);

COMMENT ON TABLE public.learning_items IS
  'Part 04 learning catalogue stub. Shared rows; no user_id.';

CREATE TABLE IF NOT EXISTS public.featured_schedule (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  schedule_date date NOT NULL,
  practice_id uuid REFERENCES public.practices (id) ON DELETE SET NULL,
  learning_item_id uuid REFERENCES public.learning_items (id) ON DELETE SET NULL,
  headline text,
  sort_order integer NOT NULL DEFAULT 0,
  is_published boolean NOT NULL DEFAULT true,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT featured_schedule_has_target CHECK (
    practice_id IS NOT NULL OR learning_item_id IS NOT NULL
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS featured_schedule_date_practice_uidx
  ON public.featured_schedule (schedule_date, practice_id)
  WHERE practice_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS featured_schedule_date_idx
  ON public.featured_schedule (schedule_date);

COMMENT ON TABLE public.featured_schedule IS
  'Shared featured practice/learning slots by calendar date. No user_id.';

CREATE TABLE IF NOT EXISTS public.recommendation_map (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  map_key text NOT NULL,
  source_kind text NOT NULL
    CHECK (source_kind IN ('interest', 'tag', 'segment', 'other')),
  source_value text NOT NULL,
  target_kind text NOT NULL
    CHECK (target_kind IN ('practice', 'learning_item', 'section', 'other')),
  target_ref text NOT NULL,
  weight integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT recommendation_map_key_nonempty CHECK (length(btrim(map_key)) > 0),
  CONSTRAINT recommendation_map_source_nonempty CHECK (length(btrim(source_value)) > 0),
  CONSTRAINT recommendation_map_target_nonempty CHECK (length(btrim(target_ref)) > 0),
  CONSTRAINT recommendation_map_unique UNIQUE (map_key, source_kind, source_value, target_kind, target_ref)
);

COMMENT ON TABLE public.recommendation_map IS
  'Shared recommendation rules (settings). No user_id. No AI health claims.';

CREATE TABLE IF NOT EXISTS public.announcements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL,
  title text NOT NULL,
  body text NOT NULL DEFAULT '',
  starts_at timestamptz,
  ends_at timestamptz,
  is_published boolean NOT NULL DEFAULT false,
  audience text NOT NULL DEFAULT 'all_members'
    CHECK (audience IN ('all_members', 'daily_member', 'free_member', 'staff')),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT announcements_slug_nonempty CHECK (length(btrim(slug)) > 0),
  CONSTRAINT announcements_slug_unique UNIQUE (slug)
);

COMMENT ON TABLE public.announcements IS
  'Shared member announcements. No user_id. No medical claims.';

CREATE TABLE IF NOT EXISTS public.dashboard_sections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  section_key text NOT NULL,
  title text NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  is_enabled boolean NOT NULL DEFAULT true,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT dashboard_sections_key_nonempty CHECK (length(btrim(section_key)) > 0),
  CONSTRAINT dashboard_sections_key_unique UNIQUE (section_key)
);

COMMENT ON TABLE public.dashboard_sections IS
  'Shared dashboard section settings (availability from settings, not hard-coded UI alone).';

CREATE TABLE IF NOT EXISTS public.module_status (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  module_key text NOT NULL,
  status text NOT NULL DEFAULT 'coming_soon'
    CHECK (status IN ('available', 'coming_soon', 'maintenance', 'disabled')),
  label text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT module_status_key_nonempty CHECK (length(btrim(module_key)) > 0),
  CONSTRAINT module_status_key_unique UNIQUE (module_key)
);

COMMENT ON TABLE public.module_status IS
  'Shared module availability settings. Prices/availability belong here — never invent fees in pages.';
