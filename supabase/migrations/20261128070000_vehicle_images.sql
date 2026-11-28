alter table public.vehicle_models
  add column if not exists image_url text null,
  add column if not exists image_file_id uuid null references public.stored_files(id);

alter table public.vehicle_variants
  add column if not exists image_url text null,
  add column if not exists image_file_id uuid null references public.stored_files(id);
