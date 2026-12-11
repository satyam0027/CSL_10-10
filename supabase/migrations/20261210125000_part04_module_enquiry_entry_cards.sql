-- Part 04: enquiry status for module_status + entry-card module seeds +
-- align dashboard_sections keys with Home section_order.

ALTER TABLE public.module_status
  DROP CONSTRAINT IF EXISTS module_status_status_check;

ALTER TABLE public.module_status
  ADD CONSTRAINT module_status_status_check
  CHECK (status IN ('available', 'coming_soon', 'enquiry', 'maintenance', 'disabled'));

COMMENT ON COLUMN public.module_status.status IS
  'available | coming_soon | enquiry | maintenance | disabled. Entry cards use Available / Coming soon / Enquiry.';

INSERT INTO public.module_status (module_key, status, label, metadata, updated_at)
VALUES
  ('checkin', 'coming_soon', 'Life Reset Check-in', '{"seed":"part04_entry"}'::jsonb, now()),
  ('experts', 'coming_soon', 'Yoga & Ayurveda', '{"seed":"part04_entry"}'::jsonb, now()),
  ('academy', 'coming_soon', 'Academy & Courses', '{"seed":"part04_entry"}'::jsonb, now()),
  ('mentorship', 'enquiry', 'Personal Mentorship', '{"seed":"part04_entry"}'::jsonb, now()),
  ('programs', 'coming_soon', 'Programs', '{"seed":"part04_entry"}'::jsonb, now()),
  ('daily', 'coming_soon', 'CureSoulLife Daily', '{"seed":"part04_entry"}'::jsonb, now())
ON CONFLICT (module_key) DO UPDATE
SET
  label = EXCLUDED.label,
  updated_at = now(),
  metadata = COALESCE(public.module_status.metadata, '{}'::jsonb) || EXCLUDED.metadata;

-- Home section toggles (keys match api/_lib/dashboard-home SECTION_KEYS).
INSERT INTO public.dashboard_sections (section_key, title, sort_order, is_enabled, metadata, updated_at)
VALUES
  ('welcome', 'Welcome', 0, true, '{"seed":"part04_entry"}'::jsonb, now()),
  ('today_practice', 'Today''s Practice', 1, true, '{"seed":"part04_entry"}'::jsonb, now()),
  ('continue_journey', 'Continue Your Journey', 2, true, '{"seed":"part04_entry"}'::jsonb, now()),
  ('upcoming_session', 'Upcoming Session', 3, true, '{"seed":"part04_entry"}'::jsonb, now()),
  ('explore_journey', 'Explore Your Journey', 4, true, '{"seed":"part04_entry"}'::jsonb, now()),
  ('recommended', 'Recommended for You', 5, true, '{"seed":"part04_entry"}'::jsonb, now()),
  ('entry_cards', 'Journey entry cards', 6, true, '{"seed":"part04_entry"}'::jsonb, now()),
  ('weekly_activity', 'My Weekly Activity', 7, true, '{"seed":"part04_entry"}'::jsonb, now()),
  ('my_learning', 'My Learning', 8, true, '{"seed":"part04_entry"}'::jsonb, now()),
  ('upcoming_programs', 'Upcoming Programs', 9, true, '{"seed":"part04_entry"}'::jsonb, now()),
  ('announcement', 'Announcement', 10, true, '{"seed":"part04_entry"}'::jsonb, now()),
  ('install_pwa', 'Install', 11, true, '{"seed":"part04_entry"}'::jsonb, now())
ON CONFLICT (section_key) DO UPDATE
SET
  title = EXCLUDED.title,
  sort_order = EXCLUDED.sort_order,
  updated_at = now(),
  metadata = COALESCE(public.dashboard_sections.metadata, '{}'::jsonb) || EXCLUDED.metadata;
