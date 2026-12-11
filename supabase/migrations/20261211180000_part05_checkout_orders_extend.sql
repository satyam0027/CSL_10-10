-- Part 05 Step 7 / migration 1
-- Additive only on orders_payments: nullable columns + indexes.
-- No drops, renames, or type changes. Existing rows stay valid (new cols NULL).

ALTER TABLE public.orders_payments
  ADD COLUMN IF NOT EXISTS product_id uuid
    REFERENCES public.products (id) ON DELETE RESTRICT;

ALTER TABLE public.orders_payments
  ADD COLUMN IF NOT EXISTS attempt_id uuid
    REFERENCES public.assessment_attempts (id) ON DELETE RESTRICT;

COMMENT ON COLUMN public.orders_payments.product_id IS
  'Catalogue product for this order (e.g. life-reset-detailed-report). Nullable for legacy rows.';

COMMENT ON COLUMN public.orders_payments.attempt_id IS
  'Life Reset attempt this purchase unlocks. Payment for one attempt must not unlock another.';

CREATE INDEX IF NOT EXISTS orders_payments_product_id_idx
  ON public.orders_payments (product_id)
  WHERE product_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS orders_payments_attempt_id_idx
  ON public.orders_payments (attempt_id)
  WHERE attempt_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS orders_payments_user_attempt_product_idx
  ON public.orders_payments (user_id, attempt_id, product_id)
  WHERE attempt_id IS NOT NULL AND product_id IS NOT NULL;

-- One paid order per attempt + product (entitlement scoped to that attempt).
CREATE UNIQUE INDEX IF NOT EXISTS orders_payments_paid_attempt_product_uidx
  ON public.orders_payments (attempt_id, product_id)
  WHERE attempt_id IS NOT NULL
    AND product_id IS NOT NULL
    AND status = 'paid';

-- At most one open (created/pending) checkout per member + attempt + product.
CREATE UNIQUE INDEX IF NOT EXISTS orders_payments_open_attempt_product_uidx
  ON public.orders_payments (user_id, attempt_id, product_id)
  WHERE attempt_id IS NOT NULL
    AND product_id IS NOT NULL
    AND status IN ('created', 'pending');
