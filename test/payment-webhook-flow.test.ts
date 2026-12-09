import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  verifyWebhookSignature,
  verifySubscriptionPaymentSignature,
  processRazorpayWebhookEvent,
  upsertOrderPaymentSubscription,
} from '../src/lib/server/billing';

function createMockAdminStore() {
  const store = {
    processed_payment_events: new Map<string, any>(),
    payment_events: [] as any[],
    subscriptions: new Map<string, any>(),
    profiles: new Map<string, any>([
      ['user-1', { id: 'user-1', email: 'pro@study.io', is_pro: false }],
    ]),
    failSubscriptionsWrite: false,
  };

  const client: any = {
    from: (table: string) => {
      if (table === 'processed_payment_events') {
        return {
          select: () => ({
            eq: (_col: string, val: string) => ({
              maybeSingle: async () => ({
                data: store.processed_payment_events.get(val) || null,
                error: null,
              }),
            }),
          }),
          insert: async (row: any) => {
            if (store.processed_payment_events.has(row.event_id)) {
              return { data: null, error: { code: '23505', message: 'duplicate' } };
            }
            store.processed_payment_events.set(row.event_id, row);
            return { data: row, error: null };
          },
        };
      }
      if (table === 'payment_events') {
        return {
          insert: async (row: any) => {
            store.payment_events.push(row);
            return { data: row, error: null };
          },
        };
      }
      if (table === 'subscriptions') {
        return {
          select: () => ({
            eq: (col: string, val: string) => ({
              maybeSingle: async () => {
                if (col === 'user_id') {
                  return { data: store.subscriptions.get(val) || null, error: null };
                }
                for (const sub of store.subscriptions.values()) {
                  if (sub[col] === val) return { data: sub, error: null };
                }
                return { data: null, error: null };
              },
            }),
          }),
          upsert: async (row: any) => {
            if (store.failSubscriptionsWrite) {
              return { data: null, error: { message: 'simulated db outage' } };
            }
            store.subscriptions.set(row.user_id, row);
            return { data: row, error: null };
          },
          update: (row: any) => ({
            eq: async (_col: string, val: string) => {
              if (store.failSubscriptionsWrite) {
                return { data: null, error: { message: 'simulated db outage' } };
              }
              const prev = store.subscriptions.get(val) || {};
              store.subscriptions.set(val, { ...prev, ...row });
              return { data: row, error: null };
            },
          }),
          insert: async (row: any) => {
            if (store.failSubscriptionsWrite) {
              return { data: null, error: { message: 'simulated db outage' } };
            }
            store.subscriptions.set(row.user_id, row);
            return { data: row, error: null };
          },
        };
      }
      if (table === 'profiles') {
        return {
          select: () => ({
            ilike: (_col: string, email: string) => ({
              maybeSingle: async () => {
                for (const p of store.profiles.values()) {
                  if (String(p.email).toLowerCase() === String(email).toLowerCase()) {
                    return { data: p, error: null };
                  }
                }
                return { data: null, error: null };
              },
            }),
          }),
          update: (patch: any) => ({
            eq: async (_col: string, uid: string) => {
              const prev = store.profiles.get(uid);
              if (prev) store.profiles.set(uid, { ...prev, ...patch });
              return { data: null, error: null };
            },
          }),
        };
      }
      return {};
    },
  };

  const runner: any = async (op: any) => op(client);
  return { store, runner };
}

