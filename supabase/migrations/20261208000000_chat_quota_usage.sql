-- Metadata-only quota & usage tracking for the role-based AI chatbot.
-- Never stores prompts, answers, credentials, or customer records.

CREATE TABLE IF NOT EXISTS public.chat_quota_daily (
  day_key date NOT NULL,
  scope_type text NOT NULL CHECK (scope_type IN ('system', 'user')),
  scope_id text NOT NULL,
  turns_used integer NOT NULL DEFAULT 0 CHECK (turns_used >= 0),
  provider_calls integer NOT NULL DEFAULT 0 CHECK (provider_calls >= 0),
  total_tokens bigint NOT NULL DEFAULT 0 CHECK (total_tokens >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (day_key, scope_type, scope_id)
);

CREATE TABLE IF NOT EXISTS public.chat_quota_minute (
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  minute_bucket timestamptz NOT NULL,
  turns_used integer NOT NULL DEFAULT 0 CHECK (turns_used >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, minute_bucket)
);

CREATE INDEX IF NOT EXISTS chat_quota_minute_bucket_idx
  ON public.chat_quota_minute (minute_bucket);
