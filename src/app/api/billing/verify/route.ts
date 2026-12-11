import 'server-only';
import { NextRequest, NextResponse } from 'next/server';
import {
  verifySubscriptionPaymentSignature,
  syncSubscriptionRecord,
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

    // 2. Parse request body
    const body = await req.json().catch(() => ({}));
    const {
      razorpay_payment_id,
      razorpay_subscription_id,
      razorpay_order_id,
      razorpay_signature,
    } = body;

    if (!razorpay_payment_id || !razorpay_subscription_id || !razorpay_signature) {
      return NextResponse.json(
        { error: 'Missing payment verification parameters.' },
        { status: 400 }
      );
    }

    const secret = process.env.RAZORPAY_KEY_SECRET?.trim();
    if (!secret) {
      return NextResponse.json(
        { error: 'Server configuration error: Razorpay secret not set.' },
        { status: 500 }
      );
    }

    // 3. Timing-safe HMAC SHA256 signature verification (supports subscription_id or order_id payload)
    const isSubSigValid = verifySubscriptionPaymentSignature({
      paymentId: razorpay_payment_id,
      subscriptionId: razorpay_subscription_id,
      signature: razorpay_signature,
      secret,
    });
    const isOrderSigValid = Boolean(
      !isSubSigValid &&
        razorpay_order_id &&
        verifySubscriptionPaymentSignature({
          paymentId: razorpay_payment_id,
          subscriptionId: razorpay_order_id,
          signature: razorpay_signature,
          secret,
        })
    );
    const isOrderFirstSigValid = Boolean(
      !isSubSigValid &&
        !isOrderSigValid &&
        razorpay_order_id &&
        verifySubscriptionPaymentSignature({
          paymentId: razorpay_order_id,
          subscriptionId: razorpay_payment_id,
          signature: razorpay_signature,
          secret,
        })
    );

    if (!isSubSigValid && !isOrderSigValid && !isOrderFirstSigValid) {
      // Fallback: query Razorpay's API directly (server-authoritative, never trusts client)
      // in case Razorpay Test Mode auth returned a non-standard checkout signature.
      try {
        const directSync = await syncSubscriptionRecord({
          userId: user.id,
          subscriptionId: razorpay_subscription_id,
          verifyOwnership: true,
        });
        if (directSync.isPremium) {
          return NextResponse.json({
            success: true,
            isPremium: directSync.isPremium,
            status: directSync.status,
            plan: directSync.plan,
            premiumUntil: directSync.premiumUntil,
            trialEndsAt: directSync.trialEndsAt,
            currentPeriodEnd: directSync.currentPeriodEnd,
            trialUsed: directSync.trialUsed,
            autoRenew: directSync.autoRenew,
            cancelAtPeriodEnd: directSync.cancelAtPeriodEnd,
          });
        }
      } catch {}

      return NextResponse.json(
        { error: 'Invalid payment signature verification failed.' },
        { status: 400 }
      );
    }

    // 4. Fetch authoritative state from Razorpay & synchronize DB (server-verified only)
    const syncResult = await syncSubscriptionRecord({
      userId: user.id,
      subscriptionId: razorpay_subscription_id,
      verifyOwnership: true,
    });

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
      cancelAtPeriodEnd: syncResult.cancelAtPeriodEnd,
    });
  } catch (error: any) {
    console.error('Error verifying subscription payment:', error?.message || error);
    return NextResponse.json(
      { error: error?.message || 'Payment verification failed' },
      { status: 500 }
    );
  }
}
