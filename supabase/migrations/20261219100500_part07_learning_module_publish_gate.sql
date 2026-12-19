-- Part 07 migration — NOT APPLIED YET. Apply to csl-test only after review.
--
-- Part 07 Step 1f: database publish gate for learning modules (structure only).
-- Applies only when item_kind = 'module' and the row becomes published
-- (insert as published, a status change into published, or a published row
-- turned into a module). Other item kinds are not affected.
-- Requires: title, knowledge domain, at least one HOS dimension link, language,
-- main media (YouTube id or hosted media) or written content, author, reviewer,
-- last-reviewed date, rights confirmed, approved_by and approved_at, and a named
-- expert reviewer when expert review is required.
-- The [REVIEW NEEDED] text check belongs to the server publish route (with a test).
-- SECURITY DEFINER with a fixed search_path so the dimension check sees every link row.

CREATE OR REPLACE FUNCTION public.learning_items_module_publish_gate()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  missing text[] := ARRAY[]::text[];
  has_media boolean;
BEGIN
  IF NEW.item_kind IS DISTINCT FROM 'module'
     OR NEW.publication_status IS DISTINCT FROM 'published' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE'
     AND OLD.item_kind = 'module'
     AND OLD.publication_status = 'published' THEN
    RETURN NEW;
  END IF;

  IF NEW.title IS NULL OR length(btrim(NEW.title)) = 0 THEN
    missing := array_append(missing, 'title');
  END IF;
  IF NEW.knowledge_domain_id IS NULL THEN
    missing := array_append(missing, 'knowledge domain');
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM public.learning_item_dimensions d
    WHERE d.learning_item_id = NEW.id
  ) THEN
    missing := array_append(missing, 'at least one HOS dimension');
  END IF;
  IF NEW.language IS NULL THEN
    missing := array_append(missing, 'language');
  END IF;

  has_media := COALESCE(
    (NEW.main_media_kind = 'youtube' AND NEW.youtube_video_id IS NOT NULL)
    OR (NEW.main_media_kind = 'hosted' AND NEW.media_id IS NOT NULL),
    false
  );
  IF NOT has_media
     AND (NEW.written_content IS NULL OR length(btrim(NEW.written_content)) = 0) THEN
    missing := array_append(missing, 'main media or written content');
  END IF;

  IF NEW.author_name IS NULL OR length(btrim(NEW.author_name)) = 0 THEN
    missing := array_append(missing, 'author');
  END IF;
  IF NEW.reviewer_name IS NULL OR length(btrim(NEW.reviewer_name)) = 0 THEN
    missing := array_append(missing, 'reviewer');
  END IF;
  IF NEW.last_reviewed_at IS NULL THEN
    missing := array_append(missing, 'last reviewed date');
  END IF;
  IF NEW.rights_confirmed IS NOT TRUE THEN
    missing := array_append(missing, 'rights confirmation');
  END IF;
  IF NEW.approved_by IS NULL OR NEW.approved_at IS NULL THEN
    missing := array_append(missing, 'approval');
  END IF;
  IF NEW.expert_review_required IS TRUE
     AND (NEW.expert_reviewer_name IS NULL OR length(btrim(NEW.expert_reviewer_name)) = 0) THEN
    missing := array_append(missing, 'expert reviewer name');
  END IF;

  IF array_length(missing, 1) IS NOT NULL THEN
    RAISE EXCEPTION
      'learning_module_publish_blocked: missing %', array_to_string(missing, ', ')
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.learning_items_module_publish_gate() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.learning_items_module_publish_gate() FROM anon;
REVOKE ALL ON FUNCTION public.learning_items_module_publish_gate() FROM authenticated;

COMMENT ON FUNCTION public.learning_items_module_publish_gate() IS
  'Blocks a learning module from becoming published until its structural fields, a dimension link, rights and approval are present. SECURITY DEFINER.';

DROP TRIGGER IF EXISTS learning_items_c_module_publish_gate_trg ON public.learning_items;
CREATE TRIGGER learning_items_c_module_publish_gate_trg
  BEFORE INSERT OR UPDATE OF publication_status, is_published, item_kind
  ON public.learning_items
  FOR EACH ROW
  EXECUTE FUNCTION public.learning_items_module_publish_gate();
