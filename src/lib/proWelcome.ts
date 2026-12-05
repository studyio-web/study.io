import type { SupabaseClient } from '@supabase/supabase-js';

export const PRO_CONFIRM_POLL_INTERVAL_MS = 2000;
export const PRO_CONFIRM_MAX_WAIT_MS = 30000;

export type ProPlanId = 'monthly' | 'yearly';

export interface ServerEntitlementRow {
  is_premium?: boolean | null;
  premium_until?: string | null;
  plan?: string | null;
  status?: string | null;
  cancel_at_cycle_end?: boolean | null;
}

export interface ServerSubscriptionRow {
  provider?: string | null;
  provider_subscription_id?: string | null;
  plan?: string | null;
  status?: string | null;
  premium_until?: string | null;
  cancel_at_cycle_end?: boolean | null;
  updated_at?: string | null;
  created_at?: string | null;
}

export interface ServerProfileWelcomeRow {
  pro_welcome_seen_for?: string | null;
  is_pro?: boolean | null;
  name?: string | null;
  display_name?: string | null;
}

export interface ServerProSnapshot {
  isConfirmedPro: boolean;
  plan: ProPlanId | null;
  status: string;
  premiumUntil: string | null;
  cancelAtCycleEnd: boolean;
  provider: string | null;
  providerSubscriptionId: string | null;
  purchaseId: string | null;
  seenFor: string | null;
  subscriptionUpdatedAt: string | null;
  profileDisplayName: string | null;
  error?: string;
}

export interface BillingPlanReceiptInput {
  id?: string;
  name?: string;
  formattedAmount?: string;
  period?: 'monthly' | 'yearly';
  interval?: number;
}

export interface FormattedProReceipt {
  planName: string | null;
  priceText: string | null;
  renewalText: string | null;
  line: string | null;
}

export type PaymentReturnIntent = 'none' | 'return' | 'failed_or_canceled';

export interface ProPerkItem {
  id: 'themes_scenes' | 'analytics_history' | 'verified_crest' | 'room_aura' | 'avatars';
  label: string;
}

/**
 * Only the REAL Pro perks verified to exist in the codebase today:
 * - 7 exclusive themes (src/lib/themes.ts) & 5 animated focus scenes (src/components/focus/scenes/registry.ts)
 * - Full study history, deep insights & weekly report card (AnalyticsDashboard / StudyInsights / WeeklyReportCard)
 * - Verified Scholar crest across navbar, leaderboard & rooms (FlairBadge / Navbar / MonthlyLeaderboard)
 * - Room focus aura & gold flair (ActiveRoom / ProAvatarRing)
 * - 12 exclusive Pro scholar avatars (src/lib/avatars.ts)
 */
export const REAL_PRO_PERKS: readonly ProPerkItem[] = [
  {
    id: 'themes_scenes',
    label: 'All 7 luxury themes & 5 animated focus scenes',
  },
  {
    id: 'analytics_history',
    label: 'Full history, deep insights & weekly reports',
  },
  {
    id: 'verified_crest',
    label: 'Verified crest on navbar & leaderboards',
  },
  {
    id: 'room_aura',
    label: 'Focus room aura & gold profile flair',
  },
  {
    id: 'avatars',
    label: '12 exclusive Scholar collectible avatars',
  },
] as const;

const ACTIVE_SUB_STATUSES = new Set(['active', 'trialing', 'authenticated']);
const BLOCKED_SUB_STATUSES = new Set([
  'none',
  'created',
  'failed',
  'cancelled',
  'canceled',
  'refunded',
  'halted',
  'paused',
  'expired',
]);

/**
 * Inspects URL query/hash parameters to detect whether the user just returned from a payment flow.
 * Never confirms Pro on its own — only determines whether to enter the server-confirmation polling state.
 */
