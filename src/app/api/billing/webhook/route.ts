import 'server-only';
import { NextRequest, NextResponse } from 'next/server';
import { getWebhookSecret } from '@/lib/server/razorpay';
import {
  verifyWebhookSignature,
  processRazorpayWebhookEvent,
} from '@/lib/server/billing';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    // 1. Read raw body and signature header
    const rawBody = await req.text();
    const signature = req.headers.get('x-razorpay-signature');

    if (!signature) {
      return NextResponse.json(
        { error: 'Missing x-razorpay-signature header' },
        { status: 400 }
      );
    }

    let webhookSecret: string;
    try {
      webhookSecret = getWebhookSecret();
    } catch {
      return NextResponse.json(
        { error: 'Server webhook secret is not configured' },
        { status: 500 }
      );
    }

    // 2. Timing-safe signature verification
    const isValid = verifyWebhookSignature(rawBody, signature, webhookSecret);
    if (!isValid) {
      console.warn('[billing/webhook] Invalid Razorpay webhook signature received');
      return NextResponse.json(
        { error: 'Invalid webhook signature' },
        { status: 400 }
      );
    }

    // 3. Parse JSON event payload
    let event: any;
    try {
      event = JSON.parse(rawBody);
    } catch {
      return NextResponse.json({ error: 'Malformed JSON payload' }, { status: 400 });
    }

    const eventType: string = event.event || 'unknown';
    const subId: string =
      event.payload?.subscription?.entity?.id ||
      event.payload?.payment?.entity?.subscription_id ||
      '';
    const paymentId: string =
      event.payload?.payment?.entity?.id ||
      event.payload?.refund?.entity?.payment_id ||
      '';

    const eventId: string =
      req.headers.get('x-razorpay-event-id') ||
      event.id ||
      `${eventType}_${subId || paymentId || 'event'}_${event.created_at || Date.now()}`;

    const outcome = await processRazorpayWebhookEvent({
      eventId,
      eventType,
      event,
    });

    return NextResponse.json(outcome, { status: outcome.status });
  } catch (error: any) {
    console.error('Unhandled webhook error:', error?.message || error);
    return NextResponse.json(
      { error: 'Internal webhook processing error' },
      { status: 500 }
    );
  }
}
