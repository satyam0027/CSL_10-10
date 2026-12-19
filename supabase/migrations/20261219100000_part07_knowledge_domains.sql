-- Part 07 migration — NOT APPLIED YET. Apply to csl-test only after review.
--
-- Part 07 Step 1a: the 5 Knowledge Domains.
-- Slugs, order, English titles and English descriptions match the domains list in
-- scripts/render-site.mjs (knowledgePage), so /knowledge?domain=<slug> keeps working.
-- Separate from the 9 HOS dimensions and from the 6 Part 5 check-in areas (domain_key).
-- Renaming needs Sarvesh's approval, so the seed never overwrites an existing row.
-- Row security on and forced. Public read for anon and authenticated. Writes: service_role only.

CREATE TABLE IF NOT EXISTS public.knowledge_domains (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL,
  title_en text NOT NULL,
  title_hi text,
  description_en text,
  description_hi text,
  sort_order integer NOT NULL DEFAULT 0,
  CONSTRAINT knowledge_domains_slug_unique UNIQUE (slug),
  CONSTRAINT knowledge_domains_slug_format CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  CONSTRAINT knowledge_domains_title_en_nonempty CHECK (length(btrim(title_en)) > 0)
);

COMMENT ON TABLE public.knowledge_domains IS
  'The 5 Knowledge Domains. Not the 9 HOS dimensions and not the Part 5 check-in areas. Public read; service_role writes.';

INSERT INTO public.knowledge_domains (slug, title_en, title_hi, description_en, description_hi, sort_order)
VALUES
  (
    'understanding-the-human-being',
    'Understanding the Human Being',
    'मनुष्य को समझना',
    'Explore human biology, psychology, behaviour, identity, learning and the many ways people understand human experience.',
    NULL,
    1
  ),
  (
    'living-well',
    'Living Well',
    'बेहतर जीवन जीना',
    'Explore the everyday foundations of wellbeing, including rest, movement, nutrition, routines and the relationship between physical life and personal habits.',
    NULL,
    2
  ),
  (
    'meaning-and-inner-development',
    'Meaning and Inner Development',
    'जीवन का अर्थ और आंतरिक विकास',
    'Explore awareness, values, meditation, philosophical traditions, self-reflection and the process of developing a more intentional relationship with life.',
    NULL,
    3
  ),
  (
    'relationships-and-society',
    'Relationships and Society',
    'रिश्ते और समाज',
    'Explore how people relate, communicate, work together and contribute to the families, communities and societies they are part of.',
    NULL,
    4
  ),
  (
    'future-and-contribution',
    'Future and Contribution',
    'भविष्य और योगदान',
    'Explore the relationship between human development, responsible innovation, work, society and the future we help create.',
    NULL,
    5
  )
ON CONFLICT (slug) DO NOTHING;

ALTER TABLE public.knowledge_domains ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.knowledge_domains FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.knowledge_domains FROM PUBLIC;
REVOKE ALL ON TABLE public.knowledge_domains FROM anon;
REVOKE ALL ON TABLE public.knowledge_domains FROM authenticated;
GRANT SELECT ON TABLE public.knowledge_domains TO anon;
GRANT SELECT ON TABLE public.knowledge_domains TO authenticated;
GRANT ALL ON TABLE public.knowledge_domains TO service_role;

DROP POLICY IF EXISTS knowledge_domains_select_public ON public.knowledge_domains;
CREATE POLICY knowledge_domains_select_public ON public.knowledge_domains
  FOR SELECT TO anon, authenticated
  USING (true);

COMMENT ON POLICY knowledge_domains_select_public ON public.knowledge_domains IS
  'Anyone may read the domain list. No write policies: only service_role writes.';
