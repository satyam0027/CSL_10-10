-- Part 05 follow-up: all Part 5 check-in tables are server-only for members (idempotent).
-- Does not alter table shapes. Base migration 20261211170000 left unchanged.
--
-- Catalog / shared content: drop member SELECT policies; revoke anon + authenticated.
--   Staff *_write_staff policies remain (read/write via is_staff_or_admin).
--   service_role retains ALL (API /api/checkin/*).
-- Attempt data: RLS on + forced; no authenticated policies; service_role only.
-- Locale filtering (approved English only; no Hindi drafts) is enforced in API code,
-- not by RLS — i18n lives in jsonb on the same rows.

-- ---------------------------------------------------------------------------
-- 1. Shared Part 5 content: no member/anon PostgREST access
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
BEGIN
  FOREACH t IN ARRAY shared LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_select_authenticated', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM authenticated', t);
    -- Staff JWT needs table privileges; RLS still requires is_staff_or_admin via *_write_staff.
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO authenticated', t);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
  END LOOP;
END $$;

-- Staff read/write policies kept (idempotent recreate so the migration is self-contained).
DROP POLICY IF EXISTS questionnaire_versions_write_staff ON public.questionnaire_versions;
CREATE POLICY questionnaire_versions_write_staff ON public.questionnaire_versions
  FOR ALL TO authenticated
  USING (public.is_staff_or_admin())
  WITH CHECK (public.is_staff_or_admin());

DROP POLICY IF EXISTS questions_write_staff ON public.questions;
CREATE POLICY questions_write_staff ON public.questions
  FOR ALL TO authenticated
  USING (public.is_staff_or_admin())
  WITH CHECK (public.is_staff_or_admin());

DROP POLICY IF EXISTS answer_options_write_staff ON public.answer_options;
CREATE POLICY answer_options_write_staff ON public.answer_options
  FOR ALL TO authenticated
  USING (public.is_staff_or_admin())
  WITH CHECK (public.is_staff_or_admin());

DROP POLICY IF EXISTS scoring_versions_write_staff ON public.scoring_versions;
CREATE POLICY scoring_versions_write_staff ON public.scoring_versions
  FOR ALL TO authenticated
  USING (public.is_staff_or_admin())
  WITH CHECK (public.is_staff_or_admin());

DROP POLICY IF EXISTS interpretation_templates_write_staff ON public.interpretation_templates;
CREATE POLICY interpretation_templates_write_staff ON public.interpretation_templates
  FOR ALL TO authenticated
  USING (public.is_staff_or_admin())
  WITH CHECK (public.is_staff_or_admin());

DROP POLICY IF EXISTS observation_rules_write_staff ON public.observation_rules;
CREATE POLICY observation_rules_write_staff ON public.observation_rules
  FOR ALL TO authenticated
  USING (public.is_staff_or_admin())
  WITH CHECK (public.is_staff_or_admin());

DROP POLICY IF EXISTS reflection_exercises_write_staff ON public.reflection_exercises;
CREATE POLICY reflection_exercises_write_staff ON public.reflection_exercises
  FOR ALL TO authenticated
  USING (public.is_staff_or_admin())
  WITH CHECK (public.is_staff_or_admin());

DROP POLICY IF EXISTS plan_templates_write_staff ON public.plan_templates;
CREATE POLICY plan_templates_write_staff ON public.plan_templates
  FOR ALL TO authenticated
  USING (public.is_staff_or_admin())
  WITH CHECK (public.is_staff_or_admin());

DROP POLICY IF EXISTS report_pricing_write_staff ON public.report_pricing;
CREATE POLICY report_pricing_write_staff ON public.report_pricing
  FOR ALL TO authenticated
  USING (public.is_staff_or_admin())
  WITH CHECK (public.is_staff_or_admin());

-- ---------------------------------------------------------------------------
-- 2. Attempt-related tables: service_role only (unchanged intent)
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  t text;
  owned text[] := ARRAY[
    'assessment_attempts',
    'assessment_responses',
    'assessment_scores',
    'assessment_consents',
    'reports',
    'assessment_events'
  ];
BEGIN
  FOREACH t IN ARRAY owned LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM authenticated', t);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
  END LOOP;
END $$;

DROP POLICY IF EXISTS assessment_attempts_select_own ON public.assessment_attempts;
DROP POLICY IF EXISTS assessment_attempts_insert_own ON public.assessment_attempts;
DROP POLICY IF EXISTS assessment_attempts_update_own ON public.assessment_attempts;
DROP POLICY IF EXISTS assessment_attempts_staff_select ON public.assessment_attempts;
DROP POLICY IF EXISTS assessment_attempts_delete_own ON public.assessment_attempts;

DROP POLICY IF EXISTS assessment_responses_select_own ON public.assessment_responses;
DROP POLICY IF EXISTS assessment_responses_insert_own ON public.assessment_responses;
DROP POLICY IF EXISTS assessment_responses_update_own ON public.assessment_responses;
DROP POLICY IF EXISTS assessment_responses_staff_select ON public.assessment_responses;
DROP POLICY IF EXISTS assessment_responses_delete_own ON public.assessment_responses;

DROP POLICY IF EXISTS assessment_scores_select_own ON public.assessment_scores;
DROP POLICY IF EXISTS assessment_scores_insert_own ON public.assessment_scores;
DROP POLICY IF EXISTS assessment_scores_update_own ON public.assessment_scores;
DROP POLICY IF EXISTS assessment_scores_staff_select ON public.assessment_scores;

DROP POLICY IF EXISTS assessment_consents_select_own ON public.assessment_consents;
DROP POLICY IF EXISTS assessment_consents_insert_own ON public.assessment_consents;
DROP POLICY IF EXISTS assessment_consents_update_own ON public.assessment_consents;
DROP POLICY IF EXISTS assessment_consents_staff_select ON public.assessment_consents;

DROP POLICY IF EXISTS reports_select_own ON public.reports;
DROP POLICY IF EXISTS reports_insert_own ON public.reports;
DROP POLICY IF EXISTS reports_update_own ON public.reports;
DROP POLICY IF EXISTS reports_staff_select ON public.reports;

DROP POLICY IF EXISTS assessment_events_select_own ON public.assessment_events;
DROP POLICY IF EXISTS assessment_events_insert_own ON public.assessment_events;
DROP POLICY IF EXISTS assessment_events_update_own ON public.assessment_events;
DROP POLICY IF EXISTS assessment_events_staff_select ON public.assessment_events;

-- No CREATE POLICY for authenticated on attempt tables.
