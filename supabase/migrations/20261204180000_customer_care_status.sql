-- Trạng thái chăm sóc khách hàng riêng cho Sale (giữ nguyên dữ liệu cũ).
ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS care_status varchar(32),
  ADD COLUMN IF NOT EXISTS care_status_note varchar(300);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'customers_care_status_check' AND conrelid = 'public.customers'::regclass
  ) THEN
    ALTER TABLE public.customers
      ADD CONSTRAINT customers_care_status_check
      CHECK (care_status IS NULL OR care_status IN ('following', 'quoting', 'interested', 'insufficient_finance', 'other'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'customers_care_status_note_check' AND conrelid = 'public.customers'::regclass
  ) THEN
    ALTER TABLE public.customers
      ADD CONSTRAINT customers_care_status_note_check
      CHECK (
        (care_status = 'other' AND care_status_note IS NOT NULL AND btrim(care_status_note) <> '')
        OR (care_status IS DISTINCT FROM 'other' AND care_status_note IS NULL)
      );
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS customers_care_status_idx
  ON public.customers (care_status)
  WHERE care_status IS NOT NULL;
