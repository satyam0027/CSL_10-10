-- Part 06 migration — NOT APPLIED YET. Apply to csl-test only after review.
--
-- Part 06 Step 2c: a practice may become (or stay) published only when
-- practice_media has a streaming file key, rights_confirmed = true, and approved_by set.
-- Enforced in the database with SECURITY DEFINER triggers (search_path fixed).
-- EXECUTE revoked from PUBLIC, anon and authenticated — service_role / owner only.
-- Server publish routes must check the same rules.

CREATE OR REPLACE FUNCTION public.practice_media_ready_for_publish(p_practice_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.practice_media m
    WHERE m.practice_id = p_practice_id
      AND m.streaming_file_key IS NOT NULL
      AND length(btrim(m.streaming_file_key)) > 0
      AND m.rights_confirmed IS TRUE
      AND m.approved_by IS NOT NULL
  );
$$;

REVOKE ALL ON FUNCTION public.practice_media_ready_for_publish(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.practice_media_ready_for_publish(uuid) FROM anon;
REVOKE ALL ON FUNCTION public.practice_media_ready_for_publish(uuid) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.practice_media_ready_for_publish(uuid) TO service_role;

COMMENT ON FUNCTION public.practice_media_ready_for_publish(uuid) IS
  'True when practice_media has streaming file, rights confirmed and an approver. SECURITY DEFINER; service_role execute only.';

CREATE OR REPLACE FUNCTION public.practices_require_media_for_publish()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.publication_status IS DISTINCT FROM 'published' THEN
    RETURN NEW;
  END IF;
  IF NOT public.practice_media_ready_for_publish(NEW.id) THEN
    RAISE EXCEPTION
      'practice_publish_blocked: streaming file, rights confirmed and approval are required'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.practices_require_media_for_publish() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.practices_require_media_for_publish() FROM anon;
REVOKE ALL ON FUNCTION public.practices_require_media_for_publish() FROM authenticated;

DROP TRIGGER IF EXISTS practices_require_media_for_publish_trg ON public.practices;
CREATE TRIGGER practices_require_media_for_publish_trg
  BEFORE INSERT OR UPDATE OF publication_status
  ON public.practices
  FOR EACH ROW
  EXECUTE FUNCTION public.practices_require_media_for_publish();

COMMENT ON FUNCTION public.practices_require_media_for_publish() IS
  'Blocks publication_status = published unless practice_media is ready. SECURITY DEFINER.';

-- If a practice is already published, media must not lose the three requirements.
CREATE OR REPLACE FUNCTION public.practice_media_protect_published()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  is_pub boolean;
  practice uuid;
BEGIN
  practice := COALESCE(NEW.practice_id, OLD.practice_id);
  SELECT (publication_status = 'published')
    INTO is_pub
  FROM public.practices
  WHERE id = practice;

  IF COALESCE(is_pub, false) IS NOT TRUE THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION
      'practice_media_blocked: cannot remove media while the practice is published'
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.streaming_file_key IS NULL
     OR length(btrim(NEW.streaming_file_key)) = 0
     OR NEW.rights_confirmed IS NOT TRUE
     OR NEW.approved_by IS NULL THEN
    RAISE EXCEPTION
      'practice_media_blocked: published practices need streaming file, rights confirmed and approval'
      USING ERRCODE = 'check_violation';
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.practice_media_protect_published() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.practice_media_protect_published() FROM anon;
REVOKE ALL ON FUNCTION public.practice_media_protect_published() FROM authenticated;

DROP TRIGGER IF EXISTS practice_media_protect_published_trg ON public.practice_media;
CREATE TRIGGER practice_media_protect_published_trg
  BEFORE INSERT OR UPDATE OR DELETE
  ON public.practice_media
  FOR EACH ROW
  EXECUTE FUNCTION public.practice_media_protect_published();

COMMENT ON FUNCTION public.practice_media_protect_published() IS
  'Keeps published practices from losing streaming file, rights or approval. SECURITY DEFINER.';
