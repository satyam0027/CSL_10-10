-- Part 06 migration — NOT APPLIED YET. Apply to csl-test only after review.
--
-- Part 06 Step 2e: practices row security — published only for authenticated members.
-- Anonymous visitors get NO direct database access to practices (no anon GRANT/policy).
-- Public pages and guests go through /api with service_role.
-- Staff/admin still see every status via is_staff_or_admin().
-- Does not open practice_media (that table stays service_role only).

REVOKE ALL ON TABLE public.practices FROM anon;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.practices TO authenticated;
GRANT ALL ON TABLE public.practices TO service_role;

DROP POLICY IF EXISTS practices_select_authenticated ON public.practices;
DROP POLICY IF EXISTS practices_select_published_authenticated ON public.practices;
DROP POLICY IF EXISTS practices_select_published_anon ON public.practices;
DROP POLICY IF EXISTS practices_select_staff ON public.practices;
DROP POLICY IF EXISTS practices_write_staff ON public.practices;

-- Logged-in members: published only; staff/admin: all statuses
CREATE POLICY practices_select_published_authenticated ON public.practices
  FOR SELECT TO authenticated
  USING (
    publication_status = 'published'
    OR public.is_staff_or_admin()
  );

-- Staff/admin writes
CREATE POLICY practices_write_staff ON public.practices
  FOR ALL TO authenticated
  USING (public.is_staff_or_admin())
  WITH CHECK (public.is_staff_or_admin());

COMMENT ON POLICY practices_select_published_authenticated ON public.practices IS
  'Members see published practices; staff/admin see all statuses. No anon access.';
