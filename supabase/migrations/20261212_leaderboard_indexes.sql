-- Optimize leaderboard sorting & session window queries
CREATE INDEX IF NOT EXISTS idx_profiles_season_rp_desc
  ON public.profiles (season_rp DESC);

CREATE INDEX IF NOT EXISTS idx_study_sessions_ended_at_desc
  ON public.study_sessions (ended_at DESC);

CREATE INDEX IF NOT EXISTS idx_study_sessions_user_ended
  ON public.study_sessions (user_id, ended_at DESC);
