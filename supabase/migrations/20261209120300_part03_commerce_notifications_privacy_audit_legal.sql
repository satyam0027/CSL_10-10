-- Catalogue, entitlements, enrollments, subscriptions, orders.
-- NEVER store card number, CVV, UPI PIN, or bank password (no columns for these).

CREATE TABLE public.products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sku text NOT NULL,
  title text NOT NULL,
  product_kind text NOT NULL
    CHECK (product_kind IN ('course', 'program', 'membership', 'digital', 'other')),
  is_published boolean NOT NULL DEFAULT false,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT products_sku_nonempty CHECK (length(btrim(sku)) > 0),
  CONSTRAINT products_sku_unique UNIQUE (sku)
);

COMMENT ON TABLE public.products IS 'Product catalogue. No payment instrument data.';

CREATE TABLE public.product_entitlements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES public.products (id) ON DELETE CASCADE,
  source text NOT NULL DEFAULT 'grant'
    CHECK (source IN ('grant', 'order', 'subscription', 'manual')),
  starts_at timestamptz NOT NULL DEFAULT now(),
  ends_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT product_entitlements_user_product_unique UNIQUE (user_id, product_id, source, starts_at)
);

CREATE INDEX product_entitlements_user_id_idx ON public.product_entitlements (user_id);

COMMENT ON TABLE public.product_entitlements IS 'Which members may access which products.';

CREATE TABLE public.course_enrollments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES public.products (id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'completed', 'cancelled')),
  enrolled_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  CONSTRAINT course_enrollments_user_product_unique UNIQUE (user_id, product_id)
);

CREATE INDEX course_enrollments_user_id_idx ON public.course_enrollments (user_id);

COMMENT ON TABLE public.course_enrollments IS 'Course enrollment rows. Schema only in Part 03 — no LMS logic in app code yet.';

CREATE TABLE public.program_enrollments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES public.products (id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'completed', 'cancelled')),
  enrolled_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  CONSTRAINT program_enrollments_user_product_unique UNIQUE (user_id, product_id)
);

CREATE INDEX program_enrollments_user_id_idx ON public.program_enrollments (user_id);

COMMENT ON TABLE public.program_enrollments IS 'Program enrollment rows. Schema only — no booking/LMS product logic in Part 03 app code.';

CREATE TABLE public.subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  product_id uuid REFERENCES public.products (id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'trialing'
    CHECK (status IN ('trialing', 'active', 'past_due', 'cancelled', 'expired')),
  processor text,
  processor_subscription_id text,
  processor_customer_id text,
  current_period_start timestamptz,
  current_period_end timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX subscriptions_user_id_idx ON public.subscriptions (user_id);
CREATE UNIQUE INDEX subscriptions_processor_sub_uidx
  ON public.subscriptions (processor, processor_subscription_id)
  WHERE processor_subscription_id IS NOT NULL;

COMMENT ON TABLE public.subscriptions IS 'Subscription state via processor IDs only. Never card/CVV/UPI PIN/bank password.';

-- Orders / payment records: processor references and amounts only
CREATE TABLE public.orders_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'created'
    CHECK (status IN ('created', 'pending', 'paid', 'failed', 'refunded', 'cancelled')),
  currency text NOT NULL DEFAULT 'INR',
  amount_minor integer NOT NULL CHECK (amount_minor >= 0),
  processor text,
  processor_payment_id text,
  processor_customer_id text,
  processor_order_id text,
  description text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT orders_payments_no_raw_pan CHECK (NOT (metadata ? 'card_number')),
  CONSTRAINT orders_payments_no_cvv CHECK (NOT (metadata ? 'cvv')),
  CONSTRAINT orders_payments_no_upi_pin CHECK (NOT (metadata ? 'upi_pin')),
  CONSTRAINT orders_payments_no_bank_password CHECK (NOT (metadata ? 'bank_password'))
);

