import 'server-only';
import Razorpay from 'razorpay';

let razorpayInstance: Razorpay | null = null;

export const DEFAULT_MONTHLY_TOTAL_COUNT = 120;
export const DEFAULT_YEARLY_TOTAL_COUNT = 10;

/**
 * Returns a server-only singleton instance of the official Razorpay client.
 * Key secrets never leave the server.
 */
export function getRazorpayClient(): Razorpay {
  if (razorpayInstance) {
    return razorpayInstance;
  }

  const keyId = process.env.RAZORPAY_KEY_ID?.trim() || process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID?.trim();
  const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim();

  if (!keyId || !keySecret) {
    throw new Error(
      'Server configuration error: RAZORPAY_KEY_ID (or NEXT_PUBLIC_RAZORPAY_KEY_ID) and RAZORPAY_KEY_SECRET must be configured.'
    );
  }

  razorpayInstance = new Razorpay({
    key_id: keyId,
    key_secret: keySecret,
  });

  return razorpayInstance;
}

/**
 * Returns configured plan IDs for monthly and yearly subscriptions.
 */
export function getPlanIds(): { monthly: string; yearly: string } {
  return {
    monthly:
      process.env.RAZORPAY_PLAN_MONTHLY?.trim() ||
      process.env.RAZORPAY_PLAN_ID_MONTHLY?.trim() ||
      '',
    yearly:
      process.env.RAZORPAY_PLAN_YEARLY?.trim() ||
      process.env.RAZORPAY_PLAN_ID_YEARLY?.trim() ||
      '',
  };
}

/**
 * Returns configurable total_count for Razorpay subscriptions
 * (default 120 monthly cycles, 10 yearly cycles).
 */
export function getSubscriptionTotalCount(plan: 'monthly' | 'yearly'): number {
  const raw =
    plan === 'yearly'
      ? process.env.RAZORPAY_TOTAL_COUNT_YEARLY
      : process.env.RAZORPAY_TOTAL_COUNT_MONTHLY;
  const parsed = raw ? Number.parseInt(raw, 10) : NaN;
  if (Number.isFinite(parsed) && parsed > 0) {
    return parsed;
  }
  return plan === 'yearly' ? DEFAULT_YEARLY_TOTAL_COUNT : DEFAULT_MONTHLY_TOTAL_COUNT;
}

/**
 * Returns the Razorpay webhook secret.
 */
export function getWebhookSecret(): string {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET?.trim();
  if (!secret) {
    throw new Error('Server configuration error: RAZORPAY_WEBHOOK_SECRET is not configured.');
  }
  return secret;
}
