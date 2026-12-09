-- Part 03: extensions, users, verified_contacts, display_id CSL-M-######
-- Internal primary keys are UUIDs. display_id is never the key.
-- Email and mobile are never primary keys.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Supabase provides these roles; create defensively for local/PGlite test DBs.
DO $$ BEGIN
  CREATE ROLE anon NOLOGIN;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$ BEGIN
  CREATE ROLE authenticated NOLOGIN;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$ BEGIN
  CREATE ROLE service_role NOLOGIN BYPASSRLS;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.current_user_id()
RETURNS uuid
LANGUAGE sql
STABLE
AS $$
  SELECT auth.uid();
$$;

CREATE SEQUENCE IF NOT EXISTS public.member_display_id_seq
  AS bigint
  START WITH 1
  INCREMENT BY 1
  MINVALUE 1
  NO MAXVALUE
  CACHE 1;

CREATE OR REPLACE FUNCTION public.format_member_display_id(n bigint)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT 'CSL-M-' || lpad(n::text, 6, '0');
$$;

CREATE OR REPLACE FUNCTION public.users_assign_display_id()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.display_id IS NULL OR btrim(NEW.display_id) = '' THEN
    NEW.display_id := public.format_member_display_id(nextval('public.member_display_id_seq'));
  END IF;
  RETURN NEW;
END;
$$;

CREATE TABLE public.users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  display_id text NOT NULL,
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'suspended', 'closed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  CONSTRAINT users_display_id_format CHECK (display_id ~ '^CSL-M-[0-9]{6}$')
);

CREATE UNIQUE INDEX users_display_id_uidx ON public.users (display_id);

CREATE TRIGGER users_assign_display_id_trg
  BEFORE INSERT ON public.users
  FOR EACH ROW
  EXECUTE FUNCTION public.users_assign_display_id();

COMMENT ON TABLE public.users IS 'Member accounts. PK is UUID id. display_id (CSL-M-000001) is human-facing only.';
COMMENT ON COLUMN public.users.id IS 'Internal UUID primary key; equals auth.uid() when using Supabase Auth.';
COMMENT ON COLUMN public.users.display_id IS 'Auto-generated display code CSL-M-######. Never use as a foreign key or auth key.';

-- Verified email / mobile. Contact values are attributes, never keys.
CREATE TABLE public.verified_contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  channel text NOT NULL CHECK (channel IN ('email', 'mobile')),
  value_normalized text NOT NULL,
  value_display text,
  verified_at timestamptz NOT NULL DEFAULT now(),
  is_primary boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT verified_contacts_value_nonempty CHECK (length(btrim(value_normalized)) > 0)
);

CREATE UNIQUE INDEX verified_contacts_channel_value_uidx
  ON public.verified_contacts (channel, value_normalized);

CREATE UNIQUE INDEX verified_contacts_one_primary_per_channel_uidx
  ON public.verified_contacts (user_id, channel)
  WHERE is_primary;

CREATE INDEX verified_contacts_user_id_idx ON public.verified_contacts (user_id);

COMMENT ON TABLE public.verified_contacts IS 'Verified email/mobile for a user. value_normalized is unique per channel but is never the primary key.';
COMMENT ON COLUMN public.verified_contacts.value_normalized IS 'Normalized contact string. Not a primary key; not for use as member identity in APIs.';
