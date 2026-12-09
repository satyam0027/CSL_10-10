-- Roles/permissions remain in roles_permissions (architecture guide).
-- Entitlements are per product (never a bare free/premium flag).
-- Products/services inactive until a legal entity is configured.
-- TOTP MFA secrets for staff and experts (server-side only).

-- ---- Products: legal entity required before active publish ----
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS legal_entity_id uuid REFERENCES public.legal_entities (id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS service_code text;

COMMENT ON COLUMN public.products.legal_entity_id IS
  'Configurable legal entity for this product. Product is not active until set.';
COMMENT ON COLUMN public.products.service_code IS
  'Optional service code mapped via service_entity_mapping.';

CREATE OR REPLACE FUNCTION public.products_require_entity_when_published()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.is_published IS TRUE AND NEW.legal_entity_id IS NULL THEN
    RAISE EXCEPTION 'product_inactive_until_legal_entity: Product cannot be published until legal_entity_id is set'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS products_require_entity_when_published_trg ON public.products;
CREATE TRIGGER products_require_entity_when_published_trg
  BEFORE INSERT OR UPDATE OF is_published, legal_entity_id ON public.products
  FOR EACH ROW
  EXECUTE FUNCTION public.products_require_entity_when_published();

-- ---- Entitlements: status, purchase reference, usage limit ----
ALTER TABLE public.product_entitlements
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS purchase_reference text,
  ADD COLUMN IF NOT EXISTS usage_limit integer,
  ADD COLUMN IF NOT EXISTS usage_count integer NOT NULL DEFAULT 0;

ALTER TABLE public.product_entitlements
  DROP CONSTRAINT IF EXISTS product_entitlements_status_check;

ALTER TABLE public.product_entitlements
  ADD CONSTRAINT product_entitlements_status_check
  CHECK (status IN ('active', 'expired', 'revoked'));

ALTER TABLE public.product_entitlements
  DROP CONSTRAINT IF EXISTS product_entitlements_usage_limit_check;

ALTER TABLE public.product_entitlements
  ADD CONSTRAINT product_entitlements_usage_limit_check
  CHECK (usage_limit IS NULL OR usage_limit >= 0);

ALTER TABLE public.product_entitlements
  DROP CONSTRAINT IF EXISTS product_entitlements_usage_count_check;

ALTER TABLE public.product_entitlements
  ADD CONSTRAINT product_entitlements_usage_count_check
  CHECK (usage_count >= 0);

COMMENT ON COLUMN public.product_entitlements.status IS
  'active | expired | revoked. Expiry/revoke removes only this benefit.';
COMMENT ON COLUMN public.product_entitlements.purchase_reference IS
  'Server-verified payment/order/subscription reference. Never grant from a client success page.';
COMMENT ON COLUMN public.product_entitlements.usage_limit IS
  'Optional usage cap. NULL means no limit.';
COMMENT ON COLUMN public.product_entitlements.starts_at IS
  'Entitlement start (member + product).';
COMMENT ON COLUMN public.product_entitlements.ends_at IS
  'Entitlement expiry. When past, treat as expired; free library and other purchases stay.';

CREATE INDEX IF NOT EXISTS product_entitlements_status_idx
  ON public.product_entitlements (user_id, status);

CREATE INDEX IF NOT EXISTS product_entitlements_product_id_idx
  ON public.product_entitlements (product_id);

-- ---- MFA TOTP for staff + experts (mandatory in app code) ----
CREATE TABLE IF NOT EXISTS public.mfa_totp_secrets (
  user_id uuid PRIMARY KEY REFERENCES public.users (id) ON DELETE CASCADE,
  secret_encrypted text NOT NULL,
  enrolled_at timestamptz NOT NULL DEFAULT now(),
  last_verified_at timestamptz,
  disabled_at timestamptz,
  CONSTRAINT mfa_totp_secrets_secret_nonempty CHECK (length(btrim(secret_encrypted)) > 0)
);

COMMENT ON TABLE public.mfa_totp_secrets IS
  'TOTP MFA secrets for staff and experts. Server-only; never expose to browsers or logs.';

ALTER TABLE public.mfa_totp_secrets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mfa_totp_secrets FORCE ROW LEVEL SECURITY;
-- No authenticated policies: members cannot read MFA secrets via RLS. Service role only.

-- ---- Session MFA flag ----
ALTER TABLE public.sessions
  ADD COLUMN IF NOT EXISTS mfa_verified_at timestamptz;

COMMENT ON COLUMN public.sessions.mfa_verified_at IS
  'Set when staff/expert completes TOTP for this session. Required for elevated APIs.';

-- ---- Permission catalogue reference (documentation in SQL comments) ----
COMMENT ON TABLE public.roles_permissions IS
  'Elevated role grants per architecture guide: member (base), expert, instructor, admin + admin_sub_role (owner, content, support, scheduling, finance, privacy, expert_ops). Enforced in API authorize() and RLS.';
