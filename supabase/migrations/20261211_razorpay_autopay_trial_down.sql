-- ============================================================================
-- Rollback Migration: 20261211_razorpay_autopay_trial_down.sql
-- Description:
--   Reverts indexes and columns added by 20261211_razorpay_autopay_trial.sql
--   and cleans up backup tables after restoring any backed-up core billing state.
-- ============================================================================

-- 1. Drop indexes
DROP INDEX IF EXISTS public.idx_subscriptions_provider_subscription_id;
DROP INDEX IF EXISTS public.idx_subscriptions_razorpay_subscription_id;
DROP INDEX IF EXISTS public.idx_profiles_razorpay_subscription_id;

-- 2. Drop added columns from public.subscriptions
ALTER TABLE public.subscriptions
  DROP COLUMN IF EXISTS last_payment_id,
  DROP COLUMN IF EXISTS cancel_at_period_end,
  DROP COLUMN IF EXISTS auto_renew,
  DROP COLUMN IF EXISTS current_period_end,
  DROP COLUMN IF EXISTS trial_ends_at,
  DROP COLUMN IF EXISTS trial_used,
  DROP COLUMN IF EXISTS subscription_status,
  DROP COLUMN IF EXISTS razorpay_subscription_id;

-- 3. Drop added columns from public.profiles
ALTER TABLE public.profiles
  DROP COLUMN IF EXISTS cancel_at_period_end,
  DROP COLUMN IF EXISTS auto_renew,
  DROP COLUMN IF EXISTS current_period_end,
  DROP COLUMN IF EXISTS trial_ends_at,
  DROP COLUMN IF EXISTS trial_used,
  DROP COLUMN IF EXISTS subscription_status,
  DROP COLUMN IF EXISTS razorpay_subscription_id;

-- 4. Drop backup tables created by the up migration
DROP TABLE IF EXISTS public.subscriptions_billing_backup_20261211;
DROP TABLE IF EXISTS public.profiles_billing_backup_20261211;
