-- Part 05 Step 7 / migration 5
-- RLS: new checkout tables service_role only.
-- Members may SELECT own orders_payments only (read-only). No member write.

-- ---------------------------------------------------------------------------
-- orders_payments: keep own-row SELECT; ensure no member INSERT/UPDATE/DELETE
-- ---------------------------------------------------------------------------
ALTER TABLE public.orders_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders_payments FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS orders_payments_select_own ON public.orders_payments;
CREATE POLICY orders_payments_select_own ON public.orders_payments
  FOR SELECT TO authenticated
  USING (user_id = public.current_user_id());

DROP POLICY IF EXISTS orders_payments_insert_own ON public.orders_payments;
DROP POLICY IF EXISTS orders_payments_update_own ON public.orders_payments;
DROP POLICY IF EXISTS orders_payments_delete_own ON public.orders_payments;
DROP POLICY IF EXISTS orders_payments_write_staff ON public.orders_payments;

REVOKE ALL ON TABLE public.orders_payments FROM anon;
GRANT SELECT ON TABLE public.orders_payments TO authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.orders_payments FROM authenticated;

GRANT ALL ON TABLE public.orders_payments TO service_role;

-- ---------------------------------------------------------------------------
-- payment_webhook_events: service_role only
-- ---------------------------------------------------------------------------
ALTER TABLE public.payment_webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_webhook_events FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS payment_webhook_events_select_own ON public.payment_webhook_events;
DROP POLICY IF EXISTS payment_webhook_events_write_staff ON public.payment_webhook_events;

REVOKE ALL ON TABLE public.payment_webhook_events FROM anon;
REVOKE ALL ON TABLE public.payment_webhook_events FROM authenticated;
GRANT ALL ON TABLE public.payment_webhook_events TO service_role;

-- ---------------------------------------------------------------------------
-- report_generation_jobs: service_role only
-- ---------------------------------------------------------------------------
ALTER TABLE public.report_generation_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.report_generation_jobs FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS report_generation_jobs_select_own ON public.report_generation_jobs;
DROP POLICY IF EXISTS report_generation_jobs_write_staff ON public.report_generation_jobs;

REVOKE ALL ON TABLE public.report_generation_jobs FROM anon;
REVOKE ALL ON TABLE public.report_generation_jobs FROM authenticated;
GRANT ALL ON TABLE public.report_generation_jobs TO service_role;

-- ---------------------------------------------------------------------------
-- site_copy_settings: service_role only (API may expose placeholders via /api)
-- ---------------------------------------------------------------------------
ALTER TABLE public.site_copy_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.site_copy_settings FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS site_copy_settings_select_authenticated ON public.site_copy_settings;
DROP POLICY IF EXISTS site_copy_settings_write_staff ON public.site_copy_settings;

REVOKE ALL ON TABLE public.site_copy_settings FROM anon;
REVOKE ALL ON TABLE public.site_copy_settings FROM authenticated;
GRANT ALL ON TABLE public.site_copy_settings TO service_role;