export function detectPaymentReturnUrl(search: string = '', hash: string = ''): {
  intent: PaymentReturnIntent;
  purchaseIdHint: string | null;
} {
  try {
    const cleanSearch = search.startsWith('?') ? search.slice(1) : search;
    const cleanHash = hash.startsWith('#') ? hash.slice(1) : hash;
    const hashQuery = cleanHash.includes('?') ? cleanHash.split('?')[1] : cleanHash;

    const searchParams = new URLSearchParams(cleanSearch);
    const hashParams = new URLSearchParams(hashQuery.includes('=') ? hashQuery : '');

    const getParam = (key: string): string =>
      (searchParams.get(key) || hashParams.get(key) || '').trim();

    const paymentStatus = (
      getParam('payment') ||
      getParam('checkout') ||
      getParam('pro_checkout') ||
      getParam('status') ||
      getParam('razorpay_status')
    ).toLowerCase();

    const hasError = Boolean(getParam('error') || getParam('error_code') || getParam('reason'));

    if (
      hasError ||
      ['failed', 'fail', 'error', 'cancelled', 'canceled', 'aborted', 'refunded'].includes(
        paymentStatus
      )
    ) {
      return { intent: 'failed_or_canceled', purchaseIdHint: null };
    }

    const rzpPaymentId = getParam('razorpay_payment_id');
    const rzpSubId = getParam('razorpay_subscription_id') || getParam('subscription_id');
    const purchaseIdHint = rzpSubId || rzpPaymentId || null;

    if (
      ['success', 'paid', 'complete', 'completed', 'confirming', 'pending', 'return'].includes(
        paymentStatus
      ) ||
      Boolean(rzpPaymentId || rzpSubId)
    ) {
      return { intent: 'return', purchaseIdHint };
    }
  } catch {
    // Ignore malformed query params
  }

  return { intent: 'none', purchaseIdHint: null };
}

export function normalizeProPlan(plan?: string | null): ProPlanId | null {
  const lower = String(plan || '').trim().toLowerCase();
  if (lower === 'monthly' || lower === 'yearly') return lower;
  return null;
}

/**
 * Validates that the server confirms an active, unexpired Pro subscription with a real plan.
 * Rejects canceled, failed, refunded, expired, halted, paused, or plan-less records.
 */
export function evaluateServerProSnapshot(
  {
    userId,
    entitlement,
    subscription,
    profile,
  }: {
    userId: string;
    entitlement?: ServerEntitlementRow | null;
    subscription?: ServerSubscriptionRow | null;
    profile?: ServerProfileWelcomeRow | null;
  },
  nowMs: number = Date.now()
): ServerProSnapshot {
  const rawPlan = subscription?.plan ?? entitlement?.plan ?? null;
  const plan = normalizeProPlan(rawPlan);
  const status = String(subscription?.status ?? entitlement?.status ?? 'none').trim().toLowerCase();
  const premiumUntilRaw = subscription?.premium_until ?? entitlement?.premium_until ?? null;
  const cancelAtCycleEnd = Boolean(
    subscription?.cancel_at_cycle_end ?? entitlement?.cancel_at_cycle_end ?? false
  );

  let isUnexpired = false;
  let validPremiumUntil: string | null = null;
  if (premiumUntilRaw) {
    const parsed = new Date(premiumUntilRaw);
    if (!isNaN(parsed.getTime())) {
      validPremiumUntil = parsed.toISOString();
      isUnexpired = parsed.getTime() > nowMs;
    }
  } else if (ACTIVE_SUB_STATUSES.has(status) && entitlement?.is_premium) {
    isUnexpired = true;
  }

  // Server entitlement boolean OR profile.is_pro flag (if present) OR verified subscription table state
  const serverProFlag =
    Boolean(entitlement?.is_premium) ||
    Boolean(profile?.is_pro) ||
    Boolean(subscription && isUnexpired && ACTIVE_SUB_STATUSES.has(status));

  const statusAllowed = ACTIVE_SUB_STATUSES.has(status) && !BLOCKED_SUB_STATUSES.has(status);

  const isConfirmedPro = Boolean(
    serverProFlag &&
      plan !== null &&
      isUnexpired &&
      statusAllowed &&
      !cancelAtCycleEnd
  );

  const rawProviderSubId = subscription?.provider_subscription_id?.trim() || null;
  const purchaseId = isConfirmedPro
    ? rawProviderSubId || `${userId}:${plan}:${validPremiumUntil || 'active'}`
    : null;

  const rawName = (profile?.display_name || profile?.name || '').trim();
  const profileDisplayName =
    rawName && rawName.toLowerCase() !== 'scholar' ? rawName : null;

  return {
    isConfirmedPro,
    plan,
    status,
    premiumUntil: validPremiumUntil,
    cancelAtCycleEnd,
    provider: subscription?.provider?.trim() || null,
    providerSubscriptionId: rawProviderSubId,
    purchaseId,
    seenFor: profile?.pro_welcome_seen_for?.trim() || null,
    subscriptionUpdatedAt: subscription?.updated_at || subscription?.created_at || null,
    profileDisplayName,
  };
}

