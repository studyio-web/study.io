import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { TRIAL_DAYS } from '../src/config/billing';
import {
  createUserSubscription,
  cancelUserSubscription,
  recoverSubscriptionForUser,
  processRazorpayWebhookEvent,
  verifyWebhookSignature,
  verifySubscriptionPaymentSignature,
  ONE_DAY_MS,
  type RazorpayClientLike,
} from '../src/lib/server/billing';

function createAutopayMockStore() {
  const store = {
    processed_payment_events: new Map<string, any>(),
    payment_events: [] as any[],
    subscriptions: new Map<string, any>(),
    profiles: new Map<string, any>([
      [
        'user-trial-1',
        {
          id: 'user-trial-1',
          email: 'trial@study.io',
          is_pro: false,
          trial_used: false,
        },
      ],
      [
        'user-repeat-2',
        {
          id: 'user-repeat-2',
          email: 'repeat@study.io',
          is_pro: false,
          trial_used: true,
        },
      ],
    ]),
  };

  function makeProfileFilter(rows: any[]) {
    let list = [...rows];
    const chain: any = {
      eq: (col: string, val: any) => {
        list = list.filter((r) => r[col] === val);
        return chain;
      },
      ilike: (col: string, val: string) => {
        list = list.filter(
          (r) => String(r[col] || '').toLowerCase() === String(val || '').toLowerCase()
        );
        return chain;
      },
      maybeSingle: async () => ({
        data: list[0] || null,
        error: null,
      }),
    };
    return chain;
  }

  function makeSubFilter(rows: any[]) {
    let list = [...rows];
    const chain: any = {
      eq: (col: string, val: any) => {
        list = list.filter((r) => r[col] === val);
        return chain;
      },
      maybeSingle: async () => ({
        data: list[0] || null,
        error: null,
      }),
    };
    return chain;
  }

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
          select: () => makeSubFilter(Array.from(store.subscriptions.values())),
          upsert: async (row: any) => {
            const prev = store.subscriptions.get(row.user_id) || {};
            store.subscriptions.set(row.user_id, { ...prev, ...row });
            return { data: row, error: null };
          },
          update: (row: any) => ({
            eq: async (_col: string, val: string) => {
              const prev = store.subscriptions.get(val) || {};
              store.subscriptions.set(val, { ...prev, ...row });
              return { data: row, error: null };
            },
          }),
        };
      }
      if (table === 'profiles') {
        return {
          select: () => makeProfileFilter(Array.from(store.profiles.values())),
          update: (patch: any) => ({
            eq: async (_col: string, uid: string) => {
              const prev = store.profiles.get(uid);
              if (prev) {
                store.profiles.set(uid, { ...prev, ...patch });
              }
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

describe('Razorpay Monthly/Yearly Autopay & 7-Day Free Trial Suite', () => {
  it('eligible user gets future start_at (now + 7 days), trial_used becomes true, and client/create never grants Pro', async () => {
    const { store, runner } = createAutopayMockStore();
    const createCalls: any[] = [];
    const nowMs = Date.UTC(2026, 11, 11, 12, 0, 0);

    const mockRazorpay: RazorpayClientLike = {
      subscriptions: {
        create: async (params) => {
          createCalls.push(params);
          return {
            id: 'sub_trial_001',
            plan_id: params.plan_id,
            status: 'created',
            start_at: params.start_at,
            notes: params.notes,
          };
        },
        fetch: async () => null,
        cancel: async () => null,
      },
    };

    const res = await createUserSubscription({
      userId: 'user-trial-1',
      userEmail: 'trial@study.io',
      plan: 'monthly',
      razorpayClient: mockRazorpay,
      adminRunner: runner,
      planIds: { monthly: 'plan_monthly_test', yearly: 'plan_yearly_test' },
      nowMs,
    });

    assert.equal(createCalls.length, 1);
    const expectedStartAt = Math.floor(nowMs / 1000) + TRIAL_DAYS * 86400;
    assert.equal(createCalls[0].plan_id, 'plan_monthly_test');
    assert.equal(createCalls[0].total_count, 120);
    assert.equal(createCalls[0].customer_notify, 1);
    assert.equal(createCalls[0].start_at, expectedStartAt);
    assert.equal(createCalls[0].notes.user_id, 'user-trial-1');
    assert.equal(createCalls[0].notes.plan, 'monthly');

    assert.equal(res.subscriptionId, 'sub_trial_001');
    assert.equal(res.isTrial, true);
    assert.equal(res.status, 'created');
    // Unpaid/abandoned 'created' must NOT burn trial_used or grant Pro
    assert.equal(store.profiles.get('user-trial-1')?.trial_used, false);
    assert.equal(store.profiles.get('user-trial-1')?.is_pro, false);

    // Syncing an unpaid 'created' subscription must ALSO keep trial_used = false
    const { syncSubscriptionRecord } = await import('../src/lib/server/billing');
    const syncCreated = await syncSubscriptionRecord({
      userId: 'user-trial-1',
      subscriptionId: 'sub_trial_001',
      razorpayClient: {
        subscriptions: {
          create: async () => null,
          cancel: async () => null,
          fetch: async () => ({
            id: 'sub_trial_001',
            plan_id: 'plan_monthly_test',
            status: 'created',
            start_at: expectedStartAt,
            paid_count: 0,
            notes: { user_id: 'user-trial-1', plan: 'monthly', trial: 'true' },
          }),
        },
      },
      adminRunner: runner,
    });
    assert.equal(syncCreated.isPremium, false);
    assert.equal(syncCreated.trialUsed, false);
    assert.equal(store.profiles.get('user-trial-1')?.trial_used, false);
  });

  it('refuses a second trial when trial_used is true and returns existing active/trialing subscription instead of creating duplicate', async () => {
    const { store, runner } = createAutopayMockStore();
    const createCalls: any[] = [];
    const nowMs = Date.UTC(2026, 11, 11, 12, 0, 0);

    const mockRazorpay: RazorpayClientLike = {
      subscriptions: {
        create: async (params) => {
          createCalls.push(params);
          return {
            id: `sub_new_${createCalls.length}`,
            plan_id: params.plan_id,
            status: 'created',
            notes: params.notes,
          };
        },
        fetch: async () => null,
        cancel: async () => null,
      },
    };

    // 1. User who already used trial -> no start_at passed (starts immediately), yearly total_count 10
    const repeatRes = await createUserSubscription({
      userId: 'user-repeat-2',
      userEmail: 'repeat@study.io',
      plan: 'yearly',
      razorpayClient: mockRazorpay,
      adminRunner: runner,
      planIds: { monthly: 'plan_monthly_test', yearly: 'plan_yearly_test' },
      nowMs,
    });

    assert.equal(createCalls.length, 1);
    assert.equal(createCalls[0].start_at, undefined);
    assert.equal(createCalls[0].total_count, 10);
    assert.equal(repeatRes.isTrial, false);

    // 2. If user already has an active or trialing subscription -> returns it without creating another
    store.subscriptions.set('user-repeat-2', {
      user_id: 'user-repeat-2',
      provider_subscription_id: 'sub_active_existing',
      razorpay_subscription_id: 'sub_active_existing',
      plan: 'yearly',
      status: 'trialing',
      subscription_status: 'trialing',
      trial_used: true,
      trial_ends_at: new Date(nowMs + 5 * ONE_DAY_MS).toISOString(),
      current_period_end: new Date(nowMs + 5 * ONE_DAY_MS).toISOString(),
      premium_until: new Date(nowMs + 5 * ONE_DAY_MS).toISOString(),
    });

    const existingRes = await createUserSubscription({
      userId: 'user-repeat-2',
      userEmail: 'repeat@study.io',
      plan: 'monthly',
      razorpayClient: mockRazorpay,
      adminRunner: runner,
      planIds: { monthly: 'plan_monthly_test', yearly: 'plan_yearly_test' },
      nowMs,
    });

    assert.equal(createCalls.length, 1, 'Should not call Razorpay create when active/trialing subscription exists');
    assert.equal(existingRes.subscriptionId, 'sub_active_existing');
    assert.equal(existingRes.alreadyExists, true);
  });

  it('activates Pro during trial on subscription.authenticated and extends Pro on first charge (recording payment id)', async () => {
    const { store, runner } = createAutopayMockStore();
    const nowSec = Math.floor(Date.now() / 1000);
    const trialEndSec = nowSec + TRIAL_DAYS * 86400;

    // 1. subscription.authenticated -> Pro granted until trial end, status = 'trialing'
    const authRes = await processRazorpayWebhookEvent({
      eventId: 'evt_sub_auth_1',
      eventType: 'subscription.authenticated',
      adminRunner: runner,
      event: {
        created_at: nowSec,
        payload: {
          subscription: {
            entity: {
              id: 'sub_trial_live_1',
              plan_id: 'plan_monthly_test',
              status: 'authenticated',
              start_at: trialEndSec,
              paid_count: 0,
              notes: { user_id: 'user-trial-1', plan: 'monthly', trial: 'true' },
            },
          },
        },
      },
    });

    assert.equal(authRes.status, 200);
    const subAfterAuth = store.subscriptions.get('user-trial-1');
    const profAfterAuth = store.profiles.get('user-trial-1');
    assert.equal(subAfterAuth.status, 'trialing');
    assert.equal(subAfterAuth.subscription_status, 'trialing');
    assert.equal(subAfterAuth.trial_ends_at, new Date(trialEndSec * 1000).toISOString());
    assert.equal(subAfterAuth.auto_renew, true);
    assert.equal(profAfterAuth.is_pro, true);

    // 2. Duplicate event is ignored idempotently
    const dupAuthRes = await processRazorpayWebhookEvent({
      eventId: 'evt_sub_auth_1',
      eventType: 'subscription.authenticated',
      adminRunner: runner,
      event: { created_at: nowSec, payload: {} },
    });
    assert.equal(dupAuthRes.status, 200);
    assert.equal(dupAuthRes.idempotent, true);

    // 3. First charge after trial -> subscription.charged extends Pro and records payment_id
    const chargeSec = trialEndSec + 10;
    const paidCycleEndSec = chargeSec + 30 * 86400;
    const chargeRes = await processRazorpayWebhookEvent({
      eventId: 'evt_sub_charge_1',
      eventType: 'subscription.charged',
      adminRunner: runner,
      event: {
        created_at: chargeSec,
        payload: {
          subscription: {
            entity: {
              id: 'sub_trial_live_1',
              plan_id: 'plan_monthly_test',
              status: 'active',
              current_end: paidCycleEndSec,
              paid_count: 1,
              notes: { user_id: 'user-trial-1', plan: 'monthly' },
            },
          },
          payment: {
            entity: {
              id: 'pay_first_charge_999',
              subscription_id: 'sub_trial_live_1',
              amount: 9900,
            },
          },
        },
      },
    });

    assert.equal(chargeRes.status, 200);
    const subAfterCharge = store.subscriptions.get('user-trial-1');
    const profAfterCharge = store.profiles.get('user-trial-1');
    assert.equal(subAfterCharge.status, 'active');
    assert.equal(subAfterCharge.last_payment_id, 'pay_first_charge_999');
    assert.equal(subAfterCharge.current_period_end, new Date(paidCycleEndSec * 1000).toISOString());
    assert.equal(profAfterCharge.is_pro, true);
  });

  it('cancels immediately during trial (no charge, Pro ends at trial end) and at cycle end after trial', async () => {
    const { store, runner } = createAutopayMockStore();
    const cancelCalls: Array<{ id: string; atCycleEnd: boolean | number | undefined }> = [];
    const nowMs = Math.floor(Date.now() / 1000) * 1000;
    const trialEndIso = new Date(nowMs + 5 * ONE_DAY_MS).toISOString();

    store.subscriptions.set('user-trial-1', {
      user_id: 'user-trial-1',
      provider: 'razorpay',
      provider_subscription_id: 'sub_cancel_trial_1',
      razorpay_subscription_id: 'sub_cancel_trial_1',
      plan: 'monthly',
      status: 'trialing',
      subscription_status: 'trialing',
      trial_used: true,
      trial_ends_at: trialEndIso,
      current_period_end: trialEndIso,
      premium_until: trialEndIso,
      auto_renew: true,
      cancel_at_cycle_end: false,
      cancel_at_period_end: false,
    });
    store.profiles.set('user-trial-1', {
      ...store.profiles.get('user-trial-1'),
      is_pro: true,
      razorpay_subscription_id: 'sub_cancel_trial_1',
      subscription_status: 'trialing',
      trial_used: true,
      trial_ends_at: trialEndIso,
      auto_renew: true,
    });

    const mockRazorpay: RazorpayClientLike = {
      subscriptions: {
        create: async () => null,
        fetch: async (id) => ({
          id,
          status: id === 'sub_cancel_trial_1' ? 'authenticated' : 'active',
          paid_count: id === 'sub_cancel_trial_1' ? 0 : 1,
          start_at: Math.floor((nowMs + 5 * ONE_DAY_MS) / 1000),
          current_end: id === 'sub_cancel_trial_1' ? null : Math.floor((nowMs + 20 * ONE_DAY_MS) / 1000),
          notes: { user_id: 'user-trial-1', plan: 'monthly' },
        }),
        cancel: async (id, atCycleEnd) => {
          cancelCalls.push({ id, atCycleEnd });
          return {
            id,
            status: atCycleEnd ? 'active' : 'cancelled',
            cancel_at_cycle_end: Boolean(atCycleEnd),
          };
        },
      },
    };

    // 1. Cancel during trial -> must pass false (immediate cancel in Razorpay, no future charge)
    const trialCancelRes = await cancelUserSubscription({
      userId: 'user-trial-1',
      razorpayClient: mockRazorpay,
      adminRunner: runner,
      nowMs,
    });

    assert.equal(trialCancelRes.ok, true);
    assert.equal(trialCancelRes.cancelledDuringTrial, true);
    assert.equal(cancelCalls[0].atCycleEnd, false, 'Trial cancel must cancel immediately in Razorpay');
    assert.equal(store.subscriptions.get('user-trial-1')?.auto_renew, false);
    assert.equal(store.subscriptions.get('user-trial-1')?.cancel_at_period_end, true);
    assert.equal(store.subscriptions.get('user-trial-1')?.premium_until, trialEndIso);
    assert.equal(store.profiles.get('user-trial-1')?.is_pro, true, 'Pro remains active until trial ends');

    // Webhook echo subscription.cancelled after immediate trial cancel must preserve trialEndIso
    const webhookEcho = await processRazorpayWebhookEvent({
      eventId: 'evt_trial_cancel_echo',
      eventType: 'subscription.cancelled',
      adminRunner: runner,
      event: {
        created_at: Math.floor(nowMs / 1000) + 1,
        payload: {
          subscription: {
            entity: {
              id: 'sub_cancel_trial_1',
              status: 'cancelled',
              paid_count: 0,
              start_at: Math.floor((nowMs + 5 * ONE_DAY_MS) / 1000),
              ended_at: Math.floor(nowMs / 1000),
              notes: { user_id: 'user-trial-1', plan: 'monthly', trial: 'true' },
            },
          },
        },
      },
    });
    assert.equal(webhookEcho.status, 200);
    assert.equal(store.subscriptions.get('user-trial-1')?.premium_until, trialEndIso);
    assert.equal(store.profiles.get('user-trial-1')?.is_pro, true);

    // 2. Paid post-trial cancel -> must pass true (cancel at end of cycle)
    const paidEndIso = new Date(nowMs + 20 * ONE_DAY_MS).toISOString();
    store.subscriptions.set('user-repeat-2', {
      user_id: 'user-repeat-2',
      provider: 'razorpay',
      provider_subscription_id: 'sub_paid_2',
      razorpay_subscription_id: 'sub_paid_2',
      plan: 'yearly',
      status: 'active',
      subscription_status: 'active',
      trial_used: true,
      current_period_end: paidEndIso,
      premium_until: paidEndIso,
      auto_renew: true,
      cancel_at_cycle_end: false,
      cancel_at_period_end: false,
    });

    const paidCancelRes = await cancelUserSubscription({
      userId: 'user-repeat-2',
      razorpayClient: mockRazorpay,
      adminRunner: runner,
      nowMs,
    });

    assert.equal(paidCancelRes.ok, true);
    assert.equal(paidCancelRes.cancelledDuringTrial, false);
    assert.equal(cancelCalls[1].atCycleEnd, true, 'Post-trial cancel must cancel at cycle end');
    assert.equal(store.subscriptions.get('user-repeat-2')?.auto_renew, false);
    assert.equal(store.subscriptions.get('user-repeat-2')?.premium_until, paidEndIso);
  });

  it('rejects invalid signatures, keeps Pro until period end on halted, and downgrades after period ends', async () => {
    const { store, runner } = createAutopayMockStore();
    const webhookSecret = 'whsec_test_123';
    const keySecret = 'keysec_test_123';
    const rawBody = JSON.stringify({ event: 'subscription.charged' });
    const goodWebhookSig = crypto.createHmac('sha256', webhookSecret).update(rawBody).digest('hex');

    assert.equal(verifyWebhookSignature(rawBody, goodWebhookSig, webhookSecret), true);
    assert.equal(verifyWebhookSignature(rawBody, 'bad_signature', webhookSecret), false);
    assert.equal(
      verifySubscriptionPaymentSignature({
        paymentId: 'pay_1',
        subscriptionId: 'sub_1',
        signature: 'bad_checkout_sig',
        secret: keySecret,
      }),
      false
    );

    const nowSec = Math.floor(Date.now() / 1000);
    const futurePeriodEndSec = nowSec + 10 * 86400;

    // 1. subscription.halted while paid period is still active -> keep Pro until period end
    const haltedActive = await processRazorpayWebhookEvent({
      eventId: 'evt_halted_future',
      eventType: 'subscription.halted',
      adminRunner: runner,
      event: {
        created_at: nowSec,
        payload: {
          subscription: {
            entity: {
              id: 'sub_halted_1',
              status: 'halted',
              current_end: futurePeriodEndSec,
              notes: { user_id: 'user-trial-1', plan: 'monthly' },
            },
          },
        },
      },
    });
    assert.equal(haltedActive.status, 200);
    assert.equal(store.subscriptions.get('user-trial-1')?.status, 'halted');
    assert.equal(store.subscriptions.get('user-trial-1')?.auto_renew, false);
    assert.equal(store.profiles.get('user-trial-1')?.is_pro, true, 'Must keep Pro until paid period ends');

    // 2. Once period has ended (current_end in the past), halted downgrades user
    const pastPeriodEndSec = nowSec - 3600;
    const haltedExpired = await processRazorpayWebhookEvent({
      eventId: 'evt_halted_expired',
      eventType: 'subscription.halted',
      adminRunner: runner,
      event: {
        created_at: nowSec + 10,
        payload: {
          subscription: {
            entity: {
              id: 'sub_halted_1',
              status: 'halted',
              current_end: pastPeriodEndSec,
              notes: { user_id: 'user-trial-1', plan: 'monthly' },
            },
          },
        },
      },
    });
    assert.equal(haltedExpired.status, 200);
    assert.equal(store.profiles.get('user-trial-1')?.is_pro, false, 'Must downgrade after paid period ends');

    // 3. payment.failed never grants Pro
    const failRes = await processRazorpayWebhookEvent({
      eventId: 'evt_pay_failed_1',
      eventType: 'payment.failed',
      adminRunner: runner,
      event: {
        created_at: nowSec + 20,
        payload: {
          payment: {
            entity: {
              id: 'pay_failed_1',
              subscription_id: 'sub_halted_1',
              email: 'trial@study.io',
              error_description: 'Insufficient funds',
            },
          },
        },
      },
    });
    assert.equal(failRes.status, 200);
    assert.equal(failRes.result, 'payment_failed_recorded');
    assert.equal(store.profiles.get('user-trial-1')?.is_pro, false);
  });

  it('recovers Razorpay subscription on Restore purchase sync when DB row is missing', async () => {
    const { store, runner } = createAutopayMockStore();
    const futureSec = Math.floor(Date.now() / 1000) + 6 * 86400;

    const mockRazorpay: RazorpayClientLike = {
      subscriptions: {
        create: async () => null,
        fetch: async (id) => ({
          id,
          status: 'authenticated',
          start_at: futureSec,
          paid_count: 0,
          notes: { user_id: 'user-trial-1', plan: 'yearly', trial: 'true' },
        }),
        cancel: async () => null,
        all: async () => ({
          items: [
            {
              id: 'sub_restored_trial_1',
              status: 'authenticated',
              start_at: futureSec,
              paid_count: 0,
              notes: { user_id: 'user-trial-1', plan: 'yearly', trial: 'true' },
            },
          ],
        }),
      },
    };

    const recovered = await recoverSubscriptionForUser({
      userId: 'user-trial-1',
      userEmail: 'trial@study.io',
      razorpayClient: mockRazorpay,
      adminRunner: runner,
    });

    assert.ok(recovered);
    assert.equal(recovered.isPremium, true);
    assert.equal(recovered.status, 'trialing');
    assert.equal(recovered.plan, 'yearly');
    assert.equal(store.profiles.get('user-trial-1')?.is_pro, true);
  });

  it('applies and rolls back 20261211_razorpay_autopay_trial migration cleanly in real PostgreSQL (PGlite)', async () => {
    const db = new PGlite();
    try {
      await db.exec(`
        CREATE TABLE IF NOT EXISTS public.profiles (
          id uuid PRIMARY KEY,
          email text,
          is_pro boolean DEFAULT false,
          is_premium boolean DEFAULT false,
          premium_until timestamptz,
          plan text
        );
        CREATE TABLE IF NOT EXISTS public.subscriptions (
          user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
          provider text NOT NULL DEFAULT 'razorpay',
          provider_subscription_id text UNIQUE,
          plan text,
          status text NOT NULL DEFAULT 'none',
          premium_until timestamptz,
          cancel_at_cycle_end boolean NOT NULL DEFAULT false,
          created_at timestamptz NOT NULL DEFAULT now(),
          updated_at timestamptz NOT NULL DEFAULT now()
        );
      `);

      const upSql = fs.readFileSync(
        path.join(process.cwd(), 'supabase/migrations/20261211_razorpay_autopay_trial.sql'),
        'utf8'
      );
      const downSql = fs.readFileSync(
        path.join(process.cwd(), 'supabase/migrations/20261211_razorpay_autopay_trial_down.sql'),
        'utf8'
      );

      await db.exec(upSql);

      const colsRes = await db.query(`
        SELECT column_name
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'profiles'
          AND column_name IN (
            'razorpay_subscription_id',
            'subscription_status',
            'trial_used',
            'trial_ends_at',
            'current_period_end',
            'auto_renew',
            'cancel_at_period_end'
          );
      `);
      assert.equal(colsRes.rows.length, 7);

      await db.exec(downSql);

      const afterDownRes = await db.query(`
        SELECT column_name
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'profiles'
          AND column_name = 'trial_used';
      `);
      assert.equal(afterDownRes.rows.length, 0);
    } finally {
      await db.close();
    }
  });
});
