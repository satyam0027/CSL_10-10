-- Part 08 migration — NOT APPLIED YET. Apply to csl-test only after review.
--
-- Part 08 Step 1d: paid appointments on the shared checkout tables.
--   orders_payments.appointment_id   one open or paid order per appointment (unique rule)
--   orders_payments.legal_entity_id  copy of the service's legal entity at order time
--   products.product_kind 'service'  appointment products
--   appointment_refunds              refund records. Refunds are made by hand in the
--                                    Razorpay dashboard and recorded here. No refund API.

ALTER TABLE public.orders_payments
  ADD COLUMN IF NOT EXISTS appointment_id uuid REFERENCES public.expert_appointments (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS legal_entity_id uuid REFERENCES public.legal_entities (id) ON DELETE RESTRICT;

-- Repeated clicks or payment retries never give one appointment two live orders.
CREATE UNIQUE INDEX IF NOT EXISTS orders_payments_open_or_paid_appointment_uidx
  ON public.orders_payments (appointment_id)
  WHERE appointment_id IS NOT NULL AND status IN ('created', 'pending', 'paid');

COMMENT ON COLUMN public.orders_payments.appointment_id IS
  'Part 8: the appointment this order pays for. At most one created/pending/paid order per appointment.';
COMMENT ON COLUMN public.orders_payments.legal_entity_id IS
  'Part 8: copy of the legal entity of the service at the time of the order.';

ALTER TABLE public.products DROP CONSTRAINT IF EXISTS products_product_kind_check;
ALTER TABLE public.products
  ADD CONSTRAINT products_product_kind_check
  CHECK (product_kind IN ('course', 'program', 'membership', 'digital', 'service', 'other'));

-- ---------------------------------------------------------------------------
-- appointment_refunds
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.appointment_refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  appointment_id uuid REFERENCES public.expert_appointments (id) ON DELETE SET NULL,
  order_id uuid REFERENCES public.orders_payments (id) ON DELETE SET NULL,
  member_user_id uuid REFERENCES public.users (id) ON DELETE SET NULL,
  amount_minor integer NOT NULL CHECK (amount_minor > 0),
  currency text NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  reason_code text NOT NULL CHECK (reason_code IN (
    'late_payment_slot_taken',
    'payment_after_cancel',
    'duplicate_payment',
    'expert_cancelled',
    'member_cancelled',
    'technical_failure',
    'account_closed',
    'other'
  )),
  status text NOT NULL DEFAULT 'needs_action'
    CHECK (status IN ('needs_action', 'approved', 'processed', 'rejected')),
  processor_refund_id text,
  recorded_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  processed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT appointment_refunds_processor_id_format CHECK (
    processor_refund_id IS NULL OR processor_refund_id ~ '^rfnd_[A-Za-z0-9]{6,40}$'
  ),
  CONSTRAINT appointment_refunds_processed_fields CHECK (
    status <> 'processed'
    OR (processor_refund_id IS NOT NULL AND processed_at IS NOT NULL AND recorded_by IS NOT NULL)
  ),
  CONSTRAINT appointment_refunds_decision_by CHECK (
    status NOT IN ('approved', 'rejected') OR recorded_by IS NOT NULL
  )
);

-- One live refund record per order, so a repeated payment message never opens two.
CREATE UNIQUE INDEX IF NOT EXISTS appointment_refunds_one_per_order_uidx
  ON public.appointment_refunds (order_id)
  WHERE order_id IS NOT NULL AND status <> 'rejected';

CREATE INDEX IF NOT EXISTS appointment_refunds_status_idx ON public.appointment_refunds (status, created_at);
CREATE INDEX IF NOT EXISTS appointment_refunds_member_idx ON public.appointment_refunds (member_user_id);

COMMENT ON TABLE public.appointment_refunds IS
  'Refund records. Finance processes the refund by hand in the Razorpay dashboard, then records rfnd_ id here. Member sees status only.';

DROP TRIGGER IF EXISTS appointment_refunds_touch ON public.appointment_refunds;
CREATE TRIGGER appointment_refunds_touch
  BEFORE UPDATE ON public.appointment_refunds
  FOR EACH ROW EXECUTE FUNCTION public.part08_touch_updated_at();

ALTER TABLE public.appointment_refunds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.appointment_refunds FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.appointment_refunds FROM PUBLIC;
REVOKE ALL ON TABLE public.appointment_refunds FROM anon;
REVOKE ALL ON TABLE public.appointment_refunds FROM authenticated;
REVOKE ALL ON TABLE public.appointment_refunds FROM service_role;
-- Refund records are corrected by status, never deleted.
GRANT SELECT, INSERT, UPDATE ON TABLE public.appointment_refunds TO service_role;
GRANT SELECT ON TABLE public.appointment_refunds TO authenticated;

DROP POLICY IF EXISTS appointment_refunds_select_own ON public.appointment_refunds;
CREATE POLICY appointment_refunds_select_own ON public.appointment_refunds
  FOR SELECT TO authenticated
  USING (member_user_id = public.current_user_id());
