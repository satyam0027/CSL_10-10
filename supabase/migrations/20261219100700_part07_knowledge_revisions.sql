-- Part 07 migration — NOT APPLIED YET. Apply to csl-test only after review.
--
-- Part 07 Step 1h: append-only revision history for learning items.
-- service_role may only SELECT and INSERT. A trigger refuses UPDATE, DELETE and
-- TRUNCATE for every role, including service_role and the table owner.
-- edited_by / approved_by are plain uuids (no foreign key): a foreign key with
-- ON DELETE SET NULL would try to UPDATE a revision and be refused.
-- learning_item_id uses ON DELETE RESTRICT: an item with revisions is archived, not deleted.
-- Snapshots hold module content only, never member data or reflection answers.
-- Row security on and forced. No anon or authenticated access.

CREATE TABLE IF NOT EXISTS public.knowledge_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  learning_item_id uuid NOT NULL REFERENCES public.learning_items (id) ON DELETE RESTRICT,
  version integer NOT NULL,
  change_summary text,
  snapshot jsonb NOT NULL,
  edited_by uuid,
  approved_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT knowledge_revisions_version_check CHECK (version >= 1),
  CONSTRAINT knowledge_revisions_snapshot_object CHECK (jsonb_typeof(snapshot) = 'object'),
  CONSTRAINT knowledge_revisions_item_version_unique UNIQUE (learning_item_id, version)
);

CREATE INDEX IF NOT EXISTS knowledge_revisions_item_created_idx
  ON public.knowledge_revisions (learning_item_id, created_at DESC);

COMMENT ON TABLE public.knowledge_revisions IS
  'Append-only learning item revisions (content snapshot, summary, editor, approver). No member data. service_role SELECT/INSERT only.';
COMMENT ON COLUMN public.knowledge_revisions.edited_by IS
  'users.id of the editor. Plain uuid on purpose (append-only rows cannot be nulled by a foreign key).';
COMMENT ON COLUMN public.knowledge_revisions.approved_by IS
  'users.id of the approver, when approved. Plain uuid on purpose.';

CREATE OR REPLACE FUNCTION public.knowledge_revisions_append_only()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION
    'knowledge_revisions_append_only: revisions cannot be changed or removed (%).', TG_OP
    USING ERRCODE = 'check_violation';
END;
$$;

REVOKE ALL ON FUNCTION public.knowledge_revisions_append_only() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.knowledge_revisions_append_only() FROM anon;
REVOKE ALL ON FUNCTION public.knowledge_revisions_append_only() FROM authenticated;

COMMENT ON FUNCTION public.knowledge_revisions_append_only() IS
  'Refuses UPDATE, DELETE and TRUNCATE on knowledge_revisions for every role.';

DROP TRIGGER IF EXISTS knowledge_revisions_no_update_delete_trg ON public.knowledge_revisions;
CREATE TRIGGER knowledge_revisions_no_update_delete_trg
  BEFORE UPDATE OR DELETE
  ON public.knowledge_revisions
  FOR EACH ROW
  EXECUTE FUNCTION public.knowledge_revisions_append_only();

DROP TRIGGER IF EXISTS knowledge_revisions_no_truncate_trg ON public.knowledge_revisions;
CREATE TRIGGER knowledge_revisions_no_truncate_trg
  BEFORE TRUNCATE
  ON public.knowledge_revisions
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.knowledge_revisions_append_only();

ALTER TABLE public.knowledge_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.knowledge_revisions FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.knowledge_revisions FROM PUBLIC;
REVOKE ALL ON TABLE public.knowledge_revisions FROM anon;
REVOKE ALL ON TABLE public.knowledge_revisions FROM authenticated;
REVOKE ALL ON TABLE public.knowledge_revisions FROM service_role;
GRANT SELECT, INSERT ON TABLE public.knowledge_revisions TO service_role;

-- No member/visitor policies on purpose.
