-- Part 04: RLS, grants, staff helper.
-- Shared catalog: authenticated SELECT; staff/admin write.
-- Member-owned: own-row only for authenticated; staff via roles_permissions.

CREATE OR REPLACE FUNCTION public.is_staff_or_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.roles_permissions rp
    WHERE rp.user_id = auth.uid()
      AND rp.role IN ('staff', 'admin')
  );
$$;

REVOKE ALL ON FUNCTION public.is_staff_or_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_staff_or_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_staff_or_admin() TO service_role;

COMMENT ON FUNCTION public.is_staff_or_admin() IS
  'True when the JWT member has staff or admin in roles_permissions.';

DO $$
DECLARE
  t text;
  shared text[] := ARRAY[
    'practices',
    'learning_items',
    'featured_schedule',
    'recommendation_map',
    'announcements',
    'dashboard_sections',
    'module_status'
  ];
  owned text[] := ARRAY[
    'member_activity_events',
    'saved_items',
    'recently_viewed',
    'notifications'
  ];
BEGIN
  FOREACH t IN ARRAY shared LOOP
    IF to_regclass('public.' || t) IS NULL THEN
      CONTINUE;
    END IF;
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM authenticated', t);
    -- SELECT for all logged-in members; INSERT/UPDATE/DELETE allowed at grant level but staff-only via RLS.
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO authenticated', t);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
  END LOOP;

  FOREACH t IN ARRAY owned LOOP
    IF to_regclass('public.' || t) IS NULL THEN
      CONTINUE;
    END IF;
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM authenticated', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO authenticated', t);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
  END LOOP;
END $$;

-- Shared: read for any logged-in member; write staff/admin only.
-- (SELECT grant is enough for members; INSERT/UPDATE/DELETE granted but blocked by policy for non-staff.)

DROP POLICY IF EXISTS practices_select_authenticated ON public.practices;
CREATE POLICY practices_select_authenticated ON public.practices
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS practices_write_staff ON public.practices;
CREATE POLICY practices_write_staff ON public.practices
  FOR ALL TO authenticated
  USING (public.is_staff_or_admin())
  WITH CHECK (public.is_staff_or_admin());

DROP POLICY IF EXISTS learning_items_select_authenticated ON public.learning_items;
CREATE POLICY learning_items_select_authenticated ON public.learning_items
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS learning_items_write_staff ON public.learning_items;
CREATE POLICY learning_items_write_staff ON public.learning_items
  FOR ALL TO authenticated
  USING (public.is_staff_or_admin())
  WITH CHECK (public.is_staff_or_admin());

DROP POLICY IF EXISTS featured_schedule_select_authenticated ON public.featured_schedule;
CREATE POLICY featured_schedule_select_authenticated ON public.featured_schedule
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS featured_schedule_write_staff ON public.featured_schedule;
CREATE POLICY featured_schedule_write_staff ON public.featured_schedule
  FOR ALL TO authenticated
  USING (public.is_staff_or_admin())
  WITH CHECK (public.is_staff_or_admin());

DROP POLICY IF EXISTS recommendation_map_select_authenticated ON public.recommendation_map;
CREATE POLICY recommendation_map_select_authenticated ON public.recommendation_map
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS recommendation_map_write_staff ON public.recommendation_map;
CREATE POLICY recommendation_map_write_staff ON public.recommendation_map
  FOR ALL TO authenticated
  USING (public.is_staff_or_admin())
  WITH CHECK (public.is_staff_or_admin());

DROP POLICY IF EXISTS announcements_select_authenticated ON public.announcements;
CREATE POLICY announcements_select_authenticated ON public.announcements
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS announcements_write_staff ON public.announcements;
CREATE POLICY announcements_write_staff ON public.announcements
  FOR ALL TO authenticated
  USING (public.is_staff_or_admin())
  WITH CHECK (public.is_staff_or_admin());

DROP POLICY IF EXISTS dashboard_sections_select_authenticated ON public.dashboard_sections;
CREATE POLICY dashboard_sections_select_authenticated ON public.dashboard_sections
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS dashboard_sections_write_staff ON public.dashboard_sections;
CREATE POLICY dashboard_sections_write_staff ON public.dashboard_sections
  FOR ALL TO authenticated
  USING (public.is_staff_or_admin())
  WITH CHECK (public.is_staff_or_admin());

DROP POLICY IF EXISTS module_status_select_authenticated ON public.module_status;
CREATE POLICY module_status_select_authenticated ON public.module_status
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS module_status_write_staff ON public.module_status;
CREATE POLICY module_status_write_staff ON public.module_status
  FOR ALL TO authenticated
  USING (public.is_staff_or_admin())
  WITH CHECK (public.is_staff_or_admin());

-- Member-owned: own rows; staff/admin may access for support.

