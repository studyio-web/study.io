-- Add streak_restored_dates column to profiles for Pro 2-free streak restores
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS streak_restored_dates jsonb DEFAULT '[]'::jsonb;
