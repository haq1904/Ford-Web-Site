-- Preflight: resolve duplicate active allocations in an isolated environment
-- before applying; PostgreSQL will refuse this index if duplicates exist.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.vehicle_allocations WHERE released_at IS NULL GROUP BY order_id HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'Duplicate active allocations require reconciliation before creating the index';
  END IF;
END;
$$;
CREATE UNIQUE INDEX vehicle_allocations_one_unreleased_order
  ON public.vehicle_allocations (order_id)
  WHERE released_at IS NULL;
