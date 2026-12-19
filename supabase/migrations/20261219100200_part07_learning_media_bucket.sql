-- Part 07 migration — NOT APPLIED YET. Apply to csl-test only after review.
--
-- Part 07 Step 1c: server-only learning_media and one private bucket for module media.
-- Created before the learning_items extension because learning_items.media_id points here.
-- A row holds a storage key in the private bucket, never a public address.
-- Row security on and forced. No anon or authenticated access. service_role only.
--
-- Bucket learning-module-media: private, 50 MB, audio/mpeg, audio/mp4, video/mp4,
-- text/vtt and images. No master bucket and no PDF types in V1.
-- The API (service_role) alone creates short-lived signed links via the storage adapter.

CREATE TABLE IF NOT EXISTS public.learning_media (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  streaming_file_key text NOT NULL,
  caption_key text,
  mime_type text,
  streaming_file_bytes bigint,
  duration_seconds integer,
  rights_confirmed boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT learning_media_streaming_key_unique UNIQUE (streaming_file_key),
  CONSTRAINT learning_media_streaming_key_format CHECK (
    length(btrim(streaming_file_key)) > 0
    AND streaming_file_key !~ '^/'
    AND streaming_file_key !~* '^[a-z][a-z0-9+.-]*://'
    AND position('..' IN streaming_file_key) = 0
  ),
  CONSTRAINT learning_media_caption_key_format CHECK (
    caption_key IS NULL
    OR (
      length(btrim(caption_key)) > 0
      AND caption_key !~ '^/'
      AND caption_key !~* '^[a-z][a-z0-9+.-]*://'
      AND position('..' IN caption_key) = 0
      AND lower(caption_key) LIKE '%.vtt'
    )
  ),
  CONSTRAINT learning_media_mime_type_check CHECK (
    mime_type IS NULL OR mime_type IN ('audio/mpeg', 'audio/mp4', 'video/mp4')
  ),
  CONSTRAINT learning_media_bytes_check CHECK (
    streaming_file_bytes IS NULL
    OR (streaming_file_bytes >= 0 AND streaming_file_bytes <= 52428800)
  ),
  CONSTRAINT learning_media_duration_check CHECK (
    duration_seconds IS NULL OR duration_seconds >= 0
  )
);

COMMENT ON TABLE public.learning_media IS
  'Server-only module media: storage keys in the private learning-module-media bucket, size, duration and rights. Never exposed to members or visitors. service_role only.';
COMMENT ON COLUMN public.learning_media.streaming_file_key IS
  'Object key in the private learning-module-media bucket. Not a URL. Server creates signed links only.';
COMMENT ON COLUMN public.learning_media.caption_key IS
  'Optional WebVTT caption object key (.vtt) in the same private bucket.';

ALTER TABLE public.learning_media ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.learning_media FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.learning_media FROM PUBLIC;
REVOKE ALL ON TABLE public.learning_media FROM anon;
REVOKE ALL ON TABLE public.learning_media FROM authenticated;
GRANT ALL ON TABLE public.learning_media TO service_role;

-- No member/visitor policies on purpose. Staff CMS goes through /api with service_role.

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'learning-module-media',
  'learning-module-media',
  false,
  52428800,
  ARRAY[
    'audio/mpeg',
    'audio/mp4',
    'video/mp4',
    'text/vtt',
    'image/jpeg',
    'image/png',
    'image/webp'
  ]::text[]
)
ON CONFLICT (id) DO UPDATE
SET
  public = false,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Remove any accidental client policies on this bucket (deny-by-default for members).
DO $$
DECLARE
  pol record;
BEGIN
  FOR pol IN
    SELECT policyname
    FROM pg_policies
    WHERE schemaname = 'storage'
      AND tablename = 'objects'
      AND (
        qual::text ILIKE '%learning-module-media%'
        OR with_check::text ILIKE '%learning-module-media%'
      )
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON storage.objects', pol.policyname);
  END LOOP;
END $$;
