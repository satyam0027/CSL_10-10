-- Part 07 migration — NOT APPLIED YET. Apply to csl-test only after review.
--
-- Part 07 Step 1b: the 9 HOS (Human Operating System) dimensions.
-- Keys, order and English titles match the dimensions list in scripts/render-site.mjs.
-- Hindi titles stay NULL until they are written and approved.
-- Separate from the 5 Knowledge Domains. Renaming needs Sarvesh's approval,
-- so the seed never overwrites an existing row.
-- Row security on and forced. Public read for anon and authenticated. Writes: service_role only.

CREATE TABLE IF NOT EXISTS public.hos_dimensions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL,
  title_en text NOT NULL,
  title_hi text,
  sort_order integer NOT NULL DEFAULT 0,
  CONSTRAINT hos_dimensions_key_unique UNIQUE (key),
  CONSTRAINT hos_dimensions_key_format CHECK (key ~ '^[a-z]+(_[a-z]+)*$'),
  CONSTRAINT hos_dimensions_title_en_nonempty CHECK (length(btrim(title_en)) > 0)
);

COMMENT ON TABLE public.hos_dimensions IS
  'The 9 HOS dimensions. Not the 5 Knowledge Domains. Public read; service_role writes.';

INSERT INTO public.hos_dimensions (key, title_en, title_hi, sort_order)
VALUES
  ('body', 'Body', NULL, 1),
  ('mind', 'Mind', NULL, 2),
  ('emotion', 'Emotion', NULL, 3),
  ('energy', 'Energy', NULL, 4),
  ('relationships', 'Relationships', NULL, 5),
  ('purpose', 'Purpose', NULL, 6),
  ('work', 'Work & Wealth', NULL, 7),
  ('consciousness', 'Consciousness', NULL, 8),
  ('legacy', 'Legacy', NULL, 9)
ON CONFLICT (key) DO NOTHING;

ALTER TABLE public.hos_dimensions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hos_dimensions FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.hos_dimensions FROM PUBLIC;
REVOKE ALL ON TABLE public.hos_dimensions FROM anon;
REVOKE ALL ON TABLE public.hos_dimensions FROM authenticated;
GRANT SELECT ON TABLE public.hos_dimensions TO anon;
GRANT SELECT ON TABLE public.hos_dimensions TO authenticated;
GRANT ALL ON TABLE public.hos_dimensions TO service_role;

DROP POLICY IF EXISTS hos_dimensions_select_public ON public.hos_dimensions;
CREATE POLICY hos_dimensions_select_public ON public.hos_dimensions
  FOR SELECT TO anon, authenticated
  USING (true);

COMMENT ON POLICY hos_dimensions_select_public ON public.hos_dimensions IS
  'Anyone may read the dimension list. No write policies: only service_role writes.';
