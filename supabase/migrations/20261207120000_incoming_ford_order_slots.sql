-- Incoming vehicle slot tracking on approved Ford procurement items.
ALTER TABLE public.ford_order_request_items
  ADD COLUMN IF NOT EXISTS received_quantity integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS closed_at timestamptz,
  ADD COLUMN IF NOT EXISTS closed_by uuid REFERENCES public.users(id),
  ADD COLUMN IF NOT EXISTS close_reason text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'ford_order_request_items_received_quantity_check'
      AND conrelid = 'public.ford_order_request_items'::regclass
  ) THEN
    ALTER TABLE public.ford_order_request_items
      ADD CONSTRAINT ford_order_request_items_received_quantity_check
      CHECK (received_quantity >= 0 AND received_quantity <= quantity);
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS ford_order_request_items_incoming_idx
  ON public.ford_order_request_items (variant_id, color_id, request_id)
  WHERE closed_at IS NULL;
