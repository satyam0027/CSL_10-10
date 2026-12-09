-- Unified role vocabulary for all parts.
-- visitor = unauthenticated (not stored). Stored: free_member, daily_member, expert, staff, admin.
-- Experts continue to see only assigned rows via existing RLS (expert_user_id = auth.uid()).

-- Map legacy role names before tightening the check constraint.
UPDATE public.roles_permissions
SET role = 'free_member'
WHERE role = 'member';

UPDATE public.roles_permissions
SET role = 'staff'
WHERE role = 'instructor';

ALTER TABLE public.roles_permissions
  DROP CONSTRAINT IF EXISTS roles_permissions_role_check;

ALTER TABLE public.roles_permissions
  ADD CONSTRAINT roles_permissions_role_check
  CHECK (
    role IN (
      'free_member',
      'daily_member',
      'expert',
      'staff',
      'admin',
      -- transitional read of any not-yet-migrated rows
      'member',
      'instructor'
    )
  );

COMMENT ON TABLE public.roles_permissions IS
  'One role table for all parts: free_member, daily_member, expert, staff, admin (+ admin_sub_role). Visitor is unauthenticated and not stored. Experts see only assigned records.';

COMMENT ON COLUMN public.roles_permissions.role IS
  'free_member | daily_member | expert | staff | admin. Paid level display name: Daily Member.';