DROP POLICY IF EXISTS member_activity_events_select_own ON public.member_activity_events;
CREATE POLICY member_activity_events_select_own ON public.member_activity_events
  FOR SELECT TO authenticated
  USING (user_id = public.current_user_id() OR public.is_staff_or_admin());

DROP POLICY IF EXISTS member_activity_events_insert_own ON public.member_activity_events;
CREATE POLICY member_activity_events_insert_own ON public.member_activity_events
  FOR INSERT TO authenticated
  WITH CHECK (user_id = public.current_user_id() OR public.is_staff_or_admin());

DROP POLICY IF EXISTS member_activity_events_update_own ON public.member_activity_events;
CREATE POLICY member_activity_events_update_own ON public.member_activity_events
  FOR UPDATE TO authenticated
  USING (user_id = public.current_user_id() OR public.is_staff_or_admin())
  WITH CHECK (user_id = public.current_user_id() OR public.is_staff_or_admin());

DROP POLICY IF EXISTS member_activity_events_delete_own ON public.member_activity_events;
CREATE POLICY member_activity_events_delete_own ON public.member_activity_events
  FOR DELETE TO authenticated
  USING (user_id = public.current_user_id() OR public.is_staff_or_admin());

DROP POLICY IF EXISTS saved_items_select_own ON public.saved_items;
CREATE POLICY saved_items_select_own ON public.saved_items
  FOR SELECT TO authenticated
  USING (user_id = public.current_user_id() OR public.is_staff_or_admin());

DROP POLICY IF EXISTS saved_items_insert_own ON public.saved_items;
CREATE POLICY saved_items_insert_own ON public.saved_items
  FOR INSERT TO authenticated
  WITH CHECK (user_id = public.current_user_id() OR public.is_staff_or_admin());

DROP POLICY IF EXISTS saved_items_update_own ON public.saved_items;
CREATE POLICY saved_items_update_own ON public.saved_items
  FOR UPDATE TO authenticated
  USING (user_id = public.current_user_id() OR public.is_staff_or_admin())
  WITH CHECK (user_id = public.current_user_id() OR public.is_staff_or_admin());

DROP POLICY IF EXISTS saved_items_delete_own ON public.saved_items;
CREATE POLICY saved_items_delete_own ON public.saved_items
  FOR DELETE TO authenticated
  USING (user_id = public.current_user_id() OR public.is_staff_or_admin());

DROP POLICY IF EXISTS recently_viewed_select_own ON public.recently_viewed;
CREATE POLICY recently_viewed_select_own ON public.recently_viewed
  FOR SELECT TO authenticated
  USING (user_id = public.current_user_id() OR public.is_staff_or_admin());

DROP POLICY IF EXISTS recently_viewed_insert_own ON public.recently_viewed;
CREATE POLICY recently_viewed_insert_own ON public.recently_viewed
  FOR INSERT TO authenticated
  WITH CHECK (user_id = public.current_user_id() OR public.is_staff_or_admin());

DROP POLICY IF EXISTS recently_viewed_update_own ON public.recently_viewed;
CREATE POLICY recently_viewed_update_own ON public.recently_viewed
  FOR UPDATE TO authenticated
  USING (user_id = public.current_user_id() OR public.is_staff_or_admin())
  WITH CHECK (user_id = public.current_user_id() OR public.is_staff_or_admin());

DROP POLICY IF EXISTS recently_viewed_delete_own ON public.recently_viewed;
CREATE POLICY recently_viewed_delete_own ON public.recently_viewed
  FOR DELETE TO authenticated
  USING (user_id = public.current_user_id() OR public.is_staff_or_admin());

DROP POLICY IF EXISTS notifications_select_own ON public.notifications;
CREATE POLICY notifications_select_own ON public.notifications
  FOR SELECT TO authenticated
  USING (user_id = public.current_user_id() OR public.is_staff_or_admin());

DROP POLICY IF EXISTS notifications_insert_own ON public.notifications;
CREATE POLICY notifications_insert_own ON public.notifications
  FOR INSERT TO authenticated
  WITH CHECK (user_id = public.current_user_id() OR public.is_staff_or_admin());

DROP POLICY IF EXISTS notifications_update_own ON public.notifications;
CREATE POLICY notifications_update_own ON public.notifications
  FOR UPDATE TO authenticated
  USING (user_id = public.current_user_id() OR public.is_staff_or_admin())
  WITH CHECK (user_id = public.current_user_id() OR public.is_staff_or_admin());

DROP POLICY IF EXISTS notifications_delete_own ON public.notifications;
CREATE POLICY notifications_delete_own ON public.notifications
  FOR DELETE TO authenticated
  USING (user_id = public.current_user_id() OR public.is_staff_or_admin());
