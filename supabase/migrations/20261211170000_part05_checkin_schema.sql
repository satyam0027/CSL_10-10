-- Part 05: Life Reset Check-in schema (TEST).
-- Shared content: members SELECT; staff/admin write.
-- Member data: own-row for authenticated; guests only via service_role + hashed cookie.
-- Leaves public.assessment_records unchanged. No old SQLite import.
-- Server must return only approved i18n (English until Hindi is approved). Idempotent.

-- ---------------------------------------------------------------------------
-- Shared content
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.questionnaire_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assessment_key text NOT NULL DEFAULT 'life_reset',
  version_code text NOT NULL,
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'approved', 'archived')),
  shared_prompt_i18n jsonb NOT NULL DEFAULT '{}'::jsonb,
  domain_labels_i18n jsonb NOT NULL DEFAULT '{}'::jsonb,
  score_caption_i18n jsonb NOT NULL DEFAULT '{}'::jsonb,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT questionnaire_versions_code_nonempty CHECK (length(btrim(version_code)) > 0),
  CONSTRAINT questionnaire_versions_unique UNIQUE (assessment_key, version_code)
);

COMMENT ON TABLE public.questionnaire_versions IS
  'Check-in questionnaire versions. Draft until approved. Server serves only approved versions; i18n locales need is_approved true (Hindi hidden until approved).';

CREATE TABLE IF NOT EXISTS public.questions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  questionnaire_version_id uuid NOT NULL
    REFERENCES public.questionnaire_versions (id) ON DELETE CASCADE,
  question_number integer NOT NULL CHECK (question_number >= 1 AND question_number <= 33),
  domain_key text NOT NULL,
  question_kind text NOT NULL CHECK (question_kind IN ('frequency', 'preference')),
  is_scored boolean NOT NULL DEFAULT false,
  reverse_score boolean NOT NULL DEFAULT false,
  option_group text NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  prompt_i18n jsonb NOT NULL DEFAULT '{}'::jsonb,
  helper_i18n jsonb NOT NULL DEFAULT '{}'::jsonb,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT questions_domain_nonempty CHECK (length(btrim(domain_key)) > 0),
  CONSTRAINT questions_option_group_nonempty CHECK (length(btrim(option_group)) > 0),
  CONSTRAINT questions_number_unique UNIQUE (questionnaire_version_id, question_number)
);

CREATE INDEX IF NOT EXISTS questions_version_idx ON public.questions (questionnaire_version_id);

COMMENT ON TABLE public.questions IS
  'Check-in questions. prompt_i18n/helper_i18n shape: {en:{text,is_approved},hi:{text,is_approved}}. Server returns approved locales only.';

CREATE TABLE IF NOT EXISTS public.answer_options (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  questionnaire_version_id uuid NOT NULL
    REFERENCES public.questionnaire_versions (id) ON DELETE CASCADE,
  option_group text NOT NULL,
  value text NOT NULL,
  score numeric(4, 2),
  excludes_from_scoring boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 0,
  label_i18n jsonb NOT NULL DEFAULT '{}'::jsonb,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT answer_options_group_nonempty CHECK (length(btrim(option_group)) > 0),
  CONSTRAINT answer_options_value_nonempty CHECK (length(btrim(value)) > 0),
  CONSTRAINT answer_options_unique UNIQUE (questionnaire_version_id, option_group, value)
);

CREATE INDEX IF NOT EXISTS answer_options_version_group_idx
  ON public.answer_options (questionnaire_version_id, option_group);

CREATE TABLE IF NOT EXISTS public.scoring_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assessment_key text NOT NULL DEFAULT 'life_reset',
  version_code text NOT NULL,
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'approved', 'archived')),
  rules jsonb NOT NULL DEFAULT '{}'::jsonb,
  band_definitions jsonb NOT NULL DEFAULT '{}'::jsonb,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT scoring_versions_unique UNIQUE (assessment_key, version_code)
);

COMMENT ON TABLE public.scoring_versions IS
  'Scoring/band rules (Step 4+). Not used by Step 3 answer flow.';

CREATE TABLE IF NOT EXISTS public.interpretation_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assessment_key text NOT NULL DEFAULT 'life_reset',
  template_key text NOT NULL,
  domain_key text,
  band_key text,
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'approved', 'archived')),
  body_i18n jsonb NOT NULL DEFAULT '{}'::jsonb,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT interpretation_templates_key_nonempty CHECK (length(btrim(template_key)) > 0)
);

CREATE TABLE IF NOT EXISTS public.observation_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assessment_key text NOT NULL DEFAULT 'life_reset',
  rule_key text NOT NULL,
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'approved', 'archived')),
  match_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  body_i18n jsonb NOT NULL DEFAULT '{}'::jsonb,
  sort_order integer NOT NULL DEFAULT 0,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT observation_rules_key_nonempty CHECK (length(btrim(rule_key)) > 0),
  CONSTRAINT observation_rules_unique UNIQUE (assessment_key, rule_key)
);

