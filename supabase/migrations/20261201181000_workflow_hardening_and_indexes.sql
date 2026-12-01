-- Additive hardening for main sales workflow:
-- 1. Ensure 5th role (dangky) exists in public.roles
-- 2. Enforce one confirmed deposit per order at the database level
-- 3. Add indexes for workflow inbox/queue queries
INSERT INTO public.roles (code, name)
VALUES ('dangky', 'Đăng ký')
ON CONFLICT (code) DO NOTHING;

CREATE UNIQUE INDEX IF NOT EXISTS payment_requests_one_confirmed_deposit_per_order
  ON public.payment_requests (order_id)
  WHERE payment_type = 'deposit' AND status = 'confirmed';

CREATE INDEX IF NOT EXISTS order_approval_steps_queue_idx
  ON public.order_approval_steps (step_no, status, created_at);

CREATE INDEX IF NOT EXISTS refund_requests_status_created_idx
  ON public.refund_requests (status, created_at DESC);

CREATE INDEX IF NOT EXISTS vehicle_proposals_status_proposed_idx
  ON public.vehicle_proposals (status, proposed_at);

CREATE INDEX IF NOT EXISTS approval_requests_type_status_created_idx
  ON public.approval_requests (request_type, status, created_at DESC);

CREATE INDEX IF NOT EXISTS vehicle_holds_sale_open_idx
  ON public.vehicle_holds (sale_id, expires_at)
  WHERE ended_at IS NULL;
