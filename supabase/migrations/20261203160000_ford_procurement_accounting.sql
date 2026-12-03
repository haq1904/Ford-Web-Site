-- Do not infer accounting approval for requests decided before the new workflow.
UPDATE public.ford_order_requests SET status='legacy_review' WHERE status='approved';

CREATE TABLE public.ford_procurement_approval_steps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES public.ford_order_requests(id),
  approval_id uuid NOT NULL UNIQUE REFERENCES public.approval_requests(id),
  stage text NOT NULL CHECK (stage IN ('manager','accountant')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ford_procurement_approval_steps_request_idx ON public.ford_procurement_approval_steps(request_id,created_at);
INSERT INTO public.ford_procurement_approval_steps(request_id,approval_id,stage)
SELECT id,approval_request_id,'manager' FROM public.ford_order_requests
WHERE status='submitted' AND approval_request_id IS NOT NULL;
ALTER TABLE public.ford_procurement_approval_steps ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ford_procurement_approval_steps FROM PUBLIC, anon, authenticated;