CREATE TABLE IF NOT EXISTS public.reflection_exercises (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assessment_key text NOT NULL DEFAULT 'life_reset',
  exercise_key text NOT NULL,
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'approved', 'archived')),
  domain_key text,
  title_i18n jsonb NOT NULL DEFAULT '{}'::jsonb,
  body_i18n jsonb NOT NULL DEFAULT '{}'::jsonb,
  sort_order integer NOT NULL DEFAULT 0,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT reflection_exercises_key_nonempty CHECK (length(btrim(exercise_key)) > 0),
  CONSTRAINT reflection_exercises_unique UNIQUE (assessment_key, exercise_key)
);

CREATE TABLE IF NOT EXISTS public.plan_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assessment_key text NOT NULL DEFAULT 'life_reset',
  plan_key text NOT NULL,
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'approved', 'archived')),
  priority_key text,
  days_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  body_i18n jsonb NOT NULL DEFAULT '{}'::jsonb,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT plan_templates_key_nonempty CHECK (length(btrim(plan_key)) > 0),
  CONSTRAINT plan_templates_unique UNIQUE (assessment_key, plan_key)
);

CREATE TABLE IF NOT EXISTS public.report_pricing (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assessment_key text NOT NULL DEFAULT 'life_reset',
  product_sku text NOT NULL,
  amount_paise integer NOT NULL CHECK (amount_paise >= 0),
  currency text NOT NULL DEFAULT 'INR',
  is_active boolean NOT NULL DEFAULT false,
  guest_retention_days integer NOT NULL DEFAULT 7
    CHECK (guest_retention_days >= 1 AND guest_retention_days <= 365),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT report_pricing_sku_nonempty CHECK (length(btrim(product_sku)) > 0),
  CONSTRAINT report_pricing_assessment_unique UNIQUE (assessment_key)
);

COMMENT ON TABLE public.report_pricing IS
  'Detailed report price from admin settings (not hard-coded in pages). is_active false until checkout opens.';

INSERT INTO public.report_pricing (
  assessment_key, product_sku, amount_paise, currency, is_active, guest_retention_days, metadata
)
VALUES (
  'life_reset',
  'life-reset-detailed-report',
  29900,
  'INR',
  false,
  7,
  jsonb_build_object('seed', 'part05', 'shop_visible', false, 'purchasable', false)
)
ON CONFLICT (assessment_key) DO UPDATE
SET
  product_sku = EXCLUDED.product_sku,
  is_active = false,
  metadata = COALESCE(public.report_pricing.metadata, '{}'::jsonb) || EXCLUDED.metadata,
  updated_at = now();

INSERT INTO public.products (sku, title, product_kind, is_published, metadata, updated_at)
VALUES (
  'life-reset-detailed-report',
  'Life Reset Detailed Report',
  'digital',
  false,
  jsonb_build_object(
    'seed', 'part05',
    'assessment_key', 'life_reset',
    'inactive', true,
    'shop_visible', false,
    'purchasable', false,
    'price_source', 'report_pricing.amount_paise',
    'note', 'Unpublished until checkout opens. Amount from report_pricing only.'
  ),
  now()
)
ON CONFLICT (sku) DO UPDATE
SET
  title = EXCLUDED.title,
  is_published = false,
  metadata = COALESCE(public.products.metadata, '{}'::jsonb) || EXCLUDED.metadata,
  updated_at = now();

-- ---------------------------------------------------------------------------
-- Member / guest attempt data
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.assessment_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assessment_key text NOT NULL DEFAULT 'life_reset',
  questionnaire_version_id uuid REFERENCES public.questionnaire_versions (id) ON DELETE RESTRICT,
  user_id uuid REFERENCES public.users (id) ON DELETE CASCADE,
  guest_token_hash text,
  status text NOT NULL DEFAULT 'in_progress'
    CHECK (status IN ('in_progress', 'completed', 'expired', 'abandoned')),
  current_question_number integer NOT NULL DEFAULT 1
    CHECK (current_question_number >= 1 AND current_question_number <= 33),
  locale text NOT NULL DEFAULT 'en' CHECK (locale IN ('en', 'hi')),
  admin_optional_noida text,
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  attached_at timestamptz,
  expires_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT assessment_attempts_actor_present CHECK (
    user_id IS NOT NULL OR guest_token_hash IS NOT NULL
  ),
  CONSTRAINT assessment_attempts_guest_hash_format CHECK (
    guest_token_hash IS NULL OR guest_token_hash ~ '^[a-f0-9]{64}$'
  )
);

