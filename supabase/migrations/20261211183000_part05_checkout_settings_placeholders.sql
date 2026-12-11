-- Part 05 Step 7 / migration 4
-- GST and refund policy are not decided. Placeholder copy only — no invented legal text.

CREATE TABLE IF NOT EXISTS public.site_copy_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  setting_key text NOT NULL,
  body_text text NOT NULL DEFAULT '',
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT site_copy_settings_key_nonempty CHECK (length(btrim(setting_key)) > 0),
  CONSTRAINT site_copy_settings_key_unique UNIQUE (setting_key)
);

COMMENT ON TABLE public.site_copy_settings IS
  'Admin-editable site copy. GST and refund placeholders until legal text is decided. No medical or payment-instrument data.';

INSERT INTO public.site_copy_settings (setting_key, body_text, metadata, updated_at)
VALUES
  (
    'checkout.gst_note_placeholder',
    'GST treatment for this purchase is not decided yet. This is a placeholder until tax wording is confirmed.',
    jsonb_build_object(
      'placeholder', true,
      'topic', 'gst',
      'decided', false,
      'note', 'Do not invent GST rates or legal claims in the app.'
    ),
    now()
  ),
  (
    'checkout.refund_policy_placeholder',
    'Refund policy for this purchase is not decided yet. This is a placeholder until refund wording is confirmed.',
    jsonb_build_object(
      'placeholder', true,
      'topic', 'refund',
      'decided', false,
      'note', 'Do not invent refund terms in the app.'
    ),
    now()
  )
ON CONFLICT (setting_key) DO UPDATE
SET
  metadata = COALESCE(public.site_copy_settings.metadata, '{}'::jsonb)
    || EXCLUDED.metadata
    || jsonb_build_object('placeholder', true, 'decided', false),
  updated_at = now();

-- Buy button gate stays on report_pricing.is_active (false in production until checkout opens).
-- Do not publish the product catalogue row here.
COMMENT ON COLUMN public.report_pricing.is_active IS
  'When true, detailed-report Buy may show (test/purchasable). Keep false in Production until checkout is approved. Amount always from amount_paise.';