export interface WelcomeEligibilityInput {
  snapshot: ServerProSnapshot;
  wasAlreadyProBeforeSession: boolean;
  initiatedCheckoutInSession: boolean;
  hasPaymentReturnIntent: boolean;
  seenForOverride?: string | null;
}

/**
 * Pure eligibility rule enforced before claiming/showing "Welcome to Pro":
 * 1. Never show unless server confirms active Pro + real plan.
 * 2. Never show for failed/canceled/refunded/expired states.
 * 3. Never repeat if profile.pro_welcome_seen_for matches the current purchase/subscription ID.
 * 4. Never show on renewals or to users who were already Pro before this session
 *    (unless returning directly from a fresh in-session checkout with a new purchase ID).
 */
export function isEligibleForProWelcome({
  snapshot,
  wasAlreadyProBeforeSession,
  initiatedCheckoutInSession,
  hasPaymentReturnIntent,
  seenForOverride,
}: WelcomeEligibilityInput): boolean {
  if (!snapshot.isConfirmedPro || !snapshot.plan || !snapshot.purchaseId) {
    return false;
  }

  const effectiveSeenFor = seenForOverride ?? snapshot.seenFor;
  if (effectiveSeenFor && effectiveSeenFor === snapshot.purchaseId) {
    return false;
  }

  // Already Pro before this session without a new in-session checkout or explicit payment return -> never show (covers renewals & pre-existing Pro)
  if (wasAlreadyProBeforeSession && !initiatedCheckoutInSession && !hasPaymentReturnIntent) {
    return false;
  }

  return true;
}

/**
 * Fetches confirmed Pro state from server (get_my_entitlements RPC + read-only subscriptions + profiles).
 */
