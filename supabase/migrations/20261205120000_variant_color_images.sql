ALTER TABLE public.variant_colors
  ADD COLUMN IF NOT EXISTS image_url text NULL,
  ADD COLUMN IF NOT EXISTS image_file_id uuid NULL REFERENCES public.stored_files(id);

CREATE INDEX IF NOT EXISTS variant_colors_image_file_id_idx
  ON public.variant_colors (image_file_id)
  WHERE image_file_id IS NOT NULL;
