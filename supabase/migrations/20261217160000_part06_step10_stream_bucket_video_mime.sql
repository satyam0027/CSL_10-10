-- Part 06 migration — NOT APPLIED YET. Apply to csl-test only after review.
--
-- Part 06 Step 10a: allow short test MP4 files in the private stream bucket.
-- Size limit stays 50 MB (52428800). Bucket stays private.
-- text/vtt remains allowed so video captions can be uploaded.
-- Masters bucket is unchanged.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM storage.buckets WHERE id = 'practice-audio-stream'
  ) THEN
    RAISE EXCEPTION
      'practice-audio-stream bucket is missing; apply 20261215140300_part06_practice_storage_buckets first';
  END IF;
END $$;

UPDATE storage.buckets
SET
  public = false,
  file_size_limit = 52428800,
  allowed_mime_types = ARRAY[
    'audio/mpeg',
    'audio/mp4',
    'audio/aac',
    'audio/wav',
    'audio/x-wav',
    'audio/ogg',
    'video/mp4',
    'image/jpeg',
    'image/png',
    'image/webp',
    'text/vtt',
    'text/plain'
  ]::text[]
WHERE id = 'practice-audio-stream';
