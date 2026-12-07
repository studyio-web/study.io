import 'server-only';
import crypto from 'crypto';
import type { NextRequest } from 'next/server';
import { getRazorpayClient, getPlanIds } from './razorpay';
import { getSupabaseAdmin, withSupabaseAdminFallback } from './supabaseAdmin';
import { createClient } from '@/lib/supabaseServer';

export const ONE_DAY_MS = 24 * 60 * 60 * 1000;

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
  current_end?: number | null;
  cancel_at_cycle_end?: boolean | number;
  ended_at?: number | null;
  notes?: Record<string, string>;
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

/**
 * Calculates premium_until with a strict 1-day grace period.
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
  // If subscription has a valid current cycle end
  if (currentEndSeconds && currentEndSeconds > 0) {
    const cycleEndMs = currentEndSeconds * 1000;
    return new Date(cycleEndMs + ONE_DAY_MS);
  }

  // Fallback if current_end is null or not yet populated (e.g. freshly created or activated)
  if (status === 'active' || status === 'authenticated') {
    const days = plan === 'yearly' ? 365 : 30;
    return new Date(Date.now() + (days * 24 * 60 * 60 * 1000) + ONE_DAY_MS);
  }

  // For inactive/cancelled without future cycle end
  return new Date();
}

/**
 * Core synchronization routine: fetches the subscription from Razorpay and updates
 * public.subscriptions in Supabase with calculated grace period and status.
 */
export async function syncSubscriptionRecord({
  userId,
  subscriptionId,
  cancelAtCycleEndOverride,
}: {
  userId: string;
  subscriptionId: string;
  cancelAtCycleEndOverride?: boolean;
}) {
  const razorpay = getRazorpayClient();
  const supabaseAdmin = getSupabaseAdmin();

  // 1. Fetch live subscription object from Razorpay
  const rzpSub = (await razorpay.subscriptions.fetch(subscriptionId)) as unknown as RazorpaySubscriptionEntity;
  if (!rzpSub) {
    throw new Error(`Razorpay subscription not found: ${subscriptionId}`);
  }

  // 2. Fetch existing subscription record to preserve plan if needed
  const { data: existingSub } = await supabaseAdmin
    .from('subscriptions')
    .select('plan, cancel_at_cycle_end')
    .eq('user_id', userId)
    .maybeSingle();

  const plan = resolvePlan(rzpSub, existingSub?.plan);
  const status = rzpSub.status || 'unknown';

  const premiumUntil = calculatePremiumUntil({
    currentEndSeconds: rzpSub.current_end,
    plan,
    status,
  });

  const cancelAtCycleEnd =
    cancelAtCycleEndOverride !== undefined
      ? cancelAtCycleEndOverride
      : Boolean(
          rzpSub.cancel_at_cycle_end ||
          existingSub?.cancel_at_cycle_end ||
          status === 'cancelled'
        );

  const payload = {
    user_id: userId,
    provider: 'razorpay',
    provider_subscription_id: subscriptionId,
    plan,
    status,
    premium_until: premiumUntil.toISOString(),
    cancel_at_cycle_end: cancelAtCycleEnd,
    updated_at: new Date().toISOString(),
  };

  const { error: upsertError } = await supabaseAdmin
    .from('subscriptions')
    .upsert(payload, { onConflict: 'user_id' });

  if (upsertError) {
    throw new Error(`Failed to update subscription in database: ${upsertError.message}`);
  }

  return {
    userId,
    subscriptionId,
    plan,
    status,
    premiumUntil: premiumUntil.toISOString(),
    cancelAtCycleEnd,
    isPremium: premiumUntil.getTime() > Date.now(),
  };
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
}: {
  userId: string;
  paymentId: string;
  plan: 'monthly' | 'yearly';
  paidAtSeconds?: number | null;
}) {
  const supabaseAdmin = getSupabaseAdmin();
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
    premium_until: premiumUntil.toISOString(),
    cancel_at_cycle_end: false,
    updated_at: new Date().toISOString(),
  };

  const { error: upsertError } = await withSupabaseAdminFallback(async (client) => {
    const res = await client
      .from('subscriptions')
      .upsert(payload, { onConflict: 'user_id' });
    return { data: res.data, error: res.error };
  });

  if (upsertError) {
    console.warn('[billing] subscriptions upsert failed, trying select+update/insert:', upsertError.message);
    const { data: existing } = await withSupabaseAdminFallback(async (client) => {
      const res = await client
        .from('subscriptions')
        .select('user_id')
        .eq('user_id', userId)
        .maybeSingle();
      return { data: res.data, error: res.error };
    });

    if (existing) {
      const { error: updateError } = await withSupabaseAdminFallback(async (client) => {
        const res = await client
          .from('subscriptions')
          .update(payload)
          .eq('user_id', userId);
        return { data: res.data, error: res.error };
      });
      if (updateError) {
        throw new Error(`Failed to update subscription: ${updateError.message}`);
      }
    } else {
      const { error: insertError } = await withSupabaseAdminFallback(async (client) => {
        const res = await client.from('subscriptions').insert(payload);
        return { data: res.data, error: res.error };
      });
      if (insertError) {
        throw new Error(`Failed to insert subscription: ${insertError.message}`);
      }
    }
  }

  return {
    userId,
    subscriptionId: paymentId,
    plan,
    status: 'active',
    premiumUntil: premiumUntil.toISOString(),
    cancelAtCycleEnd: false,
    isPremium: premiumUntil.getTime() > Date.now(),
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
      // Payment notes may be empty if notes were attached to the order; fetch order if needed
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
        // Older already-expired payment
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
