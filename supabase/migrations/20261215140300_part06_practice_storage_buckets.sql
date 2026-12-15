-- Part 06 migration — NOT APPLIED YET. Apply to csl-test only after review.
--
-- Part 06 Step 2d: two private Supabase Storage buckets for practice audio.
--   practice-audio-stream  — streaming files (and cover / transcript objects), 50 MB max
--   practice-audio-masters — master files only (never browser-facing)
--
-- Masters: the masters bucket is kept for a future paid plan or another host.
-- Until then, master files stay in the studio archive and are not required for
-- publish or member playback. Streaming objects live only in practice-audio-stream.
--
-- No public access. No member/anon storage.objects policies.
-- The API (service_role) alone creates short-lived signed links via the storage adapter.

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'practice-audio-stream',
  'practice-audio-stream',
  false,
  52428800,
  ARRAY[
    'audio/mpeg',
    'audio/mp4',
    'audio/aac',
    'audio/wav',
    'audio/x-wav',
    'audio/ogg',
    'image/jpeg',
    'image/png',
    'image/webp',
    'text/vtt',
    'text/plain'
  ]::text[]
)
ON CONFLICT (id) DO UPDATE
SET
  public = false,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Masters bucket retained for later (paid plan / external host). Not used for streaming.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'practice-audio-masters',
  'practice-audio-masters',
  false,
  524288000,
  ARRAY[
    'audio/mpeg',
    'audio/mp4',
    'audio/aac',
    'audio/wav',
    'audio/x-wav',
    'audio/ogg',
    'audio/flac',
    'application/octet-stream'
  ]::text[]
)
ON CONFLICT (id) DO UPDATE
SET
  public = false,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Remove any accidental client policies on these buckets (deny-by-default for members).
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
        qual::text ILIKE '%practice-audio-stream%'
        OR with_check::text ILIKE '%practice-audio-stream%'
        OR qual::text ILIKE '%practice-audio-masters%'
        OR with_check::text ILIKE '%practice-audio-masters%'
      )
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON storage.objects', pol.policyname);
  END LOOP;
END $$;
