-- Rollback streak_restored_dates column on profiles
ALTER TABLE public.profiles
  DROP COLUMN IF EXISTS streak_restored_dates;
