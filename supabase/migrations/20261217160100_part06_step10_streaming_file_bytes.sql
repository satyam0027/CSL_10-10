-- Part 06 migration — NOT APPLIED YET. Apply to csl-test only after review.
--
-- Part 06 Step 10b: store streaming file size for the monthly transfer estimate.
-- Saved later at upload confirm. This file only adds the column and backfills
-- existing rows from storage.objects metadata when a matching object and size exist.
-- Rows with no object, or no numeric size, stay NULL.

ALTER TABLE public.practice_media
  ADD COLUMN IF NOT EXISTS streaming_file_bytes bigint;

ALTER TABLE public.practice_media
  DROP CONSTRAINT IF EXISTS practice_media_streaming_file_bytes_check;

ALTER TABLE public.practice_media
  ADD CONSTRAINT practice_media_streaming_file_bytes_check
  CHECK (streaming_file_bytes IS NULL OR streaming_file_bytes >= 0);

COMMENT ON COLUMN public.practice_media.streaming_file_bytes IS
  'Byte size of the private streaming object, saved at upload confirm. Used only for anonymous monthly transfer estimates. Null when unknown.';

-- Backfill where the stream object exists and metadata.size is a non-negative integer.
-- Does not overwrite a size already stored.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'storage'
      AND table_name = 'objects'
  ) AND EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'storage'
      AND table_name = 'objects'
      AND column_name = 'metadata'
  ) THEN
    UPDATE public.practice_media AS m
    SET streaming_file_bytes = src.size_bytes
    FROM (
      SELECT
        o.name AS object_key,
        CASE
          WHEN (o.metadata ->> 'size') ~ '^[0-9]+$'
            THEN (o.metadata ->> 'size')::bigint
          ELSE NULL
        END AS size_bytes
      FROM storage.objects AS o
      WHERE o.bucket_id = 'practice-audio-stream'
    ) AS src
    WHERE m.streaming_file_key IS NOT NULL
      AND m.streaming_file_key = src.object_key
      AND src.size_bytes IS NOT NULL
      AND m.streaming_file_bytes IS NULL;
  END IF;
END $$;