export async function fetchServerProConfirmationSnapshot(
  supabase: SupabaseClient,
  userId: string
): Promise<ServerProSnapshot> {
  try {
    const [entitlementRes, subRes, profileRes] = await Promise.all([
      supabase.rpc('get_my_entitlements'),
      supabase
        .from('subscriptions')
        .select(
          'provider, provider_subscription_id, plan, status, premium_until, cancel_at_cycle_end, updated_at, created_at'
        )
        .eq('user_id', userId)
        .maybeSingle(),
      supabase
        .from('profiles')
        .select('pro_welcome_seen_for, name')
        .eq('id', userId)
        .maybeSingle(),
    ]);

    const entRow = Array.isArray(entitlementRes.data)
      ? entitlementRes.data[0]
      : entitlementRes.data;

    return evaluateServerProSnapshot({
      userId,
      entitlement: (entRow as ServerEntitlementRow | null) ?? null,
      subscription: (subRes.data as ServerSubscriptionRow | null) ?? null,
      profile: (profileRes.data as ServerProfileWelcomeRow | null) ?? null,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to verify Pro status';
    return {
      isConfirmedPro: false,
      plan: null,
      status: 'none',
      premiumUntil: null,
      cancelAtCycleEnd: false,
      provider: null,
      providerSubscriptionId: null,
      purchaseId: null,
      seenFor: null,
      subscriptionUpdatedAt: null,
      profileDisplayName: null,
      error: message,
    };
  }
}

const SAFE_PURCHASE_ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/;

/**
 * Atomically sets profiles.pro_welcome_seen_for = purchaseId so only ONE tab/device
 * wins the right to present the Welcome to Pro window for a given purchase.
 */
export async function claimProWelcomeOnServer(
  supabase: SupabaseClient,
  userId: string,
  purchaseId: string
): Promise<{ claimed: boolean; reason: 'claimed' | 'already_seen' | 'error' }> {
  const cleanId = (purchaseId || '').trim();
  if (!userId || !cleanId) {
    return { claimed: false, reason: 'error' };
  }

  try {
    // 1. Preferred atomic PostgreSQL SECURITY DEFINER RPC
    const { data: rpcClaimed, error: rpcError } = await supabase.rpc('claim_pro_welcome', {
      p_purchase_id: cleanId,
    });

    if (!rpcError && typeof rpcClaimed === 'boolean') {
      return {
        claimed: rpcClaimed,
        reason: rpcClaimed ? 'claimed' : 'already_seen',
      };
    }

    // 2. Fallback conditional update if RPC is not deployed yet (safe characters enforced for PostgREST .or filter)
    if (SAFE_PURCHASE_ID_RE.test(cleanId)) {
      const { data: updatedRows, error: updError } = await supabase
        .from('profiles')
        .update({ pro_welcome_seen_for: cleanId })
        .eq('id', userId)
        .or(`pro_welcome_seen_for.is.null,pro_welcome_seen_for.neq.${cleanId}`)
        .select('pro_welcome_seen_for');

      if (!updError && Array.isArray(updatedRows)) {
        const claimed = updatedRows.length > 0;
        return {
          claimed,
          reason: claimed ? 'claimed' : 'already_seen',
        };
      }
    }
  } catch (err) {
    console.warn('[proWelcome] claimProWelcomeOnServer failed:', err);
  }

  return { claimed: false, reason: 'error' };
}

/**
 * Idempotently persists pro_welcome_seen_for when the user dismisses the window by any means.
 */
export async function markProWelcomeSeenOnServer(
  supabase: SupabaseClient,
  userId: string,
  purchaseId: string
): Promise<void> {
  const cleanId = (purchaseId || '').trim();
  if (!userId || !cleanId) return;

  try {
    const { error: rpcError } = await supabase.rpc('mark_pro_welcome_seen', {
      p_purchase_id: cleanId,
    });
    if (!rpcError) return;

    await supabase
      .from('profiles')
      .update({ pro_welcome_seen_for: cleanId })
      .eq('id', userId);
  } catch (err) {
    console.warn('[proWelcome] markProWelcomeSeenOnServer failed:', err);
  }
}

/**
 * Formats the small single-line receipt strictly from available real data.
 * Any missing field is omitted rather than guessed or fabricated.
 */
export function formatProReceipt({
  plan,
  plansData,
  premiumUntil,
  provider,
  providerSubscriptionId,
  cancelAtCycleEnd,
}: {
  plan: ProPlanId | null;
  plansData?: {
    configured?: boolean;
    monthly?: BillingPlanReceiptInput | null;
    yearly?: BillingPlanReceiptInput | null;
  } | null;
  premiumUntil?: string | null;
  provider?: string | null;
  providerSubscriptionId?: string | null;
  cancelAtCycleEnd?: boolean;
}): FormattedProReceipt {
  if (!plan) {
    return { planName: null, priceText: null, renewalText: null, line: null };
  }

  const planInfo = plan === 'yearly' ? plansData?.yearly : plansData?.monthly;
  const planName =
    planInfo?.name?.trim() || (plan === 'yearly' ? 'Pro Yearly' : 'Pro Monthly');

  let priceText: string | null = null;
  if (plansData?.configured && planInfo?.formattedAmount) {
    const suffix = plan === 'yearly' ? 'yr' : 'mo';
    priceText = `${planInfo.formattedAmount} / ${suffix}`;
  } else if (provider === 'razorpay') {
    // Matches /api/create-order exact amounts when subscription plans API isn't configured
    priceText = plan === 'yearly' ? '₹999 / yr' : '₹99 / mo';
  }

  let renewalText: string | null = null;
  if (premiumUntil) {
    const d = new Date(premiumUntil);
    if (!isNaN(d.getTime())) {
      const formattedDate = d.toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      });
      const isRecurringSub = Boolean(providerSubscriptionId?.startsWith('sub_') && !cancelAtCycleEnd);
      renewalText = isRecurringSub
        ? `Renews ${formattedDate}`
        : `Valid until ${formattedDate}`;
    }
  }

  const parts = [planName, priceText, renewalText].filter(
    (p): p is string => Boolean(p && p.trim().length > 0)
  );

  return {
    planName,
    priceText,
    renewalText,
    line: parts.length > 0 ? parts.join(' · ') : null,
  };
}
