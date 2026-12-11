-- Part 04: member-owned tables (user_id + own-row RLS in later migration).

CREATE TABLE IF NOT EXISTS public.member_activity_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  event_type text NOT NULL,
  subject_kind text,
  subject_id uuid,
  subject_key text,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  dedupe_key text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT member_activity_events_type_nonempty CHECK (length(btrim(event_type)) > 0),
  CONSTRAINT member_activity_events_dedupe_nonempty CHECK (length(btrim(dedupe_key)) > 0),
  -- Blocks duplicate events for the same member + dedupe_key
  CONSTRAINT member_activity_events_user_dedupe_unique UNIQUE (user_id, dedupe_key)
);

CREATE INDEX IF NOT EXISTS member_activity_events_user_occurred_idx
  ON public.member_activity_events (user_id, occurred_at DESC);

COMMENT ON TABLE public.member_activity_events IS
  'Member activity stream. Unique (user_id, dedupe_key) ignores duplicate inserts.';
COMMENT ON COLUMN public.member_activity_events.dedupe_key IS
  'Client/server idempotency key. Duplicate (user_id, dedupe_key) is rejected.';

CREATE TABLE IF NOT EXISTS public.saved_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  item_kind text NOT NULL
    CHECK (item_kind IN ('practice', 'learning_item')),
  item_id uuid NOT NULL,
  item_key text,
  saved_at timestamptz NOT NULL DEFAULT now(),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT saved_items_user_item_unique UNIQUE (user_id, item_kind, item_id)
);

CREATE INDEX IF NOT EXISTS saved_items_user_saved_idx
  ON public.saved_items (user_id, saved_at DESC);

COMMENT ON TABLE public.saved_items IS
  'Member saved practices / learning items. Own rows only.';

CREATE TABLE IF NOT EXISTS public.recently_viewed (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  item_kind text NOT NULL
    CHECK (item_kind IN ('practice', 'learning_item')),
  item_id uuid NOT NULL,
  item_key text,
  viewed_at timestamptz NOT NULL DEFAULT now(),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT recently_viewed_user_item_unique UNIQUE (user_id, item_kind, item_id)
);

CREATE INDEX IF NOT EXISTS recently_viewed_user_viewed_idx
  ON public.recently_viewed (user_id, viewed_at DESC);

COMMENT ON TABLE public.recently_viewed IS
  'Member recently viewed catalogue items. Own rows only.';

CREATE TABLE IF NOT EXISTS public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  channel text NOT NULL DEFAULT 'in_app'
    CHECK (channel IN ('in_app', 'email', 'push', 'whatsapp')),
  title text NOT NULL,
  body text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'unread'
    CHECK (status IN ('unread', 'read', 'archived')),
  related_kind text,
  related_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT notifications_title_nonempty CHECK (length(btrim(title)) > 0)
);

CREATE INDEX IF NOT EXISTS notifications_user_created_idx
  ON public.notifications (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS notifications_user_status_idx
  ON public.notifications (user_id, status);

COMMENT ON TABLE public.notifications IS
  'In-app (and channel) notifications for a member. Own rows only. No health claims.';
