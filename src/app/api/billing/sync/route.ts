import 'server-only';
import { NextRequest, NextResponse } from 'next/server';
import { withSupabaseAdminFallback } from '@/lib/server/supabaseAdmin';
import {
  syncSubscriptionRecord,
  recoverSubscriptionForUser,
  recoverPaidOrderForUser,
  getAuthenticatedBillingUser,
} from '@/lib/server/billing';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    // 1. Authenticate user (Bearer token or SSR cookie)
    const user = await getAuthenticatedBillingUser(req);
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // 2. Fetch existing subscription & trial profile flags for user
    let subRecord: Record<string, any> | null = null;
    let subError: any = null;

    const fullRes = await withSupabaseAdminFallback(async (client) => {
      const res = await client
        .from('subscriptions')
        .select(
          'provider_subscription_id, razorpay_subscription_id, status, subscription_status, plan, premium_until, trial_used, trial_ends_at, current_period_end, auto_renew, cancel_at_cycle_end, cancel_at_period_end'
        )
        .eq('user_id', user.id)
        .maybeSingle();
      return { data: res.data, error: res.error };
    });

    if (
      fullRes.error &&
      (fullRes.error.code === '42703' || fullRes.error.code === 'PGRST204')
    ) {
      const fallbackRes = await withSupabaseAdminFallback(async (client) => {
        const res = await client
          .from('subscriptions')
          .select('provider_subscription_id, status, plan, premium_until, cancel_at_cycle_end')
          .eq('user_id', user.id)
          .maybeSingle();
        return { data: res.data, error: res.error };
      });
      subRecord = fallbackRes.data;
      subError = fallbackRes.error;
    } else {
      subRecord = fullRes.data;
      subError = fullRes.error;
    }

    if (subError) {
      console.error('Error fetching subscription record:', subError.message);
      return NextResponse.json(
        { error: 'Failed to retrieve current subscription status' },
        { status: 500 }
      );
    }

    const subId = String(
      subRecord?.razorpay_subscription_id || subRecord?.provider_subscription_id || ''
    ).trim();

    // 3a. Real Razorpay subscription ID (sub_...) in DB
    if (subId.startsWith('sub_')) {
      const syncResult = await syncSubscriptionRecord({
        userId: user.id,
        subscriptionId: subId,
      });

      if (syncResult.isPremium) {
        return NextResponse.json({
          success: true,
          isPremium: syncResult.isPremium,
          status: syncResult.status,
          plan: syncResult.plan,
          premiumUntil: syncResult.premiumUntil,
          trialEndsAt: syncResult.trialEndsAt,
          currentPeriodEnd: syncResult.currentPeriodEnd,
          trialUsed: syncResult.trialUsed,
          autoRenew: syncResult.autoRenew,
          cancelAtCycleEnd: syncResult.cancelAtCycleEnd,
          cancelAtPeriodEnd: syncResult.cancelAtPeriodEnd,
        });
      }
    }

    // 3b. Check Razorpay Subscriptions API directly for any active/trialing/grace subscription for this user
    const recoveredSub = await recoverSubscriptionForUser({
      userId: user.id,
      userEmail: user.email,
    });

    if (recoveredSub) {
      return NextResponse.json({
        success: true,
        recovered: true,
        isPremium: recoveredSub.isPremium,
        status: recoveredSub.status,
        plan: recoveredSub.plan,
        premiumUntil: recoveredSub.premiumUntil,
        trialEndsAt: recoveredSub.trialEndsAt,
        currentPeriodEnd: recoveredSub.currentPeriodEnd,
        trialUsed: recoveredSub.trialUsed,
        autoRenew: recoveredSub.autoRenew,
        cancelAtCycleEnd: recoveredSub.cancelAtCycleEnd,
        cancelAtPeriodEnd: recoveredSub.cancelAtPeriodEnd,
      });
    }

    // 3c. Existing active one-time order/payment record (pay_... or non-sub_ row)
    if (subRecord && subRecord.premium_until) {
      const untilMs = new Date(subRecord.premium_until).getTime();
      const subStatus = String(subRecord.status || '').toLowerCase();
      if (
        !isNaN(untilMs) &&
        untilMs > Date.now() &&
        ['active', 'authenticated', 'trialing', 'halted', 'pending', 'cancelled', 'canceled'].includes(
          subStatus
        )
      ) {
        return NextResponse.json({
          success: true,
          isPremium: true,
          status: subRecord.status,
          plan: subRecord.plan,
          premiumUntil: subRecord.premium_until,
          trialEndsAt: subRecord.trial_ends_at || null,
          currentPeriodEnd: subRecord.current_period_end || subRecord.premium_until,
          trialUsed: Boolean(subRecord.trial_used),
          autoRenew: Boolean(subRecord.auto_renew),
          cancelAtCycleEnd: Boolean(subRecord.cancel_at_cycle_end || subRecord.cancel_at_period_end),
          cancelAtPeriodEnd: Boolean(subRecord.cancel_at_period_end || subRecord.cancel_at_cycle_end),
        });
      }
    }

    // 3d. Fallback: check Razorpay for any captured one-time order/payment for this user
    const recoveredOrder = await recoverPaidOrderForUser({
      userId: user.id,
      userEmail: user.email,
    });

    if (recoveredOrder) {
      return NextResponse.json({
        success: true,
        recovered: true,
        isPremium: recoveredOrder.isPremium,
        status: recoveredOrder.status,
        plan: recoveredOrder.plan,
        premiumUntil: recoveredOrder.premiumUntil,
        cancelAtCycleEnd: recoveredOrder.cancelAtCycleEnd,
      });
    }

    return NextResponse.json({
      isPremium: false,
      status: subRecord?.subscription_status || subRecord?.status || 'none',
      plan: subRecord?.plan || null,
      premiumUntil: subRecord?.premium_until || null,
      trialEndsAt: subRecord?.trial_ends_at || null,
      currentPeriodEnd: subRecord?.current_period_end || null,
      trialUsed: Boolean(subRecord?.trial_used),
      autoRenew: Boolean(subRecord?.auto_renew),
      cancelAtCycleEnd: Boolean(subRecord?.cancel_at_cycle_end || subRecord?.cancel_at_period_end),
      cancelAtPeriodEnd: Boolean(subRecord?.cancel_at_period_end || subRecord?.cancel_at_cycle_end),
    });
  } catch (error: any) {
    console.error('Error in subscription sync:', error?.message || error);
    return NextResponse.json(
      { error: error?.message || 'Failed to sync subscription' },
      { status: 500 }
    );
  }
}
