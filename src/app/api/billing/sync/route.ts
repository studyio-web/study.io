import 'server-only';
import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabaseServer';
import { getSupabaseAdmin } from '@/lib/server/supabaseAdmin';
import { syncSubscriptionRecord, recoverPaidOrderForUser } from '@/lib/server/billing';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST() {
  try {
    // 1. Authenticate user
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // 2. Fetch existing subscription ID for user
    const supabaseAdmin = getSupabaseAdmin();
    const { data: subRecord, error: subError } = await supabaseAdmin
      .from('subscriptions')
      .select('provider_subscription_id, status, plan, premium_until, cancel_at_cycle_end')
      .eq('user_id', user.id)
      .maybeSingle();

    if (subError) {
      console.error('Error fetching subscription record:', subError.message);
      return NextResponse.json(
        { error: 'Failed to retrieve current subscription status' },
        { status: 500 }
      );
    }

    const subId = subRecord?.provider_subscription_id || '';

    // 3a. Real Razorpay subscription ID (sub_...)
    if (subId.startsWith('sub_')) {
      const syncResult = await syncSubscriptionRecord({
        userId: user.id,
        subscriptionId: subId,
      });

      return NextResponse.json({
        success: true,
        isPremium: syncResult.isPremium,
        status: syncResult.status,
        plan: syncResult.plan,
        premiumUntil: syncResult.premiumUntil,
        cancelAtCycleEnd: syncResult.cancelAtCycleEnd,
      });
    }

    // 3b. Existing active one-time order/payment record (pay_... or non-sub_ row)
    if (subRecord && subRecord.premium_until) {
      const untilMs = new Date(subRecord.premium_until).getTime();
      const subStatus = String(subRecord.status || '').toLowerCase();
      if (!isNaN(untilMs) && untilMs > Date.now() && (subStatus === 'active' || subStatus === 'authenticated')) {
        return NextResponse.json({
          success: true,
          isPremium: true,
          status: subRecord.status,
          plan: subRecord.plan,
          premiumUntil: subRecord.premium_until,
          cancelAtCycleEnd: Boolean(subRecord.cancel_at_cycle_end),
        });
      }
    }

    // 3c. No active subscription row yet: check Razorpay for any captured order/payment for this user
    const recovered = await recoverPaidOrderForUser({
      userId: user.id,
      userEmail: user.email,
    });

    if (recovered) {
      return NextResponse.json({
        success: true,
        recovered: true,
        isPremium: recovered.isPremium,
        status: recovered.status,
        plan: recovered.plan,
        premiumUntil: recovered.premiumUntil,
        cancelAtCycleEnd: recovered.cancelAtCycleEnd,
      });
    }

    return NextResponse.json({
      isPremium: false,
      status: subRecord?.status || 'none',
      plan: subRecord?.plan || null,
      premiumUntil: subRecord?.premium_until || null,
      cancelAtCycleEnd: Boolean(subRecord?.cancel_at_cycle_end),
    });
  } catch (error: any) {
    console.error('Error in subscription sync:', error?.message || error);
    return NextResponse.json(
      { error: error?.message || 'Failed to sync subscription' },
      { status: 500 }
    );
  }
}
