CREATE TABLE public.file_upload_intents (
  actor_id uuid NOT NULL REFERENCES public.users(id),
  idempotency_key uuid NOT NULL,
  request_hash text NOT NULL CHECK (length(request_hash) = 64),
  status text NOT NULL CHECK (status IN ('pending', 'completed')),
  file_id uuid REFERENCES public.stored_files(id),
  access_scope text NOT NULL,
  target_ref text,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  PRIMARY KEY (actor_id, idempotency_key),
  CHECK ((status = 'pending' AND file_id IS NULL AND completed_at IS NULL)
      OR (status = 'completed' AND file_id IS NOT NULL AND completed_at IS NOT NULL))
);

CREATE INDEX idx_file_upload_intents_created_at
  ON public.file_upload_intents(created_at);

ALTER TABLE public.file_upload_intents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.file_upload_intents FROM public, anon, authenticated;
