-- Giá bán và giá sỉ theo từng phiên bản + màu.
CREATE UNIQUE INDEX vehicles_vin_upper_unique ON public.vehicles (upper(vin)) WHERE vin IS NOT NULL;
ALTER TABLE public.variant_colors
  ADD COLUMN ws_price numeric(18,2),
  ADD COLUMN retail_markup_percent numeric(7,4) NOT NULL DEFAULT 10,
  ADD COLUMN suggested_retail_price numeric(18,2) GENERATED ALWAYS AS (round(ws_price * (1 + retail_markup_percent / 100), 2)) STORED,
  ADD COLUMN market_reference_price numeric(18,2),
  ADD COLUMN market_reference_source text,
  ADD COLUMN market_reference_observed_on date,
  ADD COLUMN approved_retail_price numeric(18,2),
  ADD COLUMN retail_price_approved_at timestamptz,
  ADD COLUMN retail_price_approved_by uuid REFERENCES public.users(id),
  ADD CONSTRAINT variant_colors_ws_price_positive CHECK (ws_price IS NULL OR ws_price > 0),
  ADD CONSTRAINT variant_colors_markup_valid CHECK (retail_markup_percent BETWEEN 0 AND 1000),
  ADD CONSTRAINT variant_colors_suggested_positive CHECK (suggested_retail_price IS NULL OR suggested_retail_price > 0),
  ADD CONSTRAINT variant_colors_approved_positive CHECK (approved_retail_price IS NULL OR approved_retail_price > 0),
  ADD CONSTRAINT variant_colors_approval_complete CHECK ((approved_retail_price IS NULL AND retail_price_approved_at IS NULL AND retail_price_approved_by IS NULL) OR (approved_retail_price IS NOT NULL AND retail_price_approved_at IS NOT NULL AND retail_price_approved_by IS NOT NULL));

-- Giá cũ Admin duyệt theo phiên bản áp dụng cho các màu hiện có tại thời điểm chuyển đổi.
UPDATE public.variant_colors vc SET
  ws_price=vv.ws_price, retail_markup_percent=vv.retail_markup_percent,
  market_reference_price=vv.market_reference_price, market_reference_source=vv.market_reference_source,
  market_reference_observed_on=vv.market_reference_observed_on,
  approved_retail_price=vv.approved_retail_price, retail_price_approved_at=vv.retail_price_approved_at,
  retail_price_approved_by=vv.retail_price_approved_by
FROM public.vehicle_variants vv WHERE vv.id=vc.variant_id;

ALTER TABLE public.vehicle_retail_price_approvals ADD COLUMN variant_color_id uuid REFERENCES public.variant_colors(id);
CREATE INDEX vehicle_retail_price_approvals_color_idx ON public.vehicle_retail_price_approvals (variant_color_id, approved_at DESC) WHERE variant_color_id IS NOT NULL;

CREATE TABLE public.dealer_vehicle_imports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  uploaded_by uuid NOT NULL REFERENCES public.users(id),
  status text NOT NULL DEFAULT 'preview' CHECK (status IN ('preview','confirmed')),
  revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
  source_name text NOT NULL,
  sheet_name text,
  source_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  confirmed_by uuid REFERENCES public.users(id),
  confirmed_at timestamptz,
  CHECK ((status='preview' AND confirmed_by IS NULL AND confirmed_at IS NULL) OR (status='confirmed' AND confirmed_by IS NOT NULL AND confirmed_at IS NOT NULL))
);
CREATE TABLE public.dealer_vehicle_import_rows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  import_id uuid NOT NULL REFERENCES public.dealer_vehicle_imports(id),
  row_number integer NOT NULL CHECK (row_number > 0),
  parsed_data jsonb NOT NULL,
  validation_errors jsonb NOT NULL DEFAULT '[]'::jsonb,
  vehicle_id uuid REFERENCES public.vehicles(id),
  UNIQUE (import_id,row_number)
);
CREATE INDEX dealer_vehicle_import_rows_import_idx ON public.dealer_vehicle_import_rows(import_id,row_number);
ALTER TABLE public.dealer_vehicle_imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dealer_vehicle_import_rows ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.dealer_vehicle_imports, public.dealer_vehicle_import_rows FROM PUBLIC, anon, authenticated;
