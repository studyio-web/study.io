import 'server-only';
import crypto from 'crypto';
import type { NextRequest } from 'next/server';
import { TRIAL_DAYS } from '@/config/billing';
import {
  getRazorpayClient,
  getPlanIds,
  getSubscriptionTotalCount,
} from './razorpay';
import { withSupabaseAdminFallback } from './supabaseAdmin';
import { createClient } from '@/lib/supabaseServer';

export const ONE_DAY_MS = 24 * 60 * 60 * 1000;
export { TRIAL_DAYS };

/**
 * Timing-safe HMAC SHA256 signature verification for Razorpay subscription payment checkout.
 * Expected signature payload: `${payment_id}|${subscription_id}`
 */
export function verifySubscriptionPaymentSignature({
  paymentId,
  subscriptionId,
  signature,
  secret,
}: {
  paymentId: string;
  subscriptionId: string;
  signature: string;
  secret: string;
}): boolean {
  if (!paymentId || !subscriptionId || !signature || !secret) {
    return false;
  }

  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${paymentId}|${subscriptionId}`)
    .digest('hex');

  const expectedBuf = Buffer.from(expected);
  const signatureBuf = Buffer.from(signature);

  if (expectedBuf.length !== signatureBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuf, signatureBuf);
}

/**
 * Timing-safe HMAC SHA256 signature verification for Razorpay Webhook requests.
 */
export function verifyWebhookSignature(
  rawBody: string,
  signature: string,
  secret: string
): boolean {
  if (!rawBody || !signature || !secret) {
    return false;
  }

  const expected = crypto
    .createHmac('sha256', secret)
    .update(rawBody)
    .digest('hex');

  const expectedBuf = Buffer.from(expected);
  const signatureBuf = Buffer.from(signature);

  if (expectedBuf.length !== signatureBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuf, signatureBuf);
}

export interface RazorpaySubscriptionEntity {
  id: string;
  plan_id?: string;
  status?: string;
  start_at?: number | null;
  current_start?: number | null;
  current_end?: number | null;
  charge_at?: number | null;
  cancel_at_cycle_end?: boolean | number;
  ended_at?: number | null;
  paid_count?: number;
  customer_email?: string | null;
  notes?: Record<string, any>;
}

export interface RazorpayClientLike {
  subscriptions: {
    create: (params: Record<string, any>) => Promise<any>;
    fetch: (subscriptionId: string) => Promise<any>;
    cancel: (subscriptionId: string, cancelAtCycleEnd?: boolean | number) => Promise<any>;
    all?: (params?: Record<string, any>) => Promise<any>;
  };
  payments?: {
    all: (params?: Record<string, any>) => Promise<any>;
  };
  orders?: {
    fetch: (orderId: string) => Promise<any>;
  };
}

/**
 * Resolves whether a Razorpay subscription belongs to the 'monthly' or 'yearly' plan.
 */
export function resolvePlan(
  razorpaySub: { plan_id?: string; notes?: Record<string, unknown> },
  fallbackPlan?: string | null
): 'monthly' | 'yearly' {
  const notePlan = razorpaySub.notes?.plan;
  if (notePlan === 'monthly' || notePlan === 'yearly') {
    return notePlan;
  }

  const planIds = getPlanIds();
  if (planIds.monthly && razorpaySub.plan_id === planIds.monthly) {
    return 'monthly';
  }
  if (planIds.yearly && razorpaySub.plan_id === planIds.yearly) {
    return 'yearly';
  }

  if (fallbackPlan === 'monthly' || fallbackPlan === 'yearly') {
    return fallbackPlan;
  }

  return 'monthly';
}

export function addPlanPeriod(baseDate: Date, plan: 'monthly' | 'yearly'): Date {
  const days = plan === 'yearly' ? 365 : 30;
  return new Date(baseDate.getTime() + days * ONE_DAY_MS);
}

/**
 * Calculates premium_until with a strict 1-day grace period for legacy active/authenticated fallback.
 */
export function calculatePremiumUntil({
  currentEndSeconds,
  plan,
  status,
}: {
  currentEndSeconds?: number | null;
  plan: 'monthly' | 'yearly';
  status: string;
}): Date {
  if (currentEndSeconds && currentEndSeconds > 0) {
    const cycleEndMs = currentEndSeconds * 1000;
    return new Date(cycleEndMs + ONE_DAY_MS);
  }

  if (status === 'active' || status === 'authenticated' || status === 'trialing') {
    const days = plan === 'yearly' ? 365 : 30;
    return new Date(Date.now() + days * ONE_DAY_MS + ONE_DAY_MS);
  }

  return new Date();
}

function parseTimestampMs(val?: string | null): number {
  if (!val) return 0;
  const ms = new Date(val).getTime();
  return Number.isFinite(ms) ? ms : 0;
}

function isMissingColumnError(err: any): boolean {
  if (!err) return false;
  const code = String(err.code || '');
  const msg = String(err.message || '').toLowerCase();
  return (
    code === '42703' ||
    code === 'PGRST204' ||
    msg.includes('column') && msg.includes('does not exist')
  );
}

/**
 * Upserts into public.subscriptions including new autopay columns, gracefully falling back
 * to core columns if the newest migration has not yet been applied.
 */
async function upsertSubscriptionWithFallback(
  adminRunner: typeof withSupabaseAdminFallback,
  fullPayload: Record<string, any>
): Promise<{ error: any }> {
  const res = await adminRunner(async (client) => {
    const r = await client
      .from('subscriptions')
      .upsert(fullPayload, { onConflict: 'user_id' });
    return { data: r.data, error: r.error };
  });

  if (!res.error || !isMissingColumnError(res.error)) {
    return { error: res.error };
  }

  const legacyPayload = {
    user_id: fullPayload.user_id,
    provider: fullPayload.provider || 'razorpay',
    provider_subscription_id:
      fullPayload.provider_subscription_id || fullPayload.razorpay_subscription_id,
    plan: fullPayload.plan,
    status: fullPayload.status,
    premium_until: fullPayload.premium_until,
    cancel_at_cycle_end: Boolean(
      fullPayload.cancel_at_cycle_end ?? fullPayload.cancel_at_period_end
    ),
    updated_at: fullPayload.updated_at || new Date().toISOString(),
  };

  const retry = await adminRunner(async (client) => {
    const r = await client
      .from('subscriptions')
      .upsert(legacyPayload, { onConflict: 'user_id' });
    return { data: r.data, error: r.error };
  });

  return { error: retry.error };
}

/**
 * Best-effort sync of Pro and subscription flags onto public.profiles (ignores missing columns via 42703).
 */
async function syncProfileProState(
  runAdmin: typeof withSupabaseAdminFallback,
  {
    userId,
    isPro,
    plan,
    premiumUntilIso,
    razorpaySubscriptionId,
    subscriptionStatus,
    markTrialUsed,
    trialEndsAtIso,
    currentPeriodEndIso,
    autoRenew,
    cancelAtPeriodEnd,
  }: {
    userId: string;
    isPro: boolean;
    plan?: 'monthly' | 'yearly' | null;
    premiumUntilIso?: string | null;
    razorpaySubscriptionId?: string | null;
    subscriptionStatus?: string | null;
    markTrialUsed?: boolean;
    trialEndsAtIso?: string | null;
    currentPeriodEndIso?: string | null;
    autoRenew?: boolean;
    cancelAtPeriodEnd?: boolean;
  }
) {
  try {
    const profilePatch: Record<string, any> = {
      is_pro: isPro,
      is_premium: isPro,
      premium_until: isPro ? premiumUntilIso || null : null,
      ...(plan ? { plan } : {}),
      ...(razorpaySubscriptionId !== undefined
        ? { razorpay_subscription_id: razorpaySubscriptionId }
        : {}),
      ...(subscriptionStatus !== undefined
        ? { subscription_status: subscriptionStatus }
        : {}),
      ...(markTrialUsed ? { trial_used: true } : {}),
      ...(trialEndsAtIso !== undefined ? { trial_ends_at: trialEndsAtIso } : {}),
      ...(currentPeriodEndIso !== undefined
        ? { current_period_end: currentPeriodEndIso }
        : {}),
      ...(typeof autoRenew === 'boolean' ? { auto_renew: autoRenew } : {}),
      ...(typeof cancelAtPeriodEnd === 'boolean'
        ? { cancel_at_period_end: cancelAtPeriodEnd }
        : {}),
    };

    const { error } = await runAdmin(async (client) => {
      const res = await client.from('profiles').update(profilePatch).eq('id', userId);
      return { data: res.data, error: res.error };
    });

    if (error && isMissingColumnError(error)) {
      const legacyPatch: Record<string, any> = {
        is_pro: isPro,
        is_premium: isPro,
        premium_until: isPro ? premiumUntilIso || null : null,
        ...(plan ? { plan } : {}),
      };
      await runAdmin(async (client) => {
        const res = await client.from('profiles').update(legacyPatch).eq('id', userId);
        return { data: res.data, error: res.error };
      });
    }
  } catch {
    // Non-fatal: subscriptions table is authoritative fallback
  }
}

async function fetchExistingSubscriptionAndProfile(
  adminRunner: typeof withSupabaseAdminFallback,
  userId: string
): Promise<{ sub: Record<string, any> | null; profile: Record<string, any> | null }> {
  let sub: Record<string, any> | null = null;
  let profile: Record<string, any> | null = null;

  try {
    const { data, error } = await adminRunner(async (client) => {
      const res = await client
        .from('subscriptions')
        .select(
          'provider_subscription_id, razorpay_subscription_id, plan, status, subscription_status, premium_until, trial_used, trial_ends_at, current_period_end, auto_renew, cancel_at_cycle_end, cancel_at_period_end, last_payment_id, updated_at'
        )
        .eq('user_id', userId)
        .maybeSingle();
      return { data: res.data, error: res.error };
    });

    if (!error) {
      sub = data || null;
    } else if (isMissingColumnError(error)) {
      const fallback = await adminRunner(async (client) => {
        const res = await client
          .from('subscriptions')
          .select('provider_subscription_id, plan, status, premium_until, cancel_at_cycle_end, updated_at')
          .eq('user_id', userId)
          .maybeSingle();
        return { data: res.data, error: res.error };
      });
      sub = fallback.data || null;
    }
  } catch {}

  try {
    const { data, error } = await adminRunner(async (client) => {
      const sel = client.from('profiles').select(
        'id, email, trial_used, razorpay_subscription_id, subscription_status, trial_ends_at, current_period_end, auto_renew, cancel_at_period_end'
      );
      if (typeof sel?.eq !== 'function') {
        return { data: null, error: null };
      }
      const res = await sel.eq('id', userId).maybeSingle();
      return { data: res.data, error: res.error };
    });

    if (!error) {
      profile = data || null;
    } else if (isMissingColumnError(error)) {
      const fallback = await adminRunner(async (client) => {
        const sel = client.from('profiles').select('id, email');
        if (typeof sel?.eq !== 'function') return { data: null, error: null };
        const res = await sel.eq('id', userId).maybeSingle();
        return { data: res.data, error: res.error };
      });
      profile = fallback.data || null;
    }
  } catch {}

  return { sub, profile };
}

/**
 * Computes normalized subscription lifecycle fields from a Razorpay subscription entity
 * (used by both webhook handlers and API-based sync/verify).
 */
export function deriveSubscriptionLifecycleState({
  rzpSub,
  eventType,
  paymentId,
  existingSub,
  nowMs = Date.now(),
}: {
  rzpSub: RazorpaySubscriptionEntity;
  eventType?: string;
  paymentId?: string | null;
  existingSub?: Record<string, any> | null;
  nowMs?: number;
}) {
  const plan = resolvePlan(rzpSub, existingSub?.plan);
  const rawStatus = String(rzpSub.status || existingSub?.status || 'created').toLowerCase();
  const normalizedEvent = String(eventType || '').toLowerCase();

  let status = rawStatus;
  if (normalizedEvent === 'subscription.authenticated') {
    status = 'authenticated';
  } else if (normalizedEvent === 'subscription.activated') {
    status = 'active';
  } else if (normalizedEvent === 'subscription.charged') {
    status = 'active';
  } else if (normalizedEvent === 'subscription.pending') {
    status = 'pending';
  } else if (normalizedEvent === 'subscription.halted') {
    status = 'halted';
  } else if (normalizedEvent === 'subscription.cancelled') {
    status = 'cancelled';
  } else if (normalizedEvent === 'subscription.completed') {
    status = 'completed';
  } else if (normalizedEvent === 'subscription.expired') {
    status = 'expired';
  }

  const startAtMs = rzpSub.start_at ? Number(rzpSub.start_at) * 1000 : 0;
  const currentEndMs = rzpSub.current_end ? Number(rzpSub.current_end) * 1000 : 0;
  const paidCount = Number((rzpSub as any).paid_count ?? 0);

  const existingTrialEndsMs = parseTimestampMs(existingSub?.trial_ends_at);
  const existingPeriodEndMs = parseTimestampMs(
    existingSub?.current_period_end || existingSub?.premium_until
  );
  const existingStatus = String(
    existingSub?.subscription_status || existingSub?.status || ''
  ).toLowerCase();

  const noteIsTrial = rzpSub.notes?.trial === 'true' || rzpSub.notes?.trial === true;
  const isTrialWindow = Boolean(
    paidCount === 0 &&
      (startAtMs > nowMs ||
        existingTrialEndsMs > nowMs ||
        existingStatus === 'trialing' ||
        (noteIsTrial && (status === 'authenticated' || status === 'created')))
  );

  let effectiveStatus = status;
  const isPaidOrAuthenticatedStatus =
    effectiveStatus === 'trialing' ||
    effectiveStatus === 'authenticated' ||
    effectiveStatus === 'active' ||
    effectiveStatus === 'pending' ||
    effectiveStatus === 'halted' ||
    effectiveStatus === 'completed';

  let trialEndsAtIso: string | null = existingSub?.trial_ends_at || null;
  let trialUsed = Boolean(
    existingSub?.trial_used ||
      (isPaidOrAuthenticatedStatus && (noteIsTrial || startAtMs > 0 || paidCount > 0))
  );
  let periodEndDate: Date;
  let autoRenew = !Boolean(rzpSub.cancel_at_cycle_end);
  let cancelAtPeriodEnd = Boolean(rzpSub.cancel_at_cycle_end);
  let lastPaymentId: string | null = paymentId || existingSub?.last_payment_id || null;

  if (effectiveStatus === 'expired') {
    periodEndDate = new Date(nowMs);
    autoRenew = false;
    cancelAtPeriodEnd = true;
  } else if (normalizedEvent === 'subscription.charged') {
    effectiveStatus = 'active';
    if (currentEndMs > 0) {
      periodEndDate = new Date(currentEndMs);
    } else {
      const anchorMs = existingPeriodEndMs > nowMs ? existingPeriodEndMs : nowMs;
      periodEndDate = addPlanPeriod(new Date(anchorMs), plan);
    }
    autoRenew = !Boolean(rzpSub.cancel_at_cycle_end);
    cancelAtPeriodEnd = Boolean(rzpSub.cancel_at_cycle_end);
  } else if (
    effectiveStatus === 'authenticated' &&
    isTrialWindow
  ) {
    effectiveStatus = 'trialing';
    const resolvedTrialMs =
      startAtMs > 0
        ? startAtMs
        : existingTrialEndsMs > 0
        ? existingTrialEndsMs
        : nowMs + TRIAL_DAYS * ONE_DAY_MS;
    periodEndDate = new Date(resolvedTrialMs);
    trialEndsAtIso = periodEndDate.toISOString();
    trialUsed = true;
    autoRenew = !Boolean(rzpSub.cancel_at_cycle_end);
    cancelAtPeriodEnd = Boolean(rzpSub.cancel_at_cycle_end);
  } else if (effectiveStatus === 'halted') {
    autoRenew = false;
    cancelAtPeriodEnd = false;
    if (currentEndMs > 0) {
      periodEndDate = new Date(currentEndMs);
    } else if (existingPeriodEndMs > 0) {
      periodEndDate = new Date(existingPeriodEndMs);
    } else {
      periodEndDate = new Date(nowMs);
    }
  } else if (effectiveStatus === 'cancelled') {
    autoRenew = false;
    cancelAtPeriodEnd = true;
    const cancelledDuringTrial = Boolean(
      paidCount === 0 &&
        (existingStatus === 'trialing' ||
          existingStatus === 'authenticated' ||
          existingTrialEndsMs > 0 ||
          startAtMs > nowMs ||
          noteIsTrial)
    );
    if (cancelledDuringTrial && (existingTrialEndsMs > 0 || startAtMs > 0)) {
      const trialMs = existingTrialEndsMs > 0 ? existingTrialEndsMs : startAtMs;
      periodEndDate = new Date(trialMs);
      trialEndsAtIso = periodEndDate.toISOString();
      trialUsed = true;
    } else if (currentEndMs > 0) {
      periodEndDate = new Date(currentEndMs);
    } else if (existingPeriodEndMs > 0) {
      periodEndDate = new Date(existingPeriodEndMs);
    } else {
      periodEndDate = new Date(nowMs);
    }
  } else if (effectiveStatus === 'pending') {
    if (currentEndMs > 0) {
      periodEndDate = new Date(currentEndMs);
    } else if (existingPeriodEndMs > 0) {
      periodEndDate = new Date(existingPeriodEndMs);
    } else if (existingTrialEndsMs > 0) {
      periodEndDate = new Date(existingTrialEndsMs);
    } else {
      periodEndDate = new Date(nowMs);
    }
    autoRenew = !Boolean(
      rzpSub.cancel_at_cycle_end ?? existingSub?.cancel_at_period_end
    );
    cancelAtPeriodEnd = Boolean(
      rzpSub.cancel_at_cycle_end ?? existingSub?.cancel_at_period_end
    );
  } else if (effectiveStatus === 'completed') {
    autoRenew = false;
    cancelAtPeriodEnd = false;
    if (currentEndMs > 0) {
      periodEndDate = new Date(currentEndMs);
    } else if (existingPeriodEndMs > 0) {
      periodEndDate = new Date(existingPeriodEndMs);
    } else {
      periodEndDate = new Date(nowMs);
    }
  } else if (effectiveStatus === 'active' || effectiveStatus === 'authenticated') {
    if (currentEndMs > 0) {
      periodEndDate = new Date(currentEndMs);
    } else {
      const anchorMs =
        rzpSub.current_start && rzpSub.current_start > 0
          ? Number(rzpSub.current_start) * 1000
          : nowMs;
      periodEndDate = addPlanPeriod(new Date(anchorMs), plan);
    }
    autoRenew = !Boolean(rzpSub.cancel_at_cycle_end);
    cancelAtPeriodEnd = Boolean(rzpSub.cancel_at_cycle_end);
  } else {
    // e.g. 'created'
    autoRenew = false;
    cancelAtPeriodEnd = false;
    periodEndDate = new Date(0);
  }

  const periodEndIso =
    periodEndDate.getTime() > 0 ? periodEndDate.toISOString() : null;
  const isPro =
    effectiveStatus !== 'created' &&
    effectiveStatus !== 'expired' &&
    periodEndDate.getTime() > nowMs;

  return {
    plan,
    status: effectiveStatus,
    subscriptionStatus: effectiveStatus,
    premiumUntilIso: isPro ? periodEndIso : periodEndIso,
    currentPeriodEndIso: periodEndIso,
    trialUsed,
    trialEndsAtIso,
    autoRenew,
    cancelAtPeriodEnd,
    lastPaymentId,
    isPro,
  };
}

/**
 * Creates a Razorpay Subscription with server-side 7-day trial eligibility check.
 * Uses profiles.trial_used (decided strictly on server). Never grants Pro on creation.
 */
export async function createUserSubscription({
  userId,
  userEmail,
  plan,
  razorpayClient = getRazorpayClient() as unknown as RazorpayClientLike,
  adminRunner = withSupabaseAdminFallback,
  planIds = getPlanIds(),
  totalCountOverride,
  nowMs = Date.now(),
}: {
  userId: string;
  userEmail?: string | null;
  plan: 'monthly' | 'yearly';
  razorpayClient?: RazorpayClientLike;
  adminRunner?: typeof withSupabaseAdminFallback;
  planIds?: { monthly: string; yearly: string };
  totalCountOverride?: number;
  nowMs?: number;
}) {
  const planId = plan === 'yearly' ? planIds.yearly : planIds.monthly;
  if (!planId) {
    throw new Error(
      `Razorpay Plan ID for '${plan}' is not configured in server environment.`
    );
  }

  const { sub: existingSub, profile: existingProfile } =
    await fetchExistingSubscriptionAndProfile(adminRunner, userId);

  // If the user already has an active or trialing subscription, return it instead of creating another
  const existingSubId = String(
    existingSub?.razorpay_subscription_id ||
      existingSub?.provider_subscription_id ||
      existingProfile?.razorpay_subscription_id ||
      ''
  ).trim();
  const existingStatus = String(
    existingSub?.subscription_status ||
      existingSub?.status ||
      existingProfile?.subscription_status ||
      ''
  ).toLowerCase();
  const existingEndMs = parseTimestampMs(
    existingSub?.current_period_end ||
      existingSub?.trial_ends_at ||
      existingSub?.premium_until ||
      existingProfile?.current_period_end ||
      existingProfile?.trial_ends_at ||
      existingProfile?.premium_until
  );
  const existingUnexpired = existingEndMs === 0 ? existingStatus === 'active' : existingEndMs > nowMs;

  if (
    existingSubId.startsWith('sub_') &&
    (existingStatus === 'active' ||
      existingStatus === 'trialing' ||
      existingStatus === 'authenticated') &&
    existingUnexpired
  ) {
    return {
      subscriptionId: existingSubId,
      alreadyExists: true,
      plan: (existingSub?.plan === 'yearly' || existingSub?.plan === 'monthly'
        ? existingSub.plan
        : plan) as 'monthly' | 'yearly',
      status: existingStatus,
      isTrial: existingStatus === 'trialing',
      trialEndsAt:
        existingSub?.trial_ends_at || existingProfile?.trial_ends_at || null,
    };
  }

  // Server-only trial eligibility check (profiles.trial_used false/null/missing => eligible)
  const trialAlreadyUsed = Boolean(
    existingProfile?.trial_used ||
      existingProfile?.has_used_trial ||
      existingSub?.trial_used
  );
  const isTrial = !trialAlreadyUsed;
  const nowSec = Math.floor(nowMs / 1000);
  const startAtSec = isTrial ? nowSec + TRIAL_DAYS * 86400 : undefined;
  const trialEndsAtIso = startAtSec
    ? new Date(startAtSec * 1000).toISOString()
    : null;

  const totalCount =
    totalCountOverride && totalCountOverride > 0
      ? totalCountOverride
      : getSubscriptionTotalCount(plan);

  const createParams: Record<string, any> = {
    plan_id: planId,
    total_count: totalCount,
    quantity: 1,
    customer_notify: 1,
    notes: {
      user_id: userId,
      userId,
      ...(userEmail ? { user_email: userEmail } : {}),
      plan,
      trial: isTrial ? 'true' : 'false',
    },
  };
  if (startAtSec) {
    createParams.start_at = startAtSec;
  }

  const subscription = (await razorpayClient.subscriptions.create(
    createParams
  )) as RazorpaySubscriptionEntity;

  if (!subscription || !subscription.id) {
    throw new Error('Failed to create subscription in Razorpay');
  }

  const createdStatus = String(subscription.status || 'created').toLowerCase();
  const nowIso = new Date(nowMs).toISOString();

  // Persist created state WITHOUT marking trial_used = true or granting Pro yet.
  // trial_used is only marked true once subscription.authenticated or subscription.charged succeeds.
  const preservePro = Boolean(
    existingSub?.premium_until &&
      parseTimestampMs(existingSub.premium_until) > nowMs &&
      ['active', 'trialing', 'authenticated'].includes(existingStatus)
  );

  await upsertSubscriptionWithFallback(adminRunner, {
    user_id: userId,
    provider: 'razorpay',
    provider_subscription_id: subscription.id,
    razorpay_subscription_id: subscription.id,
    plan,
    status: createdStatus,
    subscription_status: createdStatus,
    premium_until: preservePro ? existingSub?.premium_until : null,
    trial_used: Boolean(trialAlreadyUsed),
    trial_ends_at: trialEndsAtIso,
    current_period_end: preservePro ? existingSub?.current_period_end : null,
    auto_renew: false,
    cancel_at_cycle_end: false,
    cancel_at_period_end: false,
    updated_at: nowIso,
  });

  await syncProfileProState(adminRunner, {
    userId,
    isPro: preservePro,
    plan,
    premiumUntilIso: preservePro ? existingSub?.premium_until : null,
    razorpaySubscriptionId: subscription.id,
    subscriptionStatus: createdStatus,
    markTrialUsed: false,
    trialEndsAtIso: trialEndsAtIso,
    autoRenew: false,
    cancelAtPeriodEnd: false,
  });

  return {
    subscriptionId: subscription.id,
    alreadyExists: false,
    plan,
    status: createdStatus,
    isTrial,
    trialEndsAt: trialEndsAtIso,
    startAt: startAtSec ?? null,
  };
}

/**
 * Cancels a user's Razorpay subscription:
 * - Immediately during a free trial (no charge, Pro stays until trial_ends_at)
 * - At end of billing cycle after trial (Pro stays until current_period_end)
 */
export async function cancelUserSubscription({
  userId,
  razorpayClient = getRazorpayClient() as unknown as RazorpayClientLike,
  adminRunner = withSupabaseAdminFallback,
  nowMs = Date.now(),
}: {
  userId: string;
  razorpayClient?: RazorpayClientLike;
  adminRunner?: typeof withSupabaseAdminFallback;
  nowMs?: number;
}) {
  const { sub: subRecord, profile: profileRecord } =
    await fetchExistingSubscriptionAndProfile(adminRunner, userId);

  const subId = String(
    subRecord?.razorpay_subscription_id ||
      subRecord?.provider_subscription_id ||
      profileRecord?.razorpay_subscription_id ||
      ''
  ).trim();

  if (!subId || !subId.startsWith('sub_')) {
    return {
      ok: false as const,
      status: 404,
      error: 'No active subscription found to cancel.',
    };
  }

  const alreadyCancelled = Boolean(
    subRecord?.cancel_at_period_end ||
      subRecord?.cancel_at_cycle_end ||
      profileRecord?.cancel_at_period_end ||
      (String(subRecord?.status || '').toLowerCase() === 'cancelled' &&
        !subRecord?.auto_renew)
  );

  if (alreadyCancelled) {
    return {
      ok: true as const,
      status: 200,
      success: true,
      message: 'Subscription is already cancelled and will not auto-renew.',
      cancelAtCycleEnd: true,
      cancelAtPeriodEnd: true,
      autoRenew: false,
      premiumUntil:
        subRecord?.trial_ends_at ||
        subRecord?.current_period_end ||
        subRecord?.premium_until ||
        null,
    };
  }

  let rzpLive: RazorpaySubscriptionEntity | null = null;
  try {
    rzpLive = (await razorpayClient.subscriptions.fetch(
      subId
    )) as RazorpaySubscriptionEntity;
  } catch {}

  const localStatus = String(
    rzpLive?.status ||
      subRecord?.subscription_status ||
      subRecord?.status ||
      profileRecord?.subscription_status ||
      ''
  ).toLowerCase();

  const paidCount = Number(rzpLive?.paid_count ?? 0);
  const trialEndsMs =
    parseTimestampMs(subRecord?.trial_ends_at || profileRecord?.trial_ends_at) ||
    (rzpLive?.start_at ? Number(rzpLive.start_at) * 1000 : 0);

  const isDuringTrial = Boolean(
    localStatus === 'trialing' ||
      ((localStatus === 'authenticated' || paidCount === 0) &&
        trialEndsMs > nowMs)
  );

  // Immediately cancel during trial (cancelAtCycleEnd = false), else cancel at cycle end (true)
  const cancelAtCycleEndParam = !isDuringTrial;
  let rzpResponse: RazorpaySubscriptionEntity | null = null;
  try {
    rzpResponse = (await razorpayClient.subscriptions.cancel(
      subId,
      cancelAtCycleEndParam
    )) as RazorpaySubscriptionEntity;
  } catch (rzpErr: any) {
    const msg = String(rzpErr?.message || rzpErr || '');
    if (!msg.toLowerCase().includes('already')) {
      return {
        ok: false as const,
        status: 502,
        error: msg || 'Failed to cancel subscription with payment provider.',
      };
    }
  }

  const nowIso = new Date(nowMs).toISOString();
  const plan = resolvePlan(
    { plan_id: rzpLive?.plan_id || rzpResponse?.plan_id, notes: rzpLive?.notes },
    subRecord?.plan
  );

  let accessUntilIso: string;
  if (isDuringTrial) {
    accessUntilIso = new Date(
      trialEndsMs > nowMs ? trialEndsMs : nowMs
    ).toISOString();
  } else {
    const rzpPeriodEndMs = rzpLive?.current_end
      ? Number(rzpLive.current_end) * 1000
      : rzpResponse?.current_end
      ? Number(rzpResponse.current_end) * 1000
      : 0;
    const dbPeriodEndMs = parseTimestampMs(
      subRecord?.current_period_end ||
        subRecord?.premium_until ||
        profileRecord?.current_period_end
    );
    const resolvedMs = rzpPeriodEndMs > 0 ? rzpPeriodEndMs : dbPeriodEndMs > 0 ? dbPeriodEndMs : nowMs;
    accessUntilIso = new Date(resolvedMs).toISOString();
  }

  const nextStatus = isDuringTrial
    ? 'cancelled'
    : String(rzpResponse?.status || localStatus || 'active').toLowerCase();
  const isPro = parseTimestampMs(accessUntilIso) > nowMs;

  const { error: upsertError } = await upsertSubscriptionWithFallback(adminRunner, {
    user_id: userId,
    provider: 'razorpay',
    provider_subscription_id: subId,
    razorpay_subscription_id: subId,
    plan,
    status: nextStatus,
    subscription_status: nextStatus,
    premium_until: accessUntilIso,
    trial_used: Boolean(subRecord?.trial_used || profileRecord?.trial_used || isDuringTrial),
    trial_ends_at: isDuringTrial
      ? accessUntilIso
      : subRecord?.trial_ends_at || profileRecord?.trial_ends_at || null,
    current_period_end: accessUntilIso,
    auto_renew: false,
    cancel_at_cycle_end: true,
    cancel_at_period_end: true,
    updated_at: nowIso,
  });

  if (upsertError) {
    console.error('Failed to update cancellation state locally:', upsertError.message);
  }

  await syncProfileProState(adminRunner, {
    userId,
    isPro,
    plan,
    premiumUntilIso: accessUntilIso,
    razorpaySubscriptionId: subId,
    subscriptionStatus: nextStatus,
    markTrialUsed: Boolean(isDuringTrial),
    trialEndsAtIso: isDuringTrial
      ? accessUntilIso
      : subRecord?.trial_ends_at || profileRecord?.trial_ends_at || null,
    currentPeriodEndIso: accessUntilIso,
    autoRenew: false,
    cancelAtPeriodEnd: true,
  });

  return {
    ok: true as const,
    status: 200,
    success: true,
    cancelledDuringTrial: isDuringTrial,
    cancelAtCycleEnd: true,
    cancelAtPeriodEnd: true,
    autoRenew: false,
    subscriptionStatus: nextStatus,
    premiumUntil: accessUntilIso,
    message: isDuringTrial
      ? 'Free trial cancelled immediately. You keep Pro access until your trial ends and will not be charged.'
      : 'Autopay cancelled. You keep Pro access until the end of your current billing period.',
  };
}

/**
 * Core synchronization routine: fetches the subscription from Razorpay and updates
 * public.subscriptions & public.profiles with accurate trial/active/halted/cancelled state.
 */
export async function syncSubscriptionRecord({
  userId,
  subscriptionId,
  cancelAtCycleEndOverride,
  razorpayClient = getRazorpayClient() as unknown as RazorpayClientLike,
  adminRunner = withSupabaseAdminFallback,
  verifyOwnership = false,
}: {
  userId: string;
  subscriptionId: string;
  cancelAtCycleEndOverride?: boolean;
  razorpayClient?: RazorpayClientLike;
  adminRunner?: typeof withSupabaseAdminFallback;
  verifyOwnership?: boolean;
}) {
  // 1. Fetch live subscription object from Razorpay
  const rzpSub = (await razorpayClient.subscriptions.fetch(
    subscriptionId
  )) as RazorpaySubscriptionEntity;
  if (!rzpSub) {
    throw new Error(`Razorpay subscription not found: ${subscriptionId}`);
  }

  // 2. Fetch existing subscription & profile records
  const { sub: existingSub, profile: existingProfile } =
    await fetchExistingSubscriptionAndProfile(adminRunner, userId);

  if (verifyOwnership) {
    const noteUid = String(rzpSub.notes?.user_id || rzpSub.notes?.userId || '').trim();
    const dbSubId = String(
      existingSub?.razorpay_subscription_id || existingSub?.provider_subscription_id || ''
    ).trim();
    const ownsByNote = noteUid && noteUid === userId;
    const ownsByDb = dbSubId && dbSubId === subscriptionId;
    if (noteUid && noteUid !== userId && !ownsByDb) {
      throw new Error('Subscription does not belong to the authenticated user.');
    }
    if (!noteUid && !ownsByDb && existingProfile?.email && rzpSub.customer_email) {
      if (
        String(existingProfile.email).trim().toLowerCase() !==
        String(rzpSub.customer_email).trim().toLowerCase()
      ) {
        throw new Error('Subscription ownership could not be verified.');
      }
    }
  }

  const derived = deriveSubscriptionLifecycleState({
    rzpSub,
    existingSub: existingSub || existingProfile,
  });

  const cancelAtPeriodEnd =
    cancelAtCycleEndOverride !== undefined
      ? cancelAtCycleEndOverride
      : derived.cancelAtPeriodEnd;
  const autoRenew = cancelAtPeriodEnd ? false : derived.autoRenew;

  const nowIso = new Date().toISOString();
  const payload = {
    user_id: userId,
    provider: 'razorpay',
    provider_subscription_id: subscriptionId,
    razorpay_subscription_id: subscriptionId,
    plan: derived.plan,
    status: derived.status,
    subscription_status: derived.subscriptionStatus,
    premium_until: derived.premiumUntilIso,
    trial_used: derived.trialUsed,
    trial_ends_at: derived.trialEndsAtIso,
    current_period_end: derived.currentPeriodEndIso,
    auto_renew: autoRenew,
    cancel_at_cycle_end: cancelAtPeriodEnd,
    cancel_at_period_end: cancelAtPeriodEnd,
    ...(derived.lastPaymentId ? { last_payment_id: derived.lastPaymentId } : {}),
    updated_at: nowIso,
  };

  const { error: upsertError } = await upsertSubscriptionWithFallback(
    adminRunner,
    payload
  );

  if (upsertError) {
    throw new Error(`Failed to update subscription in database: ${upsertError.message}`);
  }

  await syncProfileProState(adminRunner, {
    userId,
    isPro: derived.isPro,
    plan: derived.plan,
    premiumUntilIso: derived.premiumUntilIso,
    razorpaySubscriptionId: subscriptionId,
    subscriptionStatus: derived.subscriptionStatus,
    markTrialUsed: derived.trialUsed,
    trialEndsAtIso: derived.trialEndsAtIso,
    currentPeriodEndIso: derived.currentPeriodEndIso,
    autoRenew,
    cancelAtPeriodEnd,
  });

  return {
    userId,
    subscriptionId,
    plan: derived.plan,
    status: derived.status,
    subscriptionStatus: derived.subscriptionStatus,
    premiumUntil: derived.premiumUntilIso,
    trialEndsAt: derived.trialEndsAtIso,
    currentPeriodEnd: derived.currentPeriodEndIso,
    trialUsed: derived.trialUsed,
    autoRenew,
    cancelAtCycleEnd: cancelAtPeriodEnd,
    cancelAtPeriodEnd,
    isPremium: derived.isPro,
  };
}

/**
 * Checks Razorpay subscriptions API directly to recover an active/trialing/grace-period
 * subscription belonging to this user (for Restore purchase / cross-device sync).
 */
export async function recoverSubscriptionForUser({
  userId,
  userEmail,
  razorpayClient = getRazorpayClient() as unknown as RazorpayClientLike,
  adminRunner = withSupabaseAdminFallback,
}: {
  userId: string;
  userEmail?: string | null;
  razorpayClient?: RazorpayClientLike;
  adminRunner?: typeof withSupabaseAdminFallback;
}) {
  if (!razorpayClient.subscriptions?.all) {
    return null;
  }

  const normalizedEmail = (userEmail || '').trim().toLowerCase();

  try {
    const subsRes = (await razorpayClient.subscriptions.all({ count: 30 })) as {
      items?: RazorpaySubscriptionEntity[];
    };
    const items = subsRes?.items || [];
    const candidates: RazorpaySubscriptionEntity[] = [];

    for (const s of items) {
      const notes = s.notes && typeof s.notes === 'object' ? s.notes : {};
      const noteUid = String(notes.user_id || notes.userId || '').trim();
      const subEmail = String(s.customer_email || notes.user_email || '')
        .trim()
        .toLowerCase();

      const matchesUser =
        (noteUid && noteUid === userId) ||
        (normalizedEmail && subEmail && subEmail === normalizedEmail);
      if (!matchesUser) continue;

      const status = String(s.status || '').toLowerCase();
      if (['active', 'authenticated', 'pending', 'halted', 'cancelled'].includes(status)) {
        candidates.push(s);
      }
    }

    if (candidates.length === 0) return null;

    // Prefer active/authenticated first, then most recently created/ending
    const priority: Record<string, number> = {
      active: 4,
      authenticated: 3,
      pending: 2,
      halted: 1,
      cancelled: 0,
    };
    candidates.sort((a, b) => {
      const pa = priority[String(a.status || '').toLowerCase()] ?? -1;
      const pb = priority[String(b.status || '').toLowerCase()] ?? -1;
      if (pa !== pb) return pb - pa;
      return Number(b.current_end || b.start_at || 0) - Number(a.current_end || a.start_at || 0);
    });

    for (const candidate of candidates) {
      const synced = await syncSubscriptionRecord({
        userId,
        subscriptionId: candidate.id,
        razorpayClient,
        adminRunner,
      });
      if (synced.isPremium) {
        return synced;
      }
    }
  } catch (err: any) {
    console.warn('[billing] recoverSubscriptionForUser error:', err?.message || err);
  }

  return null;
}

/**
 * Persists an active subscription row for a one-time Razorpay Order/Payment checkout,
 * with fallback from upsert(onConflict: 'user_id') to explicit select/update/insert.
 */
export async function upsertOrderPaymentSubscription({
  userId,
  paymentId,
  plan,
  paidAtSeconds,
  adminRunner = withSupabaseAdminFallback,
}: {
  userId: string;
  paymentId: string;
  plan: 'monthly' | 'yearly';
  paidAtSeconds?: number | null;
  adminRunner?: typeof withSupabaseAdminFallback;
}) {
  const baseMs =
    paidAtSeconds && paidAtSeconds > 0 ? paidAtSeconds * 1000 : Date.now();
  const days = plan === 'yearly' ? 365 : 30;
  const premiumUntil = new Date(baseMs + days * ONE_DAY_MS);

  const payload = {
    user_id: userId,
    provider: 'razorpay',
    provider_subscription_id: paymentId,
    plan,
    status: 'active',
    subscription_status: 'active',
    premium_until: premiumUntil.toISOString(),
    current_period_end: premiumUntil.toISOString(),
    auto_renew: false,
    cancel_at_cycle_end: false,
    cancel_at_period_end: false,
    last_payment_id: paymentId,
    updated_at: new Date().toISOString(),
  };

  const { error: upsertError } = await upsertSubscriptionWithFallback(
    adminRunner,
    payload
  );

  if (upsertError) {
    console.warn('[billing] subscriptions upsert failed, trying select+update/insert:', upsertError.message);
    const { data: existing } = await adminRunner(async (client) => {
      const res = await client
        .from('subscriptions')
        .select('user_id')
        .eq('user_id', userId)
        .maybeSingle();
      return { data: res.data, error: res.error };
    });

    const legacyPayload = {
      user_id: userId,
      provider: 'razorpay',
      provider_subscription_id: paymentId,
      plan,
      status: 'active',
      premium_until: premiumUntil.toISOString(),
      cancel_at_cycle_end: false,
      updated_at: payload.updated_at,
    };

    if (existing) {
      const { error: updateError } = await adminRunner(async (client) => {
        const res = await client
          .from('subscriptions')
          .update(legacyPayload)
          .eq('user_id', userId);
        return { data: res.data, error: res.error };
      });
      if (updateError) {
        throw new Error(`Failed to update subscription: ${updateError.message}`);
      }
    } else {
      const { error: insertError } = await adminRunner(async (client) => {
        const res = await client.from('subscriptions').insert(legacyPayload);
        return { data: res.data, error: res.error };
      });
      if (insertError) {
        throw new Error(`Failed to insert subscription: ${insertError.message}`);
      }
    }
  }

  const isPremium = premiumUntil.getTime() > Date.now();
  await syncProfileProState(adminRunner, {
    userId,
    isPro: isPremium,
    plan,
    premiumUntilIso: payload.premium_until,
    subscriptionStatus: 'active',
    currentPeriodEndIso: payload.current_period_end,
    autoRenew: false,
    cancelAtPeriodEnd: false,
  });

  return {
    userId,
    subscriptionId: paymentId,
    plan,
    status: 'active',
    premiumUntil: payload.premium_until,
    cancelAtCycleEnd: false,
    isPremium,
  };
}

/**
 * Recovers a captured Razorpay order/payment for a user if client-side verification
 * failed or was interrupted after real-money checkout.
 */
export async function recoverPaidOrderForUser({
  userId,
  userEmail,
}: {
  userId: string;
  userEmail?: string | null;
}) {
  const razorpay = getRazorpayClient();
  const normalizedEmail = (userEmail || '').trim().toLowerCase();

  try {
    const paymentsRes = (await razorpay.payments.all({ count: 30 })) as {
      items?: Array<{
        id: string;
        order_id?: string;
        amount?: number;
        status?: string;
        captured?: boolean;
        email?: string;
        notes?: Record<string, any>;
        created_at?: number;
      }>;
    };

    const items = paymentsRes?.items || [];
    for (const p of items) {
      const isCaptured = p.status === 'captured' || Boolean(p.captured);
      if (!isCaptured) continue;

      let notes: Record<string, any> = (p.notes && typeof p.notes === 'object' ? p.notes : {}) as Record<string, any>;
      if (!notes.userId && !notes.user_id && p.order_id) {
        try {
          const order = (await razorpay.orders.fetch(p.order_id)) as {
            notes?: Record<string, any>;
            amount?: number;
          };
          if (order?.notes && typeof order.notes === 'object') {
            notes = { ...order.notes, ...notes };
          }
        } catch {}
      }

      const noteUid = String(notes.userId || notes.user_id || '').trim();
      const paymentEmail = String(p.email || '').trim().toLowerCase();
      const matchesUser =
        (noteUid && noteUid === userId) ||
        (normalizedEmail &&
          paymentEmail === normalizedEmail &&
          (notes.app === 'study.io' || p.amount === 9900 || p.amount === 99900));

      if (!matchesUser) continue;

      const plan: 'monthly' | 'yearly' =
        notes.plan === 'yearly' || (typeof p.amount === 'number' && p.amount >= 90000)
          ? 'yearly'
          : 'monthly';
      const days = plan === 'yearly' ? 365 : 30;
      const createdMs = (p.created_at || 0) * 1000;
      if (createdMs > 0 && createdMs + days * ONE_DAY_MS <= Date.now()) {
        continue;
      }

      return await upsertOrderPaymentSubscription({
        userId,
        paymentId: p.id,
        plan,
        paidAtSeconds: p.created_at,
      });
    }
  } catch (err: any) {
    console.warn('[billing] recoverPaidOrderForUser error:', err?.message || err);
  }

  return null;
}

/**
 * Resolves the authenticated Supabase user from either the Authorization Bearer header
 * (used when browser cookies aren't synced with localStorage) or SSR cookies.
 */
export async function getAuthenticatedBillingUser(req?: NextRequest | Request) {
  const authHeader = req?.headers?.get('authorization') || req?.headers?.get('Authorization') || '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  if (bearerToken) {
    try {
      const { data: adminUser } = await withSupabaseAdminFallback(async (client) => {
        const res = await client.auth.getUser(bearerToken);
        return { data: res.data?.user ?? null, error: res.error };
      });
      if (adminUser) {
        return adminUser;
      }
    } catch {}

    try {
      const supabase = await createClient();
      const { data, error } = await supabase.auth.getUser(bearerToken);
      if (!error && data?.user) {
        return data.user;
      }
    } catch {}
  }

  try {
    const supabase = await createClient();
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();
    if (!error && user) {
      return user;
    }
  } catch {}

  return null;
}

export interface WebhookProcessResult {
  status: number;
  received: boolean;
  idempotent?: boolean;
  unmatched?: boolean;
  skippedStale?: boolean;
  result: string;
  userId?: string | null;
  error?: string;
}

async function logPaymentEvent(
  adminRunner: typeof withSupabaseAdminFallback,
  entry: {
    event_id: string;
    event_type: string;
    user_id: string | null;
    payment_id: string | null;
    subscription_id: string | null;
    result: string;
    error?: string | null;
    payload?: any;
  }
) {
  try {
    const { error } = await adminRunner(async (client) => {
      const res = await client.from('payment_events').insert({
        event_id: entry.event_id,
        event_type: entry.event_type,
        user_id: entry.user_id || null,
        payment_id: entry.payment_id || null,
        subscription_id: entry.subscription_id || null,
        result: entry.result,
        error: entry.error || null,
        payload: entry.payload ?? null,
      });
      return { data: res.data, error: res.error };
    });
    if (error && error.code !== '42P01') {
      console.warn('[billing] payment_events log failed:', error.message);
    }
  } catch {}
}

async function hasProcessedEvent(
  adminRunner: typeof withSupabaseAdminFallback,
  eventId: string
): Promise<boolean> {
  const { data: processed, error } = await adminRunner(async (client) => {
    const res = await client
      .from('processed_payment_events')
      .select('event_id')
      .eq('event_id', eventId)
      .maybeSingle();
    return { data: res.data, error: res.error };
  });
  if (!error && processed) return true;

  if (error?.code === '42P01') {
    const { data: legacy } = await adminRunner(async (client) => {
      const res = await client.from('billing_events').select('id').eq('id', eventId).maybeSingle();
      return { data: res.data, error: res.error };
    });
    return Boolean(legacy);
  }
  return false;
}

async function markEventProcessed(
  adminRunner: typeof withSupabaseAdminFallback,
  eventId: string,
  eventType: string,
  eventPayload: any
): Promise<void> {
  const { error } = await adminRunner(async (client) => {
    const res = await client.from('processed_payment_events').insert({
      event_id: eventId,
      event_type: eventType,
      processed_at: new Date().toISOString(),
    });
    return { data: res.data, error: res.error };
  });

  if (error && error.code === '42P01') {
    const { error: legacyErr } = await adminRunner(async (client) => {
      const res = await client.from('billing_events').insert({
        id: eventId,
        type: eventType,
        payload: eventPayload,
        received_at: new Date().toISOString(),
      });
      return { data: res.data, error: res.error };
    });
    if (legacyErr && legacyErr.code !== '23505') {
      throw new Error(`Failed to mark event processed: ${legacyErr.message}`);
    }
    return;
  }

  if (error && error.code !== '23505') {
    throw new Error(`Failed to record processed_payment_events: ${error.message}`);
  }
}

/**
 * Matches webhook user strictly in order:
 * 1. notes.user_id (or notes.userId)
 * 2. subscription_id (subscriptions.provider_subscription_id / razorpay_subscription_id / profiles)
 * 3. customer email
 */
async function resolveWebhookUserId(
  adminRunner: typeof withSupabaseAdminFallback,
  {
    notes,
    subId,
    email,
  }: {
    notes: Record<string, any>;
    subId?: string;
    email?: string;
  }
): Promise<string | null> {
  const rawNoteUid = String(notes.user_id || notes.userId || '').trim();
  if (rawNoteUid && rawNoteUid !== 'anonymous' && rawNoteUid !== 'guest') {
    return rawNoteUid;
  }

  if (subId) {
    const { data: matchingSub } = await adminRunner(async (client) => {
      const res = await client
        .from('subscriptions')
        .select('user_id')
        .eq('provider_subscription_id', subId)
        .maybeSingle();
      return { data: res.data, error: res.error };
    });
    if (matchingSub?.user_id) return matchingSub.user_id;

    try {
      const { data: matchingRzpSub, error: rzpSubErr } = await adminRunner(async (client) => {
        const res = await client
          .from('subscriptions')
          .select('user_id')
          .eq('razorpay_subscription_id', subId)
          .maybeSingle();
        return { data: res.data, error: res.error };
      });
      if (!rzpSubErr && matchingRzpSub?.user_id) return matchingRzpSub.user_id;
    } catch {}

    try {
      const { data: matchingProf, error: profErr } = await adminRunner(async (client) => {
        const sel = client.from('profiles').select('id');
        if (typeof sel?.eq !== 'function') return { data: null, error: null };
        const res = await sel.eq('razorpay_subscription_id', subId).maybeSingle();
        return { data: res.data, error: res.error };
      });
      if (!profErr && matchingProf?.id) return matchingProf.id;
    } catch {}
  }

  const cleanEmail = (email || notes.user_email || '').trim().toLowerCase();
  if (cleanEmail) {
    const { data: prof } = await adminRunner(async (client) => {
      const res = await client
        .from('profiles')
        .select('id')
        .ilike('email', cleanEmail)
        .maybeSingle();
      return { data: res.data, error: res.error };
    });
    if (prof?.id) return prof.id;
  }

  return null;
}

/**
 * Processes a verified Razorpay webhook event idempotently.
 * Returns 200 ONLY after database writes succeed; returns 500 on DB failure so Razorpay retries.
 */
export async function processRazorpayWebhookEvent({
  eventId,
  eventType,
  event,
  adminRunner = withSupabaseAdminFallback,
}: {
  eventId: string;
  eventType: string;
  event: any;
  adminRunner?: typeof withSupabaseAdminFallback;
}): Promise<WebhookProcessResult> {
  const subEntity = event.payload?.subscription?.entity as
    | RazorpaySubscriptionEntity
    | undefined;
  const paymentEntity = event.payload?.payment?.entity;
  const orderEntity = event.payload?.order?.entity;
  const invoiceEntity = event.payload?.invoice?.entity;
  const refundEntity = event.payload?.refund?.entity;

  const subId: string =
    subEntity?.id ||
    paymentEntity?.subscription_id ||
    invoiceEntity?.subscription_id ||
    '';
  const paymentId: string =
    paymentEntity?.id ||
    invoiceEntity?.payment_id ||
    refundEntity?.payment_id ||
    orderEntity?.id ||
    '';

  const notes: Record<string, any> =
    (subEntity?.notes && Object.keys(subEntity.notes).length > 0
      ? subEntity.notes
      : paymentEntity?.notes && Object.keys(paymentEntity.notes).length > 0
      ? paymentEntity.notes
      : orderEntity?.notes) || {};

  const email: string =
    paymentEntity?.email ||
    subEntity?.customer_email ||
    notes.user_email ||
    '';

  let resolvedUidForErrorLog: string | null = null;

  try {
    // 1. Idempotency check
    if (await hasProcessedEvent(adminRunner, eventId)) {
      await logPaymentEvent(adminRunner, {
        event_id: eventId,
        event_type: eventType,
        user_id: null,
        payment_id: paymentId || null,
        subscription_id: subId || null,
        result: 'idempotent',
        payload: event,
      });
      return { status: 200, received: true, idempotent: true, result: 'idempotent' };
    }

    // 2. Match user (notes.user_id first, subscription_id second, email fallback)
    const userId = await resolveWebhookUserId(adminRunner, { notes, subId, email });
    resolvedUidForErrorLog = userId;

    const isRefundEvent =
      eventType === 'payment.refunded' ||
      eventType === 'refund.created' ||
      eventType === 'refund.processed';
    const isSubLifecycleEvent = eventType.startsWith('subscription.');
    const isPaymentOrderEvent =
      eventType === 'payment.captured' || eventType === 'order.paid';
    const isPaymentFailedEvent = eventType === 'payment.failed';

    if (
      !isRefundEvent &&
      !isSubLifecycleEvent &&
      !isPaymentOrderEvent &&
      !isPaymentFailedEvent
    ) {
      await markEventProcessed(adminRunner, eventId, eventType, event);
      await logPaymentEvent(adminRunner, {
        event_id: eventId,
        event_type: eventType,
        user_id: userId,
        payment_id: paymentId || null,
        subscription_id: subId || null,
        result: 'ignored_event_type',
        payload: event,
      });
      return { status: 200, received: true, result: 'ignored_event_type', userId };
    }

    if (!userId) {
      console.error(
        `[billing/webhook] UNMATCHED_USER for event=${eventType} eventId=${eventId} paymentId=${paymentId} subId=${subId} email=${email}`
      );
      await logPaymentEvent(adminRunner, {
        event_id: eventId,
        event_type: eventType,
        user_id: null,
        payment_id: paymentId || null,
        subscription_id: subId || null,
        result: 'unmatched_user',
        error: 'Could not match webhook event to any user_id, subscription_id, or email',
        payload: event,
      });
      return {
        status: 200,
        received: true,
        unmatched: true,
        result: 'unmatched_user',
        userId: null,
      };
    }

    const { sub: existingSub, profile: existingProfile } =
      await fetchExistingSubscriptionAndProfile(adminRunner, userId);

    // 3. Out-of-order guard: ignore older events when DB already holds a strictly newer finalized state
    const eventCreatedSec = Number(event.created_at || 0);
    if (eventCreatedSec > 0) {
      const existingUpdatedSec = existingSub?.updated_at
        ? Math.floor(new Date(existingSub.updated_at).getTime() / 1000)
        : 0;
      const existingStatusLower = String(
        existingSub?.subscription_status || existingSub?.status || ''
      ).toLowerCase();
      if (
        existingUpdatedSec > eventCreatedSec &&
        existingStatusLower !== 'created'
      ) {
        await markEventProcessed(adminRunner, eventId, eventType, event);
        await logPaymentEvent(adminRunner, {
          event_id: eventId,
          event_type: eventType,
          user_id: userId,
          payment_id: paymentId || null,
          subscription_id: subId || null,
          result: 'skipped_stale',
          payload: event,
        });
        return {
          status: 200,
          received: true,
          skippedStale: true,
          result: 'skipped_stale',
          userId,
        };
      }
    }

    // 4. Apply state transition
    const updatedAtIso =
      eventCreatedSec > 0
        ? new Date(eventCreatedSec * 1000).toISOString()
        : new Date().toISOString();

    if (isRefundEvent) {
      const nowIso = new Date().toISOString();
      const { error: refundErr } = await upsertSubscriptionWithFallback(adminRunner, {
        user_id: userId,
        provider: 'razorpay',
        provider_subscription_id: subId || paymentId || 'refunded',
        ...(subId ? { razorpay_subscription_id: subId } : {}),
        plan: notes.plan === 'yearly' ? 'yearly' : existingSub?.plan || 'monthly',
        status: 'refunded',
        subscription_status: 'refunded',
        premium_until: nowIso,
        current_period_end: nowIso,
        auto_renew: false,
        cancel_at_cycle_end: true,
        cancel_at_period_end: true,
        updated_at: updatedAtIso,
      });
      if (refundErr) {
        throw new Error(`Refund DB update failed: ${refundErr.message}`);
      }
      await syncProfileProState(adminRunner, {
        userId,
        isPro: false,
        premiumUntilIso: nowIso,
        subscriptionStatus: 'refunded',
        currentPeriodEndIso: nowIso,
        autoRenew: false,
        cancelAtPeriodEnd: true,
      });
    } else if (isPaymentFailedEvent) {
      // Never grant or extend Pro on payment failure. Keep valid remaining period if active, else ensure not Pro.
      const existingEndMs = parseTimestampMs(
        existingSub?.current_period_end ||
          existingSub?.trial_ends_at ||
          existingSub?.premium_until ||
          existingProfile?.current_period_end
      );
      const stillHasPaidPeriod = existingEndMs > Date.now();
      const failReason =
        paymentEntity?.error_description ||
        paymentEntity?.error_reason ||
        'payment_failed';

      if (existingSub || subId) {
        const nextStatus =
          String(existingSub?.subscription_status || existingSub?.status || 'created').toLowerCase();
        const { error: failUpsertErr } = await upsertSubscriptionWithFallback(adminRunner, {
          user_id: userId,
          provider: 'razorpay',
          provider_subscription_id:
            subId || existingSub?.provider_subscription_id || paymentId || 'failed',
          ...(subId ? { razorpay_subscription_id: subId } : {}),
          plan: notes.plan === 'yearly' ? 'yearly' : existingSub?.plan || 'monthly',
          status: nextStatus,
          subscription_status: nextStatus,
          premium_until: existingSub?.premium_until || null,
          trial_used: Boolean(existingSub?.trial_used || existingProfile?.trial_used),
          trial_ends_at: existingSub?.trial_ends_at || existingProfile?.trial_ends_at || null,
          current_period_end:
            existingSub?.current_period_end || existingProfile?.current_period_end || null,
          auto_renew: stillHasPaidPeriod ? Boolean(existingSub?.auto_renew) : false,
          cancel_at_cycle_end: Boolean(existingSub?.cancel_at_cycle_end),
          cancel_at_period_end: Boolean(existingSub?.cancel_at_period_end),
          updated_at: updatedAtIso,
        });
        if (failUpsertErr) {
          throw new Error(`payment.failed DB update failed: ${failUpsertErr.message}`);
        }
      }

      await syncProfileProState(adminRunner, {
        userId,
        isPro: stillHasPaidPeriod,
        premiumUntilIso: stillHasPaidPeriod ? new Date(existingEndMs).toISOString() : null,
        ...(stillHasPaidPeriod ? {} : { autoRenew: false }),
      });

      await markEventProcessed(adminRunner, eventId, eventType, event);
      await logPaymentEvent(adminRunner, {
        event_id: eventId,
        event_type: eventType,
        user_id: userId,
        payment_id: paymentId || null,
        subscription_id: subId || null,
        result: 'payment_failed_recorded',
        error: failReason,
        payload: event,
      });
      return { status: 200, received: true, result: 'payment_failed_recorded', userId };
    } else if (isSubLifecycleEvent && subId) {
      if (subEntity) {
        const derived = deriveSubscriptionLifecycleState({
          rzpSub: subEntity,
          eventType,
          paymentId,
          existingSub: existingSub || existingProfile,
        });

        const { error: subErr } = await upsertSubscriptionWithFallback(adminRunner, {
          user_id: userId,
          provider: 'razorpay',
          provider_subscription_id: subId,
          razorpay_subscription_id: subId,
          plan: derived.plan,
          status: derived.status,
          subscription_status: derived.subscriptionStatus,
          premium_until: derived.premiumUntilIso,
          trial_used: derived.trialUsed,
          trial_ends_at: derived.trialEndsAtIso,
          current_period_end: derived.currentPeriodEndIso,
          auto_renew: derived.autoRenew,
          cancel_at_cycle_end: derived.cancelAtPeriodEnd,
          cancel_at_period_end: derived.cancelAtPeriodEnd,
          ...(derived.lastPaymentId ? { last_payment_id: derived.lastPaymentId } : {}),
          updated_at: updatedAtIso,
        });
        if (subErr) {
          throw new Error(`Subscription DB upsert failed: ${subErr.message}`);
        }

        await syncProfileProState(adminRunner, {
          userId,
          isPro: derived.isPro,
          plan: derived.plan,
          premiumUntilIso: derived.premiumUntilIso,
          razorpaySubscriptionId: subId,
          subscriptionStatus: derived.subscriptionStatus,
          markTrialUsed: derived.trialUsed,
          trialEndsAtIso: derived.trialEndsAtIso,
          currentPeriodEndIso: derived.currentPeriodEndIso,
          autoRenew: derived.autoRenew,
          cancelAtPeriodEnd: derived.cancelAtPeriodEnd,
        });
      } else {
        await syncSubscriptionRecord({
          userId,
          subscriptionId: subId,
          adminRunner,
        });
      }
    } else if (isPaymentOrderEvent) {
      const amount = Number(paymentEntity?.amount || orderEntity?.amount || 0);
      const plan: 'monthly' | 'yearly' =
        notes.plan === 'yearly' || amount >= 90000 ? 'yearly' : 'monthly';
      await upsertOrderPaymentSubscription({
        userId,
        paymentId: paymentId || `pay_${Date.now()}`,
        plan,
        paidAtSeconds: paymentEntity?.created_at || orderEntity?.created_at,
        adminRunner,
      });
    }

    // 5. Mark processed ONLY AFTER DB write succeeds, and log success
    await markEventProcessed(adminRunner, eventId, eventType, event);
    await logPaymentEvent(adminRunner, {
      event_id: eventId,
      event_type: eventType,
      user_id: userId,
      payment_id: paymentId || null,
      subscription_id: subId || null,
      result: 'processed',
      payload: event,
    });

    return { status: 200, received: true, result: 'processed', userId };
  } catch (err: any) {
    const errMsg = err?.message || String(err);
    console.error(`[billing/webhook] Processing failed for ${eventType} (${eventId}):`, errMsg);
    await logPaymentEvent(adminRunner, {
      event_id: eventId,
      event_type: eventType,
      user_id: resolvedUidForErrorLog,
      payment_id: paymentId || null,
      subscription_id: subId || null,
      result: 'error',
      error: errMsg,
      payload: event,
    });
    return {
      status: 500,
      received: false,
      result: 'error',
      error: errMsg,
    };
  }
}