CREATE INDEX IF NOT EXISTS assessment_attempts_user_id_idx
  ON public.assessment_attempts (user_id) WHERE user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS assessment_attempts_guest_hash_idx
  ON public.assessment_attempts (guest_token_hash) WHERE guest_token_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS assessment_attempts_expires_at_idx
  ON public.assessment_attempts (expires_at)
  WHERE expires_at IS NOT NULL AND user_id IS NULL;

COMMENT ON TABLE public.assessment_attempts IS
  'Check-in attempts. Guests: guest_token_hash only (HttpOnly cookie). Members: user_id. admin_optional_noida never returned to members — staff endpoints only.';

CREATE TABLE IF NOT EXISTS public.assessment_responses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id uuid NOT NULL REFERENCES public.assessment_attempts (id) ON DELETE CASCADE,
  user_id uuid REFERENCES public.users (id) ON DELETE CASCADE,
  question_number integer NOT NULL CHECK (question_number >= 1 AND question_number <= 33),
  option_value text,
  is_skipped boolean NOT NULL DEFAULT false,
  answered_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT assessment_responses_unique UNIQUE (attempt_id, question_number),
  CONSTRAINT assessment_responses_value_or_skip CHECK (
    is_skipped = true OR option_value IS NOT NULL
  )
);

CREATE INDEX IF NOT EXISTS assessment_responses_attempt_idx
  ON public.assessment_responses (attempt_id);
CREATE INDEX IF NOT EXISTS assessment_responses_user_id_idx
  ON public.assessment_responses (user_id) WHERE user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.assessment_scores (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id uuid NOT NULL REFERENCES public.assessment_attempts (id) ON DELETE CASCADE,
  user_id uuid REFERENCES public.users (id) ON DELETE CASCADE,
  scoring_version_id uuid REFERENCES public.scoring_versions (id) ON DELETE SET NULL,
  domain_scores jsonb NOT NULL DEFAULT '{}'::jsonb,
  computed_at timestamptz NOT NULL DEFAULT now(),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT assessment_scores_attempt_unique UNIQUE (attempt_id)
);

CREATE TABLE IF NOT EXISTS public.assessment_consents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id uuid NOT NULL REFERENCES public.assessment_attempts (id) ON DELETE CASCADE,
  user_id uuid REFERENCES public.users (id) ON DELETE CASCADE,
  consent_type text NOT NULL,
  granted boolean NOT NULL DEFAULT false,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT assessment_consents_type_nonempty CHECK (length(btrim(consent_type)) > 0)
);

CREATE INDEX IF NOT EXISTS assessment_consents_attempt_idx
  ON public.assessment_consents (attempt_id);

CREATE TABLE IF NOT EXISTS public.reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id uuid NOT NULL REFERENCES public.assessment_attempts (id) ON DELETE CASCADE,
  user_id uuid REFERENCES public.users (id) ON DELETE CASCADE,
  report_kind text NOT NULL DEFAULT 'detailed'
    CHECK (report_kind IN ('basic', 'detailed')),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'ready', 'failed', 'revoked')),
  order_id uuid,
  unlocked_at timestamptz,
  storage_key text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS reports_attempt_idx ON public.reports (attempt_id);
CREATE INDEX IF NOT EXISTS reports_user_id_idx ON public.reports (user_id) WHERE user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.assessment_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id uuid REFERENCES public.assessment_attempts (id) ON DELETE SET NULL,
  user_id uuid REFERENCES public.users (id) ON DELETE SET NULL,
  event_type text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT assessment_events_type_nonempty CHECK (length(btrim(event_type)) > 0)
);

CREATE INDEX IF NOT EXISTS assessment_events_attempt_idx
  ON public.assessment_events (attempt_id);
CREATE INDEX IF NOT EXISTS assessment_events_created_idx
  ON public.assessment_events (created_at DESC);

COMMENT ON TABLE public.assessment_events IS
  'Operational events for check-in (start, answer, resume). No analytics to GA/Meta. Do not put health claims in payload.';

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  t text;
  shared text[] := ARRAY[
    'questionnaire_versions',
    'questions',
    'answer_options',
    'scoring_versions',
    'interpretation_templates',
    'observation_rules',
    'reflection_exercises',
    'plan_templates',
    'report_pricing'
  ];
  owned text[] := ARRAY[
    'assessment_attempts',
    'assessment_responses',
    'assessment_scores',
    'assessment_consents',
    'reports',
    'assessment_events'
  ];
BEGIN
  FOREACH t IN ARRAY shared LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM authenticated', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO authenticated', t);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
  END LOOP;
  FOREACH t IN ARRAY owned LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM authenticated', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE public.%I TO authenticated', t);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
  END LOOP;
END $$;

