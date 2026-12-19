-- Part 07 migration — NOT APPLIED YET. Apply to csl-test only after review.
--
-- Part 07 Step 1i: intellectual-property register and its links to learning items.
-- media_master_location is a text note (for example an archive shelf or drive name).
-- No master files are stored here and no storage bucket is used for masters.
-- Row security on and forced. No anon or authenticated access. service_role only.

CREATE TABLE IF NOT EXISTS public.ip_assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_code text NOT NULL,
  title text NOT NULL,
  original_script_reference text,
  author text,
  contributors text,
  created_on date,
  first_published_on date,
  copyright_owner text,
  legal_entity text,
  source_references text,
  media_master_location text,
  license text,
  derivative_notes text,
  created_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ip_assets_asset_code_unique UNIQUE (asset_code),
  CONSTRAINT ip_assets_asset_code_nonempty CHECK (length(btrim(asset_code)) > 0),
  CONSTRAINT ip_assets_title_nonempty CHECK (length(btrim(title)) > 0),
  CONSTRAINT ip_assets_first_published_after_created CHECK (
    first_published_on IS NULL OR created_on IS NULL OR first_published_on >= created_on
  )
);

COMMENT ON TABLE public.ip_assets IS
  'IP register: authorship, ownership, licence and source notes for content. service_role only.';
COMMENT ON COLUMN public.ip_assets.media_master_location IS
  'Text note on where the master lives. Not a file, key or public address.';

CREATE TABLE IF NOT EXISTS public.ip_asset_links (
  ip_asset_id uuid NOT NULL REFERENCES public.ip_assets (id) ON DELETE CASCADE,
  learning_item_id uuid NOT NULL REFERENCES public.learning_items (id) ON DELETE CASCADE,
  CONSTRAINT ip_asset_links_pkey PRIMARY KEY (ip_asset_id, learning_item_id)
);

CREATE INDEX IF NOT EXISTS ip_asset_links_learning_item_idx
  ON public.ip_asset_links (learning_item_id);

COMMENT ON TABLE public.ip_asset_links IS
  'Links IP assets to learning items. service_role only.';

ALTER TABLE public.ip_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ip_assets FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ip_assets FROM PUBLIC;
REVOKE ALL ON TABLE public.ip_assets FROM anon;
REVOKE ALL ON TABLE public.ip_assets FROM authenticated;
GRANT ALL ON TABLE public.ip_assets TO service_role;

ALTER TABLE public.ip_asset_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ip_asset_links FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ip_asset_links FROM PUBLIC;
REVOKE ALL ON TABLE public.ip_asset_links FROM anon;
REVOKE ALL ON TABLE public.ip_asset_links FROM authenticated;
GRANT ALL ON TABLE public.ip_asset_links TO service_role;

-- No member/visitor policies on purpose.
