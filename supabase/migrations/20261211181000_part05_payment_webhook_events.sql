-- Part 05 Step 7 / migration 2
-- Idempotent Razorpay webhook ledger. Minimal columns only — no full payload, no contacts.

CREATE TABLE IF NOT EXISTS public.payment_webhook_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id text NOT NULL,
  payment_id text,
  order_id text,
  amount_minor integer
    CHECK (amount_minor IS NULL OR amount_minor >= 0),
  currency text,
  status text NOT NULL,
  signature_ok boolean NOT NULL DEFAULT false,
  received_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT payment_webhook_events_event_id_nonempty CHECK (length(btrim(event_id)) > 0),
  CONSTRAINT payment_webhook_events_status_nonempty CHECK (length(btrim(status)) > 0)
);

COMMENT ON TABLE public.payment_webhook_events IS
  'Razorpay webhook idempotency log. Stores event/payment/order ids, amount, currency, status, signature result, timestamp only. No full payload, no customer contact data.';

COMMENT ON COLUMN public.payment_webhook_events.event_id IS
  'Razorpay event id (or deterministic stand-in). Unique so the same delivery grants once.';

COMMENT ON COLUMN public.payment_webhook_events.signature_ok IS
  'True only after HMAC verification of the RAW request body with RAZORPAY_WEBHOOK_SECRET.';

CREATE UNIQUE INDEX IF NOT EXISTS payment_webhook_events_event_id_uidx
  ON public.payment_webhook_events (event_id);

CREATE INDEX IF NOT EXISTS payment_webhook_events_payment_id_idx
  ON public.payment_webhook_events (payment_id)
  WHERE payment_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS payment_webhook_events_order_id_idx
  ON public.payment_webhook_events (order_id)
  WHERE order_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS payment_webhook_events_received_at_idx
  ON public.payment_webhook_events (received_at DESC);
