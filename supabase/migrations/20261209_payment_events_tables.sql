-- Idempotency table for processed Razorpay webhook events
CREATE TABLE IF NOT EXISTS public.processed_payment_events (
  event_id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Audit log table for every received payment/subscription webhook
CREATE TABLE IF NOT EXISTS public.payment_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  user_id UUID NULL,
  payment_id TEXT NULL,
  subscription_id TEXT NULL,
  result TEXT NOT NULL,
  error TEXT NULL,
  payload JSONB NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_payment_events_event_id ON public.payment_events (event_id);
CREATE INDEX IF NOT EXISTS idx_payment_events_user_id ON public.payment_events (user_id);

-- Lock down direct client access; service role bypasses RLS
ALTER TABLE public.processed_payment_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_events ENABLE ROW LEVEL SECURITY;
