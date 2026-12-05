-- ====================================================================
-- study.io: Per-Purchase Pro Welcome Seen Flag & Atomic Claim RPC
-- Date: 2026-12-05
-- Description:
--   1. Adds pro_welcome_seen_for text column to public.profiles so the
--      "Welcome to Pro" window displays at most once per purchase across
--      all devices and page reloads (never stored in localStorage).
--   2. Backfills existing active Pro subscribers so already-Pro users
--      never receive a retroactive welcome window.
--   3. Adds claim_pro_welcome(p_purchase_id text) SECURITY DEFINER RPC
--      using a conditional atomic UPDATE (only one concurrent device/tab
--      can claim a purchase) only when server subscription is active.
--   4. Adds mark_pro_welcome_seen(p_purchase_id text) for idempotent dismiss.
-- ====================================================================

alter table public.profiles
  add column if not exists pro_welcome_seen_for text;

comment on column public.profiles.pro_welcome_seen_for is
  'Subscription/purchase identifier for which the Welcome to Pro window has been shown or dismissed.';

-- Backfill existing active Pro users so they do not see a retroactive welcome popup
update public.profiles p
set pro_welcome_seen_for = coalesce(s.provider_subscription_id, 'legacy_' || s.user_id::text)
from public.subscriptions s
where s.user_id = p.id
  and p.pro_welcome_seen_for is null
  and (
    (s.premium_until is not null and s.premium_until > now())
    or (s.premium_until is null and lower(coalesce(s.status, 'none')) in ('active', 'trialing', 'authenticated'))
  );

-- Atomic conditional claim: returns true for at most ONE caller per purchase_id
create or replace function public.claim_pro_welcome(p_purchase_id text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_clean_id text := nullif(trim(p_purchase_id), '');
  v_claimed text;
begin
  if v_uid is null or v_clean_id is null then
    return false;
  end if;

  -- Must have a confirmed active Pro subscription with a real plan on the server
  if not exists (
    select 1
    from public.subscriptions s
    where s.user_id = v_uid
      and s.plan in ('monthly', 'yearly')
      and coalesce(s.cancel_at_cycle_end, false) = false
      and lower(coalesce(s.status, 'none')) in ('active', 'trialing', 'authenticated')
      and (s.premium_until is null or s.premium_until > now())
  ) then
    return false;
  end if;

  update public.profiles
  set pro_welcome_seen_for = v_clean_id
  where id = v_uid
    and pro_welcome_seen_for is distinct from v_clean_id
  returning pro_welcome_seen_for into v_claimed;

  return v_claimed is not null;
end;
$$;

revoke all on function public.claim_pro_welcome(text) from public;
grant execute on function public.claim_pro_welcome(text) to authenticated;

-- Idempotent mark-seen helper called on any dismissal
create or replace function public.mark_pro_welcome_seen(p_purchase_id text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_clean_id text := nullif(trim(p_purchase_id), '');
begin
  if v_uid is null or v_clean_id is null then
    return;
  end if;

  update public.profiles
  set pro_welcome_seen_for = v_clean_id
  where id = v_uid
    and pro_welcome_seen_for is distinct from v_clean_id;
end;
$$;

revoke all on function public.mark_pro_welcome_seen(text) from public;
grant execute on function public.mark_pro_welcome_seen(text) to authenticated;