CREATE INDEX orders_payments_user_id_idx ON public.orders_payments (user_id);
CREATE UNIQUE INDEX orders_payments_processor_payment_uidx
  ON public.orders_payments (processor, processor_payment_id)
  WHERE processor_payment_id IS NOT NULL;

COMMENT ON TABLE public.orders_payments IS 'Orders/payments. Store processor IDs and amounts only. Never card number, CVV, UPI PIN, or bank password.';
COMMENT ON COLUMN public.orders_payments.metadata IS 'Must not contain card_number, cvv, upi_pin, or bank_password (enforced by CHECKs).';

CREATE TABLE public.notification_preferences (
  user_id uuid PRIMARY KEY REFERENCES public.users (id) ON DELETE CASCADE,
  daily_practice boolean NOT NULL DEFAULT false,
  appointments boolean NOT NULL DEFAULT false,
  courses_programs boolean NOT NULL DEFAULT false,
  membership_payments boolean NOT NULL DEFAULT false,
  new_content boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.notification_preferences IS 'Member notification toggles. Preference flags only — not delivery secrets.';

CREATE TABLE public.privacy_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  request_kind text NOT NULL
    CHECK (request_kind IN ('export', 'erase', 'rectify', 'restrict', 'other')),
  status text NOT NULL DEFAULT 'received'
    CHECK (status IN ('received', 'in_progress', 'completed', 'rejected')),
  created_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  notes_internal text
);

CREATE INDEX privacy_requests_user_id_idx ON public.privacy_requests (user_id);

COMMENT ON TABLE public.privacy_requests IS 'DSAR-style privacy requests. No OTPs or payment instruments.';

CREATE TABLE public.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id uuid REFERENCES public.users (id) ON DELETE SET NULL,
  subject_user_id uuid REFERENCES public.users (id) ON DELETE SET NULL,
  action text NOT NULL,
  resource_type text,
  resource_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT audit_logs_action_nonempty CHECK (length(btrim(action)) > 0),
  CONSTRAINT audit_logs_no_otp CHECK (NOT (details ? 'otp')),
  CONSTRAINT audit_logs_no_token CHECK (NOT (details ? 'token')),
  CONSTRAINT audit_logs_no_card CHECK (NOT (details ? 'card_number')),
  CONSTRAINT audit_logs_no_cvv CHECK (NOT (details ? 'cvv'))
);

CREATE INDEX audit_logs_actor_idx ON public.audit_logs (actor_user_id);
CREATE INDEX audit_logs_subject_idx ON public.audit_logs (subject_user_id);
CREATE INDEX audit_logs_created_at_idx ON public.audit_logs (created_at);

COMMENT ON TABLE public.audit_logs IS 'Audit trail. Action codes only — never OTP, tokens, contacts, or health payloads in details.';

CREATE TABLE public.legal_entities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL,
  legal_name text NOT NULL,
  country_code text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT legal_entities_code_unique UNIQUE (code),
  CONSTRAINT legal_entities_code_nonempty CHECK (length(btrim(code)) > 0)
);

COMMENT ON TABLE public.legal_entities IS 'Legal entity registry for service mapping. No invented jurisdiction claims in app copy.';

CREATE TABLE public.service_entity_mapping (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_code text NOT NULL,
  legal_entity_id uuid NOT NULL REFERENCES public.legal_entities (id) ON DELETE RESTRICT,
  effective_from date NOT NULL DEFAULT CURRENT_DATE,
  effective_to date,
  CONSTRAINT service_entity_mapping_service_nonempty CHECK (length(btrim(service_code)) > 0),
  CONSTRAINT service_entity_mapping_unique UNIQUE (service_code, legal_entity_id, effective_from)
);

CREATE INDEX service_entity_mapping_entity_idx ON public.service_entity_mapping (legal_entity_id);

COMMENT ON TABLE public.service_entity_mapping IS 'Maps product/service codes to legal entities.';
