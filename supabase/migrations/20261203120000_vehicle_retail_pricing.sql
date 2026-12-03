-- Giá niêm yết tham khảo, giá đã duyệt, và dấu vết điều chỉnh giá theo đơn.
-- Không thay đổi hay sao chép giá bán sỉ hiện có.
ALTER TABLE public.vehicle_variants
  ADD COLUMN retail_markup_percent numeric(7,4) NOT NULL DEFAULT 10,
  ADD COLUMN suggested_retail_price numeric(18,2) GENERATED ALWAYS AS (round(ws_price * (1 + retail_markup_percent / 100), 2)) STORED,
  ADD COLUMN market_reference_price numeric(18,2),
  ADD COLUMN market_reference_source text,
  ADD COLUMN market_reference_observed_on date,
  ADD COLUMN approved_retail_price numeric(18,2),
  ADD COLUMN retail_price_approved_at timestamptz,
  ADD COLUMN retail_price_approved_by uuid REFERENCES public.users(id),
  ADD CONSTRAINT vehicle_variants_markup_valid CHECK (retail_markup_percent IS NULL OR (retail_markup_percent >= 0 AND retail_markup_percent <= 1000)),
  ADD CONSTRAINT vehicle_variants_market_reference_positive CHECK (market_reference_price IS NULL OR market_reference_price > 0),
  ADD CONSTRAINT vehicle_variants_suggested_retail_positive CHECK (suggested_retail_price IS NULL OR suggested_retail_price > 0),
  ADD CONSTRAINT vehicle_variants_approved_retail_positive CHECK (approved_retail_price IS NULL OR approved_retail_price > 0),
  ADD CONSTRAINT vehicle_variants_approval_complete CHECK ((approved_retail_price IS NULL AND retail_price_approved_at IS NULL AND retail_price_approved_by IS NULL) OR (approved_retail_price IS NOT NULL AND retail_price_approved_at IS NOT NULL AND retail_price_approved_by IS NOT NULL));

ALTER TABLE public.sales_orders
  ADD COLUMN approved_retail_price_snapshot numeric(18,2),
  ADD COLUMN retail_price_approved_by_snapshot uuid REFERENCES public.users(id),
  ADD COLUMN retail_price_approved_at_snapshot timestamptz,
  ADD COLUMN sale_price_adjusted_at timestamptz,
  ADD COLUMN sale_price_adjusted_by uuid REFERENCES public.users(id),
  ADD CONSTRAINT sales_orders_retail_snapshot_positive CHECK (approved_retail_price_snapshot IS NULL OR approved_retail_price_snapshot > 0),
  ADD CONSTRAINT sales_orders_sale_adjustment_pair CHECK ((sale_price_adjusted_at IS NULL) = (sale_price_adjusted_by IS NULL));

CREATE TABLE public.vehicle_retail_price_approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  variant_id uuid NOT NULL REFERENCES public.vehicle_variants(id),
  suggested_price numeric(18,2) NOT NULL CHECK (suggested_price > 0),
  approved_price numeric(18,2) NOT NULL CHECK (approved_price > 0),
  wholesale_price numeric(18,2) NOT NULL CHECK (wholesale_price > 0),
  markup_percent numeric(7,4) NOT NULL CHECK (markup_percent >= 0 AND markup_percent <= 1000),
  approved_by uuid NOT NULL REFERENCES public.users(id),
  approved_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX vehicle_retail_price_approvals_variant_idx ON public.vehicle_retail_price_approvals (variant_id, approved_at DESC);
ALTER TABLE public.vehicle_retail_price_approvals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.vehicle_retail_price_approvals FROM PUBLIC, anon, authenticated;