-- Shared: members read; staff write. (Server still filters approved i18n / version status.)
DO $$
DECLARE
  t text;
  shared text[] := ARRAY[
    'questionnaire_versions', 'questions', 'answer_options', 'scoring_versions',
    'interpretation_templates', 'observation_rules', 'reflection_exercises',
    'plan_templates', 'report_pricing'
  ];
BEGIN
  FOREACH t IN ARRAY shared LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_select_authenticated', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (true)',
      t || '_select_authenticated', t
    );
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_write_staff', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING (public.is_staff_or_admin()) WITH CHECK (public.is_staff_or_admin())',
      t || '_write_staff', t
    );
  END LOOP;
END $$;

-- Attempts: own-row for members; no anon; guests only via service_role.
DROP POLICY IF EXISTS assessment_attempts_select_own ON public.assessment_attempts;
CREATE POLICY assessment_attempts_select_own ON public.assessment_attempts
  FOR SELECT TO authenticated
  USING (user_id = public.current_user_id());

DROP POLICY IF EXISTS assessment_attempts_insert_own ON public.assessment_attempts;
CREATE POLICY assessment_attempts_insert_own ON public.assessment_attempts
  FOR INSERT TO authenticated
  WITH CHECK (user_id = public.current_user_id());

DROP POLICY IF EXISTS assessment_attempts_update_own ON public.assessment_attempts;
CREATE POLICY assessment_attempts_update_own ON public.assessment_attempts
  FOR UPDATE TO authenticated
  USING (user_id = public.current_user_id())
  WITH CHECK (user_id = public.current_user_id());

DROP POLICY IF EXISTS assessment_attempts_staff_select ON public.assessment_attempts;
CREATE POLICY assessment_attempts_staff_select ON public.assessment_attempts
  FOR SELECT TO authenticated
  USING (public.is_staff_or_admin());

DROP POLICY IF EXISTS assessment_responses_select_own ON public.assessment_responses;
CREATE POLICY assessment_responses_select_own ON public.assessment_responses
  FOR SELECT TO authenticated
  USING (user_id = public.current_user_id());

DROP POLICY IF EXISTS assessment_responses_insert_own ON public.assessment_responses;
CREATE POLICY assessment_responses_insert_own ON public.assessment_responses
  FOR INSERT TO authenticated
  WITH CHECK (user_id = public.current_user_id());

DROP POLICY IF EXISTS assessment_responses_update_own ON public.assessment_responses;
CREATE POLICY assessment_responses_update_own ON public.assessment_responses
  FOR UPDATE TO authenticated
  USING (user_id = public.current_user_id())
  WITH CHECK (user_id = public.current_user_id());

DROP POLICY IF EXISTS assessment_scores_select_own ON public.assessment_scores;
CREATE POLICY assessment_scores_select_own ON public.assessment_scores
  FOR SELECT TO authenticated
  USING (user_id = public.current_user_id());

DROP POLICY IF EXISTS assessment_scores_staff_select ON public.assessment_scores;
CREATE POLICY assessment_scores_staff_select ON public.assessment_scores
  FOR SELECT TO authenticated
  USING (public.is_staff_or_admin());

DROP POLICY IF EXISTS assessment_consents_select_own ON public.assessment_consents;
CREATE POLICY assessment_consents_select_own ON public.assessment_consents
  FOR SELECT TO authenticated
  USING (user_id = public.current_user_id());

DROP POLICY IF EXISTS assessment_consents_insert_own ON public.assessment_consents;
CREATE POLICY assessment_consents_insert_own ON public.assessment_consents
  FOR INSERT TO authenticated
  WITH CHECK (user_id = public.current_user_id());

DROP POLICY IF EXISTS reports_select_own ON public.reports;
CREATE POLICY reports_select_own ON public.reports
  FOR SELECT TO authenticated
  USING (user_id = public.current_user_id());

DROP POLICY IF EXISTS reports_staff_select ON public.reports;
CREATE POLICY reports_staff_select ON public.reports
  FOR SELECT TO authenticated
  USING (public.is_staff_or_admin());

DROP POLICY IF EXISTS assessment_events_select_own ON public.assessment_events;
CREATE POLICY assessment_events_select_own ON public.assessment_events
  FOR SELECT TO authenticated
  USING (user_id = public.current_user_id());

DROP POLICY IF EXISTS assessment_events_insert_own ON public.assessment_events;
CREATE POLICY assessment_events_insert_own ON public.assessment_events
  FOR INSERT TO authenticated
  WITH CHECK (user_id IS NULL OR user_id = public.current_user_id());

DROP POLICY IF EXISTS assessment_events_staff_select ON public.assessment_events;
CREATE POLICY assessment_events_staff_select ON public.assessment_events
  FOR SELECT TO authenticated
  USING (public.is_staff_or_admin());
