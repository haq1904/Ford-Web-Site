-- Phân biệt trạng thái danh mục xe: active (đang bán/nhập), procurement_only (chỉ dùng đặt nhà máy), discontinued (ngừng nhập mới, vẫn bán xe tồn).
ALTER TABLE public.vehicle_models
  ADD COLUMN IF NOT EXISTS catalog_status varchar(30) NOT NULL DEFAULT 'active';

ALTER TABLE public.vehicle_variants
  ADD COLUMN IF NOT EXISTS catalog_status varchar(30) NOT NULL DEFAULT 'active';

ALTER TABLE public.variant_colors
  ADD COLUMN IF NOT EXISTS catalog_status varchar(30) NOT NULL DEFAULT 'active';

UPDATE public.vehicle_models
   SET catalog_status = 'discontinued'
 WHERE is_active = false
   AND catalog_status = 'active';

UPDATE public.vehicle_variants
   SET catalog_status = 'discontinued'
 WHERE is_active = false
   AND catalog_status = 'active';

UPDATE public.variant_colors
   SET catalog_status = 'discontinued'
 WHERE is_active = false
   AND catalog_status = 'active';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'vehicle_models_catalog_status_check' AND conrelid = 'public.vehicle_models'::regclass
  ) THEN
    ALTER TABLE public.vehicle_models
      ADD CONSTRAINT vehicle_models_catalog_status_check
      CHECK (catalog_status IN ('active', 'procurement_only', 'discontinued'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'vehicle_variants_catalog_status_check' AND conrelid = 'public.vehicle_variants'::regclass
  ) THEN
    ALTER TABLE public.vehicle_variants
      ADD CONSTRAINT vehicle_variants_catalog_status_check
      CHECK (catalog_status IN ('active', 'procurement_only', 'discontinued'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'variant_colors_catalog_status_check' AND conrelid = 'public.variant_colors'::regclass
  ) THEN
    ALTER TABLE public.variant_colors
      ADD CONSTRAINT variant_colors_catalog_status_check
      CHECK (catalog_status IN ('active', 'procurement_only', 'discontinued'));
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS vehicle_models_catalog_status_idx ON public.vehicle_models (catalog_status);
CREATE INDEX IF NOT EXISTS vehicle_variants_catalog_status_idx ON public.vehicle_variants (catalog_status);
CREATE INDEX IF NOT EXISTS variant_colors_catalog_status_idx ON public.variant_colors (catalog_status);
