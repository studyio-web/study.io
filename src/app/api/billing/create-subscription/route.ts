import 'server-only';
import { NextRequest, NextResponse } from 'next/server';
import { getPlanIds } from '@/lib/server/razorpay';
import {
  getAuthenticatedBillingUser,
  createUserSubscription,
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

    // 2. Parse and validate body
    const body = await req.json().catch(() => ({}));
    const { plan } = body;

    if (plan !== 'monthly' && plan !== 'yearly') {
      return NextResponse.json(
        { error: "Invalid plan specified. Must be 'monthly' or 'yearly'." },
        { status: 400 }
      );
    }

    // 3. Validate Razorpay Plan ID configuration
    const planIds = getPlanIds();
    const planId = plan === 'yearly' ? planIds.yearly : planIds.monthly;
    if (!planId) {
      return NextResponse.json(
        {
          error: `Razorpay Plan ID for '${plan}' is not configured in server environment.`,
        },
        { status: 500 }
      );
    }

    // 4. Create (or return existing active/trialing) Razorpay subscription with server-enforced trial check
    const result = await createUserSubscription({
      userId: user.id,
      userEmail: user.email,
      plan,
      planIds,
    });

    const keyId =
      process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID?.trim() ||
      process.env.RAZORPAY_KEY_ID?.trim() ||
      '';

    return NextResponse.json({
      subscriptionId: result.subscriptionId,
      subscription_id: result.subscriptionId,
      keyId,
      key_id: keyId,
      plan: result.plan,
      alreadyExists: result.alreadyExists,
      isTrial: result.isTrial,
      trialEndsAt: result.trialEndsAt,
      status: result.status,
    });
  } catch (error: any) {
    const errMsg =
      error?.error?.description ||
      error?.description ||
      error?.message ||
      'Internal server error creating subscription';
    console.error('Error creating subscription:', errMsg, error);
    return NextResponse.json(
      { error: errMsg },
      { status: error?.statusCode && error.statusCode >= 400 && error.statusCode < 600 ? error.statusCode : 500 }
    );
  }
}
