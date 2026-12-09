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
 * Best-effort sync of Pro flags onto public.profiles (ignores missing columns via 42703).
 */
async function syncProfileProState(
  runAdmin: typeof withSupabaseAdminFallback,
  {
    userId,
    isPro,
    plan,
    premiumUntilIso,
  }: {
    userId: string;
    isPro: boolean;
    plan?: 'monthly' | 'yearly' | null;
    premiumUntilIso?: string | null;
  }
) {
  try {
    const profilePatch: Record<string, any> = {
      is_pro: isPro,
      is_premium: isPro,
      premium_until: isPro ? premiumUntilIso || null : null,
      ...(plan ? { plan } : {}),
    };
    const { error } = await runAdmin(async (client) => {
      const res = await client.from('profiles').update(profilePatch).eq('id', userId);
      return { data: res.data, error: res.error };
    });
    if (error && error.code === '42703') {
      // Optional columns not present on profiles in this deployment; subscriptions table is authoritative
      return;
    }
  } catch {
    // Non-fatal: subscriptions table is authoritative for PremiumContext
  }
}

/**
 * Core synchronization routine: fetches the subscription from Razorpay and updates
 * public.subscriptions in Supabase with calculated grace period and status.
 */
export async function syncSubscriptionRecord({
  userId,
  subscriptionId,
  cancelAtCycleEndOverride,
  adminRunner = withSupabaseAdminFallback,
}: {
  userId: string;
  subscriptionId: string;
  cancelAtCycleEndOverride?: boolean;
  adminRunner?: typeof withSupabaseAdminFallback;
}) {
  const razorpay = getRazorpayClient();

  // 1. Fetch live subscription object from Razorpay
  const rzpSub = (await razorpay.subscriptions.fetch(subscriptionId)) as unknown as RazorpaySubscriptionEntity;
  if (!rzpSub) {
    throw new Error(`Razorpay subscription not found: ${subscriptionId}`);
  }

  // 2. Fetch existing subscription record to preserve plan if needed
  const { data: existingSub } = await adminRunner(async (client) => {
    const res = await client
      .from('subscriptions')
      .select('plan, cancel_at_cycle_end')
      .eq('user_id', userId)
      .maybeSingle();
    return { data: res.data, error: res.error };
  });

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

  const { error: upsertError } = await adminRunner(async (client) => {
    const res = await client.from('subscriptions').upsert(payload, { onConflict: 'user_id' });
    return { data: res.data, error: res.error };
  });

  if (upsertError) {
    throw new Error(`Failed to update subscription in database: ${upsertError.message}`);
  }

  const isPremium = premiumUntil.getTime() > Date.now();
  await syncProfileProState(adminRunner, {
    userId,
    isPro: isPremium,
    plan,
    premiumUntilIso: payload.premium_until,
  });

  return {
    userId,
    subscriptionId,
    plan,
    status,
    premiumUntil: payload.premium_until,
    cancelAtCycleEnd,
    isPremium,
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
    premium_until: premiumUntil.toISOString(),
    cancel_at_cycle_end: false,
    updated_at: new Date().toISOString(),
  };

  const { error: upsertError } = await adminRunner(async (client) => {
    const res = await client
      .from('subscriptions')
      .upsert(payload, { onConflict: 'user_id' });
    return { data: res.data, error: res.error };
  });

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

    if (existing) {
      const { error: updateError } = await adminRunner(async (client) => {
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
      const { error: insertError } = await adminRunner(async (client) => {
        const res = await client.from('subscriptions').insert(payload);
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
  const subEntity = event.payload?.subscription?.entity;
  const paymentEntity = event.payload?.payment?.entity;
  const orderEntity = event.payload?.order?.entity;
  const refundEntity = event.payload?.refund?.entity;

  const subId: string =
    subEntity?.id || paymentEntity?.subscription_id || '';
  const paymentId: string =
    paymentEntity?.id || refundEntity?.payment_id || orderEntity?.id || '';

  const notes: Record<string, any> =
    (subEntity?.notes && Object.keys(subEntity.notes).length > 0
      ? subEntity.notes
      : paymentEntity?.notes && Object.keys(paymentEntity.notes).length > 0
      ? paymentEntity.notes
      : orderEntity?.notes) || {};

  const email: string =
    paymentEntity?.email || subEntity?.customer_email || notes.user_email || '';

  try {
    // 1. Idempotency check
    if (await hasProcessedEvent(adminRunner, eventId)) {
      return { status: 200, received: true, idempotent: true, result: 'idempotent' };
    }

    // 2. Match user (user_id first, subscription lookup, then email fallback)
    const userId = await resolveWebhookUserId(adminRunner, { notes, subId, email });

    const isRefundEvent =
      eventType === 'payment.refunded' ||
      eventType === 'refund.created' ||
      eventType === 'refund.processed';
    const isSubLifecycleEvent = eventType.startsWith('subscription.');
    const isPaymentOrderEvent =
      eventType === 'payment.captured' || eventType === 'order.paid';

    if (!isRefundEvent && !isSubLifecycleEvent && !isPaymentOrderEvent) {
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
        error: 'Could not match webhook event to any user_id or email',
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

    // 3. Out-of-order guard: ignore older events when DB already holds a strictly newer state
    const eventCreatedSec = Number(event.created_at || 0);
    if (eventCreatedSec > 0) {
      const { data: existingSub } = await adminRunner(async (client) => {
        const res = await client
          .from('subscriptions')
          .select('updated_at')
          .eq('user_id', userId)
          .maybeSingle();
        return { data: res.data, error: res.error };
      });
      const existingUpdatedMs = existingSub?.updated_at ? new Date(existingSub.updated_at).getTime() : 0;
      if (existingUpdatedMs > eventCreatedSec * 1000) {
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
        return { status: 200, received: true, skippedStale: true, result: 'skipped_stale', userId };
      }
    }

    // 4. Apply state transition
    const updatedAtIso = eventCreatedSec > 0
      ? new Date(eventCreatedSec * 1000).toISOString()
      : new Date().toISOString();

    if (isRefundEvent) {
      const nowIso = new Date().toISOString();
      const { error: refundErr } = await adminRunner(async (client) => {
        const res = await client.from('subscriptions').upsert(
          {
            user_id: userId,
            provider: 'razorpay',
            provider_subscription_id: subId || paymentId || 'refunded',
            plan: notes.plan === 'yearly' ? 'yearly' : 'monthly',
            status: 'refunded',
            premium_until: nowIso,
            cancel_at_cycle_end: true,
            updated_at: updatedAtIso,
          },
          { onConflict: 'user_id' }
        );
        return { data: res.data, error: res.error };
      });
      if (refundErr) {
        throw new Error(`Refund DB update failed: ${refundErr.message}`);
      }
      await syncProfileProState(adminRunner, { userId, isPro: false, premiumUntilIso: nowIso });
    } else if (isSubLifecycleEvent && subId) {
      if (subEntity) {
        const plan = resolvePlan(subEntity);
        const status =
          eventType === 'subscription.expired'
            ? 'expired'
            : eventType === 'subscription.halted'
            ? 'halted'
            : eventType === 'subscription.cancelled'
            ? 'cancelled'
            : subEntity.status || 'active';

        const isRevokedImmediate = status === 'expired' || status === 'halted';
        const premiumUntil = isRevokedImmediate
          ? new Date()
          : calculatePremiumUntil({
              currentEndSeconds: subEntity.current_end,
              plan,
              status,
            });
        const isCancelled =
          eventType === 'subscription.cancelled' ||
          status === 'cancelled' ||
          isRevokedImmediate ||
          Boolean(subEntity.cancel_at_cycle_end);

        const { error: subErr } = await adminRunner(async (client) => {
          const res = await client.from('subscriptions').upsert(
            {
              user_id: userId,
              provider: 'razorpay',
              provider_subscription_id: subId,
              plan,
              status,
              premium_until: premiumUntil.toISOString(),
              cancel_at_cycle_end: isCancelled,
              updated_at: updatedAtIso,
            },
            { onConflict: 'user_id' }
          );
          return { data: res.data, error: res.error };
        });
        if (subErr) {
          throw new Error(`Subscription DB upsert failed: ${subErr.message}`);
        }
        await syncProfileProState(adminRunner, {
          userId,
          isPro: !isRevokedImmediate && premiumUntil.getTime() > Date.now(),
          plan,
          premiumUntilIso: premiumUntil.toISOString(),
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
      user_id: null,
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
