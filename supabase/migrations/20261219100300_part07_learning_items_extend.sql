-- Part 07 migration — NOT APPLIED YET. Apply to csl-test only after review.
--
-- Part 07 Step 1d: learning modules EXTEND public.learning_items (item_kind = 'module').
-- New nullable columns only. Existing rows, the Part 4 dashboard/activity code and the
-- Part 5 check-in readers (is_published = true) keep working unchanged.
--
-- Also in this file:
--   * backfill publication_status from is_published
--   * trigger keeping is_published in step with publication_status
--   * trigger locking module_code and sequence_number once set
--   * member read policy fixed: members read published rows only
-- The module publish gate is in a later file, after learning_item_dimensions exists.

ALTER TABLE public.learning_items
  ADD COLUMN IF NOT EXISTS module_code text,
  ADD COLUMN IF NOT EXISTS sequence_number integer,
  ADD COLUMN IF NOT EXISTS language text,
  ADD COLUMN IF NOT EXISTS knowledge_domain_id uuid
    REFERENCES public.knowledge_domains (id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS publication_status text,
  ADD COLUMN IF NOT EXISTS access_level text DEFAULT 'free_member',
  ADD COLUMN IF NOT EXISTS estimated_minutes integer,
  ADD COLUMN IF NOT EXISTS main_media_kind text DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS youtube_video_id text,
  ADD COLUMN IF NOT EXISTS media_id uuid
    REFERENCES public.learning_media (id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS written_content text,
  ADD COLUMN IF NOT EXISTS key_insights jsonb,
  ADD COLUMN IF NOT EXISTS reflection_questions jsonb,
  ADD COLUMN IF NOT EXISTS daily_action text,
  ADD COLUMN IF NOT EXISTS references_list jsonb,
  ADD COLUMN IF NOT EXISTS knowledge_types text[],
  ADD COLUMN IF NOT EXISTS author_name text,
  ADD COLUMN IF NOT EXISTS reviewer_name text,
  ADD COLUMN IF NOT EXISTS expert_review_required boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS expert_type text,
  ADD COLUMN IF NOT EXISTS expert_reviewer_name text,
  ADD COLUMN IF NOT EXISTS last_reviewed_at timestamptz,
  ADD COLUMN IF NOT EXISTS rights_confirmed boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS approved_by uuid
    REFERENCES public.users (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS approved_at timestamptz,
  ADD COLUMN IF NOT EXISTS content_version integer DEFAULT 1,
  ADD COLUMN IF NOT EXISTS published_at timestamptz,
  ADD COLUMN IF NOT EXISTS translation_group_id uuid;

-- Drop and re-add checks so re-runs stay safe.
ALTER TABLE public.learning_items DROP CONSTRAINT IF EXISTS learning_items_module_code_format;
ALTER TABLE public.learning_items ADD CONSTRAINT learning_items_module_code_format
  CHECK (module_code IS NULL OR module_code ~ '^CSL-KM-[0-9]{3}$');

ALTER TABLE public.learning_items DROP CONSTRAINT IF EXISTS learning_items_sequence_number_check;
ALTER TABLE public.learning_items ADD CONSTRAINT learning_items_sequence_number_check
  CHECK (sequence_number IS NULL OR sequence_number >= 1);

ALTER TABLE public.learning_items DROP CONSTRAINT IF EXISTS learning_items_language_check;
ALTER TABLE public.learning_items ADD CONSTRAINT learning_items_language_check
  CHECK (language IS NULL OR language IN ('en', 'hi'));

ALTER TABLE public.learning_items DROP CONSTRAINT IF EXISTS learning_items_publication_status_check;
ALTER TABLE public.learning_items ADD CONSTRAINT learning_items_publication_status_check
  CHECK (
    publication_status IS NULL
    OR publication_status IN ('draft', 'in_review', 'published', 'unpublished', 'archived')
  );

ALTER TABLE public.learning_items DROP CONSTRAINT IF EXISTS learning_items_access_level_check;
ALTER TABLE public.learning_items ADD CONSTRAINT learning_items_access_level_check
  CHECK (access_level IS NULL OR access_level IN ('open', 'free_member'));

ALTER TABLE public.learning_items DROP CONSTRAINT IF EXISTS learning_items_estimated_minutes_check;
ALTER TABLE public.learning_items ADD CONSTRAINT learning_items_estimated_minutes_check
  CHECK (estimated_minutes IS NULL OR estimated_minutes > 0);

ALTER TABLE public.learning_items DROP CONSTRAINT IF EXISTS learning_items_main_media_kind_check;
ALTER TABLE public.learning_items ADD CONSTRAINT learning_items_main_media_kind_check
  CHECK (main_media_kind IS NULL OR main_media_kind IN ('none', 'youtube', 'hosted'));

ALTER TABLE public.learning_items DROP CONSTRAINT IF EXISTS learning_items_youtube_video_id_format;
ALTER TABLE public.learning_items ADD CONSTRAINT learning_items_youtube_video_id_format
  CHECK (youtube_video_id IS NULL OR youtube_video_id ~ '^[A-Za-z0-9_-]{11}$');

ALTER TABLE public.learning_items DROP CONSTRAINT IF EXISTS learning_items_key_insights_array;
ALTER TABLE public.learning_items ADD CONSTRAINT learning_items_key_insights_array
  CHECK (key_insights IS NULL OR jsonb_typeof(key_insights) = 'array');

ALTER TABLE public.learning_items DROP CONSTRAINT IF EXISTS learning_items_reflection_questions_array;
ALTER TABLE public.learning_items ADD CONSTRAINT learning_items_reflection_questions_array
  CHECK (reflection_questions IS NULL OR jsonb_typeof(reflection_questions) = 'array');

ALTER TABLE public.learning_items DROP CONSTRAINT IF EXISTS learning_items_references_list_array;
ALTER TABLE public.learning_items ADD CONSTRAINT learning_items_references_list_array
  CHECK (references_list IS NULL OR jsonb_typeof(references_list) = 'array');

ALTER TABLE public.learning_items DROP CONSTRAINT IF EXISTS learning_items_knowledge_types_check;
ALTER TABLE public.learning_items ADD CONSTRAINT learning_items_knowledge_types_check
  CHECK (
    knowledge_types IS NULL
    OR knowledge_types <@ ARRAY[
      'established_science',
      'emerging_research',
      'ancient_wisdom',
      'philosophical_interpretation',
      'founder_perspective',
      'expert_experience',
      'practical_exercise'
    ]::text[]
  );

ALTER TABLE public.learning_items DROP CONSTRAINT IF EXISTS learning_items_content_version_check;
ALTER TABLE public.learning_items ADD CONSTRAINT learning_items_content_version_check
  CHECK (content_version IS NULL OR content_version >= 1);

CREATE UNIQUE INDEX IF NOT EXISTS learning_items_module_code_uidx
  ON public.learning_items (module_code);

CREATE UNIQUE INDEX IF NOT EXISTS learning_items_sequence_number_uidx
  ON public.learning_items (sequence_number);

CREATE INDEX IF NOT EXISTS learning_items_publication_status_idx
  ON public.learning_items (publication_status);

CREATE INDEX IF NOT EXISTS learning_items_knowledge_domain_idx
  ON public.learning_items (knowledge_domain_id)
  WHERE knowledge_domain_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS learning_items_translation_group_idx
  ON public.learning_items (translation_group_id)
  WHERE translation_group_id IS NOT NULL;

COMMENT ON COLUMN public.learning_items.module_code IS
  'CSL-KM-### for modules. Cannot change once set.';
COMMENT ON COLUMN public.learning_items.sequence_number IS
  'Position in the 60-topic sequence. Cannot change once set. Display re-ordering uses sort_order (admin only).';
COMMENT ON COLUMN public.learning_items.knowledge_domain_id IS
  'One of the 5 Knowledge Domains. Not the Part 5 check-in domain_key.';
COMMENT ON COLUMN public.learning_items.publication_status IS
  'draft | in_review | published | unpublished | archived. Drives is_published. Members read published only.';
COMMENT ON COLUMN public.learning_items.access_level IS
  'open | free_member. Always free_member for modules in V1. No paid levels here.';
COMMENT ON COLUMN public.learning_items.youtube_video_id IS
  'The 11-character YouTube id only, never a pasted URL. Played from youtube-nocookie.com.';
COMMENT ON COLUMN public.learning_items.media_id IS
  'Hosted main media in learning_media (private bucket).';
COMMENT ON COLUMN public.learning_items.written_content IS
  'Limited Markdown only. No raw HTML. Always escaped when shown.';
COMMENT ON COLUMN public.learning_items.reflection_questions IS
  'The questions only. Member reflection answers are never stored.';
COMMENT ON COLUMN public.learning_items.knowledge_types IS
  'Knowledge-type labels. A spiritual idea is never labelled as established science.';

-- Existing rows: is_published decides the starting status. Runs before the triggers exist.
UPDATE public.learning_items
SET
  publication_status = CASE WHEN is_published THEN 'published' ELSE 'draft' END,
  published_at = CASE
    WHEN is_published THEN COALESCE(published_at, updated_at, created_at, now())
    ELSE published_at
  END
WHERE publication_status IS NULL;

-- Keep is_published aligned with publication_status.
-- publication_status is the source of truth. Writers that only know is_published
-- (the Part 4 TEST seed) still work: on insert a missing status is derived from
-- is_published, and an update that changes only is_published moves the status
-- to published or unpublished. A write that sets both to disagreeing values fails.
CREATE OR REPLACE FUNCTION public.learning_items_sync_publication()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.publication_status IS NULL THEN
      NEW.publication_status := CASE WHEN NEW.is_published IS TRUE THEN 'published' ELSE 'draft' END;
    ELSIF NEW.is_published IS TRUE AND NEW.publication_status <> 'published' THEN
      RAISE EXCEPTION
        'learning_items_is_published_conflict: set publication_status to published, not is_published=true alone.'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW.publication_status IS NULL THEN
      RAISE EXCEPTION
        'learning_items_publication_status_required: publication_status cannot be cleared.'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.publication_status IS DISTINCT FROM OLD.publication_status THEN
      IF NEW.is_published IS DISTINCT FROM OLD.is_published
         AND NEW.is_published IS DISTINCT FROM (NEW.publication_status = 'published') THEN
        RAISE EXCEPTION
          'learning_items_is_published_conflict: is_published and publication_status disagree.'
          USING ERRCODE = 'check_violation';
      END IF;
    ELSIF NEW.is_published IS DISTINCT FROM OLD.is_published THEN
      NEW.publication_status := CASE WHEN NEW.is_published IS TRUE THEN 'published' ELSE 'unpublished' END;
    END IF;
  END IF;

  NEW.is_published := (NEW.publication_status = 'published');
  IF NEW.publication_status = 'published' AND NEW.published_at IS NULL THEN
    NEW.published_at := now();
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.learning_items_sync_publication() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.learning_items_sync_publication() FROM anon;
REVOKE ALL ON FUNCTION public.learning_items_sync_publication() FROM authenticated;

COMMENT ON FUNCTION public.learning_items_sync_publication() IS
  'Derives is_published from publication_status (and status from is_published for older writers). Errors when both are set and disagree.';

-- Trigger names carry a/b/c prefixes: Postgres fires BEFORE triggers in name order,
-- and the publish gate (c) must see the status this trigger (a) derives.
DROP TRIGGER IF EXISTS learning_items_a_sync_publication_trg ON public.learning_items;
CREATE TRIGGER learning_items_a_sync_publication_trg
  BEFORE INSERT OR UPDATE OF publication_status, is_published
  ON public.learning_items
  FOR EACH ROW
  EXECUTE FUNCTION public.learning_items_sync_publication();

-- module_code and sequence_number may be set once (from NULL) and never changed or cleared.
CREATE OR REPLACE FUNCTION public.learning_items_lock_module_identity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF OLD.module_code IS NOT NULL
     AND NEW.module_code IS DISTINCT FROM OLD.module_code THEN
    RAISE EXCEPTION
      'learning_items_module_code_locked: module_code cannot change once set.'
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.sequence_number IS NOT NULL
     AND NEW.sequence_number IS DISTINCT FROM OLD.sequence_number THEN
    RAISE EXCEPTION
      'learning_items_sequence_number_locked: sequence_number cannot change once set.'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.learning_items_lock_module_identity() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.learning_items_lock_module_identity() FROM anon;
REVOKE ALL ON FUNCTION public.learning_items_lock_module_identity() FROM authenticated;

COMMENT ON FUNCTION public.learning_items_lock_module_identity() IS
  'Blocks changing or clearing module_code and sequence_number after they are set.';

DROP TRIGGER IF EXISTS learning_items_b_lock_module_identity_trg ON public.learning_items;
CREATE TRIGGER learning_items_b_lock_module_identity_trg
  BEFORE UPDATE OF module_code, sequence_number
  ON public.learning_items
  FOR EACH ROW
  EXECUTE FUNCTION public.learning_items_lock_module_identity();

-- Member read policy: published rows only (was USING (true) since Part 4).
-- The Part 4 staff write policy is unchanged. The API reads with service_role.
ALTER TABLE public.learning_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.learning_items FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.learning_items FROM anon;

DROP POLICY IF EXISTS learning_items_select_authenticated ON public.learning_items;
DROP POLICY IF EXISTS learning_items_select_published_authenticated ON public.learning_items;
CREATE POLICY learning_items_select_published_authenticated ON public.learning_items
  FOR SELECT TO authenticated
  USING (is_published = true);

COMMENT ON POLICY learning_items_select_published_authenticated ON public.learning_items IS
  'Members read published learning items only. No anon access.';