describe('Payment-to-Pro Webhook & Lifecycle Suite', () => {
  it('verifies valid and rejects invalid Razorpay webhook & checkout signatures', () => {
    const secret = 'rzp_test_webhook_secret';
    const body = JSON.stringify({ event: 'payment.captured' });
    const validSig = crypto.createHmac('sha256', secret).update(body).digest('hex');

    assert.equal(verifyWebhookSignature(body, validSig, secret), true);
    assert.equal(verifyWebhookSignature(body, '0'.repeat(validSig.length), secret), false);
    assert.equal(verifyWebhookSignature(body, '', secret), false);

    const checkoutSig = crypto
      .createHmac('sha256', 'rzp_test_key_secret')
      .update('pay_123|sub_123')
      .digest('hex');
    assert.equal(
      verifySubscriptionPaymentSignature({
        paymentId: 'pay_123',
        subscriptionId: 'sub_123',
        signature: checkoutSig,
        secret: 'rzp_test_key_secret',
      }),
      true
    );
  });

  it('activates Pro on payment.captured, deduplicates repeat events, and returns 500 on DB failure', async () => {
    const { store, runner } = createMockAdminStore();
    const nowSec = Math.floor(Date.now() / 1000);

    // 1. Simulated DB failure returns 500 and does NOT mark event as processed
    store.failSubscriptionsWrite = true;
    const failed = await processRazorpayWebhookEvent({
      eventId: 'evt_fail_1',
      eventType: 'payment.captured',
      adminRunner: runner,
      event: {
        created_at: nowSec,
        payload: {
          payment: {
            entity: {
              id: 'pay_test_1',
              amount: 9900,
              created_at: nowSec,
              notes: { user_id: 'user-1', plan: 'monthly' },
            },
          },
        },
      },
    });
    assert.equal(failed.status, 500);
    assert.equal(store.processed_payment_events.has('evt_fail_1'), false);

    // 2. Retry succeeds cleanly with 200 and activates Pro
    store.failSubscriptionsWrite = false;
    const ok = await processRazorpayWebhookEvent({
      eventId: 'evt_fail_1',
      eventType: 'payment.captured',
      adminRunner: runner,
      event: {
        created_at: nowSec,
        payload: {
          payment: {
            entity: {
              id: 'pay_test_1',
              amount: 9900,
              created_at: nowSec,
              notes: { user_id: 'user-1', plan: 'monthly' },
            },
          },
        },
      },
    });
    assert.equal(ok.status, 200);
    assert.equal(ok.result, 'processed');
    assert.equal(store.subscriptions.get('user-1')?.status, 'active');
    assert.equal(store.profiles.get('user-1')?.is_pro, true);

    // 3. Duplicate delivery returns idempotent: true
    const dup = await processRazorpayWebhookEvent({
      eventId: 'evt_fail_1',
      eventType: 'payment.captured',
      adminRunner: runner,
      event: { created_at: nowSec, payload: {} },
    });
    assert.equal(dup.status, 200);
    assert.equal(dup.idempotent, true);
  });

  it('logs unmatched user events and falls back to email when user_id note is absent', async () => {
    const { store, runner } = createMockAdminStore();
    const nowSec = Math.floor(Date.now() / 1000);

    const unmatched = await processRazorpayWebhookEvent({
      eventId: 'evt_unknown_1',
      eventType: 'payment.captured',
      adminRunner: runner,
      event: {
        created_at: nowSec,
        payload: {
          payment: {
            entity: { id: 'pay_anon', amount: 9900, email: 'nobody@example.com', notes: {} },
          },
        },
      },
    });
    assert.equal(unmatched.unmatched, true);
    assert.equal(store.payment_events.some((e) => e.event_id === 'evt_unknown_1' && e.result === 'unmatched_user'), true);

    const matchedByEmail = await processRazorpayWebhookEvent({
      eventId: 'evt_email_1',
      eventType: 'payment.captured',
      adminRunner: runner,
      event: {
        created_at: nowSec,
        payload: {
          payment: {
            entity: { id: 'pay_email', amount: 99900, email: 'pro@study.io', created_at: nowSec, notes: {} },
          },
        },
      },
    });
    assert.equal(matchedByEmail.status, 200);
    assert.equal(matchedByEmail.userId, 'user-1');
    assert.equal(store.subscriptions.get('user-1')?.plan, 'yearly');
  });

  it('handles renewals, cancellations, refunds, out-of-order events, and success-before-webhook', async () => {
    const { store, runner } = createMockAdminStore();
    const t1 = Math.floor(Date.now() / 1000);
    const t2 = t1 + 100;
    const t3 = t1 + 200;

    // Success page verify arrives BEFORE webhook
    const preWebhook = await upsertOrderPaymentSubscription({
      userId: 'user-1',
      paymentId: 'pay_early',
      plan: 'monthly',
      paidAtSeconds: t1,
      adminRunner: runner,
    });
    assert.equal(preWebhook.isPremium, true);

    // Renewal (subscription.charged)
    const futureEnd = t2 + 30 * 86400;
    const renewal = await processRazorpayWebhookEvent({
      eventId: 'evt_renew_1',
      eventType: 'subscription.charged',
      adminRunner: runner,
      event: {
        created_at: t2,
        payload: {
          subscription: {
            entity: {
              id: 'sub_test_1',
              status: 'active',
              current_end: futureEnd,
              notes: { user_id: 'user-1', plan: 'monthly' },
            },
          },
        },
      },
    });
    assert.equal(renewal.status, 200);
    assert.equal(store.subscriptions.get('user-1')?.status, 'active');

    // Cancellation (subscription.cancelled)
    const cancel = await processRazorpayWebhookEvent({
      eventId: 'evt_cancel_1',
      eventType: 'subscription.cancelled',
      adminRunner: runner,
      event: {
        created_at: t3,
        payload: {
          subscription: {
            entity: {
              id: 'sub_test_1',
              status: 'cancelled',
              current_end: futureEnd,
              cancel_at_cycle_end: true,
              notes: { user_id: 'user-1', plan: 'monthly' },
            },
          },
        },
      },
    });
    assert.equal(cancel.status, 200);
    assert.equal(store.subscriptions.get('user-1')?.cancel_at_cycle_end, true);

    // Out-of-order older activation (t2) must NOT overwrite newer cancellation (t3)
    const stale = await processRazorpayWebhookEvent({
      eventId: 'evt_stale_1',
      eventType: 'subscription.activated',
      adminRunner: runner,
      event: {
        created_at: t2,
        payload: {
          subscription: {
            entity: {
              id: 'sub_test_1',
              status: 'active',
              current_end: futureEnd,
              notes: { user_id: 'user-1', plan: 'monthly' },
            },
          },
        },
      },
    });
    assert.equal(stale.skippedStale, true);
    assert.equal(store.subscriptions.get('user-1')?.status, 'cancelled');

    // Refund (payment.refunded) revokes Pro immediately
    const refund = await processRazorpayWebhookEvent({
      eventId: 'evt_refund_1',
      eventType: 'payment.refunded',
      adminRunner: runner,
      event: {
        created_at: t3 + 50,
        payload: {
          payment: {
            entity: {
              id: 'pay_test_refund',
              notes: { user_id: 'user-1', plan: 'monthly' },
            },
          },
        },
      },
    });
    assert.equal(refund.status, 200);
    assert.equal(store.subscriptions.get('user-1')?.status, 'refunded');
    assert.equal(store.profiles.get('user-1')?.is_pro, false);
  });
});
