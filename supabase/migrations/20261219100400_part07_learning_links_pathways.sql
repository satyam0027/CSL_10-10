-- Part 07 migration — NOT APPLIED YET. Apply to csl-test only after review.
--
-- Part 07 Step 1e: link tables and learning pathways.
--   learning_item_dimensions — module ↔ HOS dimension
--   learning_item_practices  — module ↔ guided practice (references practices; practices is not altered)
--   learning_item_related    — module ↔ related learning item (no self-link)
--   learning_pathways        — named sequences of learning items
--   learning_pathway_items   — items in a pathway, by position
-- Row security on and forced. Members read only links whose module (and practice)
-- is published. No anon access. Writes: service_role only.

CREATE TABLE IF NOT EXISTS public.learning_item_dimensions (
  learning_item_id uuid NOT NULL REFERENCES public.learning_items (id) ON DELETE CASCADE,
  dimension_id uuid NOT NULL REFERENCES public.hos_dimensions (id) ON DELETE RESTRICT,
  CONSTRAINT learning_item_dimensions_pkey PRIMARY KEY (learning_item_id, dimension_id)
);

CREATE INDEX IF NOT EXISTS learning_item_dimensions_dimension_idx
  ON public.learning_item_dimensions (dimension_id);

COMMENT ON TABLE public.learning_item_dimensions IS
  'Links a learning item to one or more HOS dimensions. A module needs at least one to publish.';

CREATE TABLE IF NOT EXISTS public.learning_item_practices (
  learning_item_id uuid NOT NULL REFERENCES public.learning_items (id) ON DELETE CASCADE,
  practice_id uuid NOT NULL REFERENCES public.practices (id) ON DELETE CASCADE,
  CONSTRAINT learning_item_practices_pkey PRIMARY KEY (learning_item_id, practice_id)
);

CREATE INDEX IF NOT EXISTS learning_item_practices_practice_idx
  ON public.learning_item_practices (practice_id);

COMMENT ON TABLE public.learning_item_practices IS
  'Links a learning item to related guided practices.';

CREATE TABLE IF NOT EXISTS public.learning_item_related (
  learning_item_id uuid NOT NULL REFERENCES public.learning_items (id) ON DELETE CASCADE,
  related_item_id uuid NOT NULL REFERENCES public.learning_items (id) ON DELETE CASCADE,
  CONSTRAINT learning_item_related_pkey PRIMARY KEY (learning_item_id, related_item_id),
  CONSTRAINT learning_item_related_no_self CHECK (learning_item_id <> related_item_id)
);

CREATE INDEX IF NOT EXISTS learning_item_related_related_idx
  ON public.learning_item_related (related_item_id);

COMMENT ON TABLE public.learning_item_related IS
  'Related learning items. A row never links an item to itself.';

CREATE TABLE IF NOT EXISTS public.learning_pathways (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL,
  title text NOT NULL,
  description text,
  publication_status text NOT NULL DEFAULT 'draft',
  sort_order integer NOT NULL DEFAULT 0,
  CONSTRAINT learning_pathways_slug_unique UNIQUE (slug),
  CONSTRAINT learning_pathways_slug_format CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  CONSTRAINT learning_pathways_title_nonempty CHECK (length(btrim(title)) > 0),
  CONSTRAINT learning_pathways_publication_status_check CHECK (
    publication_status IN ('draft', 'in_review', 'published', 'unpublished', 'archived')
  )
);

COMMENT ON TABLE public.learning_pathways IS
  'Named learning pathways. Members read published pathways only.';

CREATE TABLE IF NOT EXISTS public.learning_pathway_items (
  pathway_id uuid NOT NULL REFERENCES public.learning_pathways (id) ON DELETE CASCADE,
  learning_item_id uuid NOT NULL REFERENCES public.learning_items (id) ON DELETE CASCADE,
  position integer NOT NULL,
  CONSTRAINT learning_pathway_items_pkey PRIMARY KEY (pathway_id, learning_item_id),
  CONSTRAINT learning_pathway_items_position_check CHECK (position >= 1),
  CONSTRAINT learning_pathway_items_position_unique UNIQUE (pathway_id, position)
    DEFERRABLE INITIALLY DEFERRED
);

CREATE INDEX IF NOT EXISTS learning_pathway_items_item_idx
  ON public.learning_pathway_items (learning_item_id);

COMMENT ON TABLE public.learning_pathway_items IS
  'Ordered items in a pathway. Position uniqueness is checked at commit so items can be swapped.';

DO $$
DECLARE
  t text;
  tables text[] := ARRAY[
    'learning_item_dimensions',
    'learning_item_practices',
    'learning_item_related',
    'learning_pathways',
    'learning_pathway_items'
  ];
BEGIN
  FOREACH t IN ARRAY tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM authenticated', t);
    EXECUTE format('GRANT SELECT ON TABLE public.%I TO authenticated', t);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
  END LOOP;
END $$;

DROP POLICY IF EXISTS learning_item_dimensions_select_published ON public.learning_item_dimensions;
CREATE POLICY learning_item_dimensions_select_published ON public.learning_item_dimensions
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.learning_items li
      WHERE li.id = learning_item_dimensions.learning_item_id
        AND li.is_published = true
    )
  );

DROP POLICY IF EXISTS learning_item_practices_select_published ON public.learning_item_practices;
CREATE POLICY learning_item_practices_select_published ON public.learning_item_practices
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.learning_items li
      WHERE li.id = learning_item_practices.learning_item_id
        AND li.is_published = true
    )
    AND EXISTS (
      SELECT 1
      FROM public.practices p
      WHERE p.id = learning_item_practices.practice_id
        AND p.publication_status = 'published'
    )
  );

DROP POLICY IF EXISTS learning_item_related_select_published ON public.learning_item_related;
CREATE POLICY learning_item_related_select_published ON public.learning_item_related
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.learning_items li
      WHERE li.id = learning_item_related.learning_item_id
        AND li.is_published = true
    )
    AND EXISTS (
      SELECT 1
      FROM public.learning_items r
      WHERE r.id = learning_item_related.related_item_id
        AND r.is_published = true
    )
  );

DROP POLICY IF EXISTS learning_pathways_select_published ON public.learning_pathways;
CREATE POLICY learning_pathways_select_published ON public.learning_pathways
  FOR SELECT TO authenticated
  USING (publication_status = 'published');

DROP POLICY IF EXISTS learning_pathway_items_select_published ON public.learning_pathway_items;
CREATE POLICY learning_pathway_items_select_published ON public.learning_pathway_items
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.learning_pathways lp
      WHERE lp.id = learning_pathway_items.pathway_id
        AND lp.publication_status = 'published'
    )
    AND EXISTS (
      SELECT 1
      FROM public.learning_items li
      WHERE li.id = learning_pathway_items.learning_item_id
        AND li.is_published = true
    )
  );
