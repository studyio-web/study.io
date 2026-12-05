-- Rollback for 20261205_pro_welcome_seen_for.sql
drop function if exists public.mark_pro_welcome_seen(text);
drop function if exists public.claim_pro_welcome(text);

alter table public.profiles
  drop column if exists pro_welcome_seen_for;
