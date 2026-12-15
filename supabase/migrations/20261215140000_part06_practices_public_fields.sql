-- Part 06 migration — NOT APPLIED YET. Apply to csl-test only after review.
--
-- Part 06 Step 2a: safe public fields on practices.
-- Additive columns only. Keeps existing is_published in sync with publication_status
-- so current APIs that filter is_published = true keep working without page changes.

ALTER TABLE public.practices
  ADD COLUMN IF NOT EXISTS category text,
  ADD COLUMN IF NOT EXISTS language text NOT NULL DEFAULT 'en',
  ADD COLUMN IF NOT EXISTS difficulty text,
  ADD COLUMN IF NOT EXISTS access_level text NOT NULL DEFAULT 'open',
  ADD COLUMN IF NOT EXISTS publication_status text NOT NULL DEFAULT 'draft',
  ADD COLUMN IF NOT EXISTS publish_date timestamptz,
  ADD COLUMN IF NOT EXISTS precautions text,
  ADD COLUMN IF NOT EXISTS preparation text;

-- Drop and re-add checks so re-runs stay safe.
ALTER TABLE public.practices
  DROP CONSTRAINT IF EXISTS practices_access_level_check;
ALTER TABLE public.practices
  ADD CONSTRAINT practices_access_level_check
  CHECK (access_level IN ('open', 'free_member'));

ALTER TABLE public.practices
  DROP CONSTRAINT IF EXISTS practices_publication_status_check;
ALTER TABLE public.practices
  ADD CONSTRAINT practices_publication_status_check
  CHECK (publication_status IN (
    'draft', 'review', 'published', 'unpublished', 'archived'
  ));

ALTER TABLE public.practices
  DROP CONSTRAINT IF EXISTS practices_difficulty_check;
ALTER TABLE public.practices
  ADD CONSTRAINT practices_difficulty_check
  CHECK (
    difficulty IS NULL
    OR difficulty IN ('beginner', 'intermediate', 'advanced')
  );

ALTER TABLE public.practices
  DROP CONSTRAINT IF EXISTS practices_language_nonempty;
ALTER TABLE public.practices
  ADD CONSTRAINT practices_language_nonempty
  CHECK (length(btrim(language)) > 0);

COMMENT ON COLUMN public.practices.category IS
  'Public category label (e.g. Rest & Sleep). Safe for members to read on published rows.';
COMMENT ON COLUMN public.practices.access_level IS
  'open = first public practices without login; free_member = signed-in free account. No media keys here.';
COMMENT ON COLUMN public.practices.publication_status IS
  'draft | review | published | unpublished | archived. Members may read published only (via API/RLS).';
COMMENT ON COLUMN public.practices.publish_date IS
  'When the practice was first (or last) published. Null until published.';
COMMENT ON COLUMN public.practices.precautions IS
  'Public care note shown with the practice. Not a medical claim.';
COMMENT ON COLUMN public.practices.preparation IS
  'Public preparation tips. Not a medical claim.';

-- Existing rows that were already marked published stay published.
-- (Runs before the publish-gate migration; later publishes need practice_media.)
UPDATE public.practices
SET publication_status = 'published',
    publish_date = COALESCE(publish_date, updated_at, created_at, now())
WHERE is_published = true
  AND publication_status IS DISTINCT FROM 'published';

-- Keep boolean is_published aligned with publication_status (Part 4 / Part 5 callers).
-- Never silently clear is_published=true: that was a seed foot-gun. Setting
-- is_published=true while publication_status is not published raises a clear error.
-- Writers must set publication_status (and satisfy practice_media) instead.
CREATE OR REPLACE FUNCTION public.practices_sync_is_published()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  -- Reject is_published=true while status is not published.
  IF NEW.is_published IS TRUE
     AND NEW.publication_status IS DISTINCT FROM 'published' THEN
    RAISE EXCEPTION
      'practices_is_published_conflict: set publication_status to published (requires practice_media ready). Do not set is_published=true alone.'
      USING ERRCODE = 'check_violation';
  END IF;

  -- Reject clearing is_published while status stays published.
  -- Do NOT fire when status is moving into published (is_published is still
  -- the old false until we sync below).
  IF NEW.is_published IS FALSE
     AND NEW.publication_status = 'published'
     AND TG_OP = 'UPDATE'
     AND OLD.publication_status = 'published'
     AND OLD.is_published IS TRUE THEN
    RAISE EXCEPTION
      'practices_is_published_conflict: set publication_status to unpublished (or archived), not is_published=false alone.'
      USING ERRCODE = 'check_violation';
  END IF;

  NEW.is_published := (NEW.publication_status = 'published');
  IF NEW.publication_status = 'published' AND NEW.publish_date IS NULL THEN
    NEW.publish_date := now();
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS practices_sync_is_published_trg ON public.practices;
CREATE TRIGGER practices_sync_is_published_trg
  BEFORE INSERT OR UPDATE OF publication_status, publish_date, is_published
  ON public.practices
  FOR EACH ROW
  EXECUTE FUNCTION public.practices_sync_is_published();

COMMENT ON FUNCTION public.practices_sync_is_published() IS
  'Derives is_published from publication_status. Errors if is_published is set alone (true or false) out of sync with publication_status.';

CREATE INDEX IF NOT EXISTS practices_publication_status_idx
  ON public.practices (publication_status);

CREATE INDEX IF NOT EXISTS practices_category_idx
  ON public.practices (category)
  WHERE category IS NOT NULL;

CREATE INDEX IF NOT EXISTS practices_access_level_published_idx
  ON public.practices (access_level)
  WHERE publication_status = 'published';
