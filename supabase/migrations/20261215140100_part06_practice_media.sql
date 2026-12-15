-- Part 06 migration — NOT APPLIED YET. Apply to csl-test only after review.
--
-- Part 06 Step 2b: server-only practice_media (linked to practices).
-- Holds streaming/cover/transcript/master keys, rights and review fields.
-- Row security on and forced. No anon or authenticated policies. service_role only.
-- Media keys never belong on the public practices row.

CREATE TABLE IF NOT EXISTS public.practice_media (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  practice_id uuid NOT NULL REFERENCES public.practices (id) ON DELETE CASCADE,
  streaming_file_key text,
  cover_image_key text,
  transcript_key text,
  master_file_key text,
  rights_note text,
  rights_confirmed boolean NOT NULL DEFAULT false,
  reviewer uuid REFERENCES public.users (id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  approved_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  content_version integer NOT NULL DEFAULT 1
    CHECK (content_version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT practice_media_practice_unique UNIQUE (practice_id),
  CONSTRAINT practice_media_streaming_key_format CHECK (
    streaming_file_key IS NULL OR length(btrim(streaming_file_key)) > 0
  ),
  CONSTRAINT practice_media_cover_key_format CHECK (
    cover_image_key IS NULL OR length(btrim(cover_image_key)) > 0
  ),
  CONSTRAINT practice_media_transcript_key_format CHECK (
    transcript_key IS NULL OR length(btrim(transcript_key)) > 0
  ),
  CONSTRAINT practice_media_master_key_format CHECK (
    master_file_key IS NULL OR length(btrim(master_file_key)) > 0
  ),
  -- Approval always carries a time; reviewer may be recorded without approval yet.
  CONSTRAINT practice_media_reviewed_when_set CHECK (
    reviewed_at IS NULL OR reviewer IS NOT NULL
  ),
  CONSTRAINT practice_media_approved_implies_rights CHECK (
    approved_by IS NULL OR rights_confirmed = true
  )
);

CREATE INDEX IF NOT EXISTS practice_media_practice_id_idx
  ON public.practice_media (practice_id);

COMMENT ON TABLE public.practice_media IS
  'Server-only practice media and rights. Storage keys and review fields. Never exposed to members or visitors. service_role only.';
COMMENT ON COLUMN public.practice_media.streaming_file_key IS
  'Object key in the private streaming-audio bucket. Server creates signed links only.';
COMMENT ON COLUMN public.practice_media.master_file_key IS
  'Object key in the separate private masters bucket. Never streamed to browsers.';
COMMENT ON COLUMN public.practice_media.rights_confirmed IS
  'True only when rights to publish the audio are confirmed.';
COMMENT ON COLUMN public.practice_media.approved_by IS
  'Staff/admin user who approved this content version for publish.';
COMMENT ON COLUMN public.practice_media.content_version IS
  'Monotonic content version for this practice media row.';

ALTER TABLE public.practice_media ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.practice_media FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.practice_media FROM PUBLIC;
REVOKE ALL ON TABLE public.practice_media FROM anon;
REVOKE ALL ON TABLE public.practice_media FROM authenticated;
GRANT ALL ON TABLE public.practice_media TO service_role;

-- No member/visitor policies on purpose. Staff CMS must go through /api with service_role.
