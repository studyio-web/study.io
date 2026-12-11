import 'server-only';
import { NextRequest, NextResponse } from 'next/server';
import {
  getAuthenticatedBillingUser,
  cancelUserSubscription,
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

    // 2. Cancel immediately during trial (no charge) or at cycle end after trial
    const result = await cancelUserSubscription({ userId: user.id });

    if (!result.ok) {
      return NextResponse.json(
        { error: result.error },
        { status: result.status }
      );
    }

    return NextResponse.json({
      success: result.success,
      message: result.message,
      cancelledDuringTrial: result.cancelledDuringTrial,
      cancelAtCycleEnd: result.cancelAtCycleEnd,
      cancelAtPeriodEnd: result.cancelAtPeriodEnd,
      autoRenew: result.autoRenew,
      status: result.subscriptionStatus,
      premiumUntil: result.premiumUntil,
    });
  } catch (error: any) {
    console.error('Error cancelling subscription:', error?.message || error);
    return NextResponse.json(
      { error: error?.message || 'Internal error cancelling subscription' },
      { status: 500 }
    );
  }
}
