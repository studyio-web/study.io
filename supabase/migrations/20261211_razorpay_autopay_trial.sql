-- ============================================================================
-- Migration: 20261211_razorpay_autopay_trial.sql
-- Description:
--   1. Creates timestamped backup snapshots of public.profiles and
--      public.subscriptions prior to schema changes.
--   2. Adds Razorpay autopay & 7-day trial tracking columns to both
--      public.profiles and public.subscriptions:
--        razorpay_subscription_id, subscription_status, trial_used,
--        trial_ends_at, current_period_end, auto_renew, cancel_at_period_end
--   3. Adds subscriptions.last_payment_id and lookup indexes.
-- ============================================================================

-- 1. Backup tables before applying schema alterations
CREATE TABLE IF NOT EXISTS public.profiles_billing_backup_20261211 AS
SELECT *, now() AS backed_up_at
FROM public.profiles;

CREATE TABLE IF NOT EXISTS public.subscriptions_billing_backup_20261211 AS
SELECT *, now() AS backed_up_at
FROM public.subscriptions;

-- Lock down backup tables so anon/authenticated API roles cannot read snapshots
ALTER TABLE public.profiles_billing_backup_20261211 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscriptions_billing_backup_20261211 ENABLE ROW LEVEL SECURITY;

-- 2. Add autopay & trial columns to public.profiles
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS razorpay_subscription_id TEXT,
  ADD COLUMN IF NOT EXISTS subscription_status TEXT,
  ADD COLUMN IF NOT EXISTS trial_used BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS trial_ends_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS current_period_end TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS auto_renew BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS cancel_at_period_end BOOLEAN NOT NULL DEFAULT false;

-- 3. Add autopay & trial columns to public.subscriptions
ALTER TABLE public.subscriptions
  ADD COLUMN IF NOT EXISTS razorpay_subscription_id TEXT,
  ADD COLUMN IF NOT EXISTS subscription_status TEXT,
  ADD COLUMN IF NOT EXISTS trial_used BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS trial_ends_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS current_period_end TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS auto_renew BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS cancel_at_period_end BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS last_payment_id TEXT;

-- 4. Backfill razorpay_subscription_id/subscription_status/current_period_end on existing sub_ rows
UPDATE public.subscriptions
SET
  razorpay_subscription_id = COALESCE(razorpay_subscription_id, provider_subscription_id),
  subscription_status = COALESCE(subscription_status, status),
  current_period_end = COALESCE(current_period_end, premium_until),
  cancel_at_period_end = COALESCE(cancel_at_period_end, cancel_at_cycle_end, false),
  auto_renew = CASE
    WHEN COALESCE(cancel_at_cycle_end, false) = false
      AND lower(coalesce(status, 'none')) IN ('active', 'trialing', 'authenticated')
      AND coalesce(provider_subscription_id, '') LIKE 'sub_%'
    THEN true
    ELSE false
  END
WHERE provider_subscription_id IS NOT NULL;

UPDATE public.profiles p
SET
  razorpay_subscription_id = COALESCE(p.razorpay_subscription_id, s.razorpay_subscription_id),
  subscription_status = COALESCE(p.subscription_status, s.subscription_status, s.status),
  current_period_end = COALESCE(p.current_period_end, s.current_period_end, s.premium_until),
  cancel_at_period_end = COALESCE(p.cancel_at_period_end, s.cancel_at_period_end, s.cancel_at_cycle_end, false),
  auto_renew = COALESCE(s.auto_renew, false)
FROM public.subscriptions s
WHERE s.user_id = p.id
  AND s.razorpay_subscription_id LIKE 'sub_%';

-- 5. Indexes for webhook / sync lookup by Razorpay subscription ID
CREATE INDEX IF NOT EXISTS idx_profiles_razorpay_subscription_id
  ON public.profiles (razorpay_subscription_id);

CREATE INDEX IF NOT EXISTS idx_subscriptions_razorpay_subscription_id
  ON public.subscriptions (razorpay_subscription_id);

CREATE INDEX IF NOT EXISTS idx_subscriptions_provider_subscription_id
  ON public.subscriptions (provider_subscription_id);
