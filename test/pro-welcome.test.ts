import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import {
  evaluateServerProSnapshot,
  isEligibleForProWelcome,
  detectPaymentReturnUrl,
  formatProReceipt,
  REAL_PRO_PERKS,
} from '../src/lib/proWelcome';

describe('Pro Welcome Flow & Per-Purchase Seen Flag Specification', () => {
  let db: PGlite;
  const freeUserId = 'a0000000-0000-0000-0000-000000000010';
  const legacyProUserId = 'b0000000-0000-0000-0000-000000000020';
  const expiredUserId = 'c0000000-0000-0000-0000-000000000030';

  before(async () => {
    db = new PGlite();

    await db.exec(`
      create schema if not exists auth;

      do $$
      begin
        if not exists (select 1 from pg_roles where rolname = 'authenticated') then
          create role authenticated;
        end if;
      end $$;

      create table if not exists auth.users (
        id uuid primary key,
        email text
      );

      create or replace function auth.uid() returns uuid as $$
      begin
        return current_setting('request.jwt.claim.sub', true)::uuid;
      end;
      $$ language plpgsql stable;

      create table if not exists public.profiles (
        id uuid primary key references auth.users(id) on delete cascade,
        name text,
        username text
      );

      create table if not exists public.subscriptions (
        user_id uuid primary key references auth.users(id) on delete cascade,
        provider text not null default 'razorpay',
        provider_subscription_id text unique,
        plan text check (plan in ('monthly','yearly')),
        status text not null default 'none',
        premium_until timestamptz,
        cancel_at_cycle_end boolean not null default false,
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now()
      );

      insert into auth.users (id, email) values
        ('${freeUserId}', 'free@study.io'),
        ('${legacyProUserId}', 'legacypro@study.io'),
        ('${expiredUserId}', 'expired@study.io');

      insert into public.profiles (id, name, username) values
        ('${freeUserId}', 'Alex', 'alex'),
        ('${legacyProUserId}', 'Jordan', 'jordan'),
        ('${expiredUserId}', 'Sam', 'sam');

      -- Legacy Pro user already active BEFORE migration
      insert into public.subscriptions (user_id, provider, provider_subscription_id, plan, status, premium_until, cancel_at_cycle_end)
      values (
        '${legacyProUserId}',
        'razorpay',
        'sub_legacy_existing_99',
        'yearly',
        'active',
        now() + interval '180 days',
        false
      );

      -- Previously expired user (free now)
      insert into public.subscriptions (user_id, provider, provider_subscription_id, plan, status, premium_until, cancel_at_cycle_end)
      values (
        '${expiredUserId}',
        'razorpay',
        'sub_old_expired_01',
        'monthly',
        'expired',
        now() - interval '15 days',
        false
      );
    `);

    const migrationSql = fs.readFileSync(
      path.join(process.cwd(), 'supabase/migrations/20261205_pro_welcome_seen_for.sql'),
      'utf8'
    );
    await db.exec(migrationSql);
  });

  after(async () => {
    await db.close();
  });

  it('backfills existing active Pro users on migration while leaving free/expired users null', async () => {
    const legacy = await db.query<{ pro_welcome_seen_for: string | null }>(
      'select pro_welcome_seen_for from public.profiles where id = $1',
      [legacyProUserId]
    );
    const free = await db.query<{ pro_welcome_seen_for: string | null }>(
      'select pro_welcome_seen_for from public.profiles where id = $1',
      [freeUserId]
    );
    const expired = await db.query<{ pro_welcome_seen_for: string | null }>(
      'select pro_welcome_seen_for from public.profiles where id = $1',
      [expiredUserId]
    );

    assert.equal(legacy.rows[0].pro_welcome_seen_for, 'sub_legacy_existing_99');
    assert.equal(free.rows[0].pro_welcome_seen_for, null);
    assert.equal(expired.rows[0].pro_welcome_seen_for, null);
  });

  it('rejects claiming before webhook/server confirms active Pro with a real plan', async () => {
    await db.exec(`select set_config('request.jwt.claim.sub', '${freeUserId}', false);`);
    const beforeClaim = await db.query<{ claim_pro_welcome: boolean }>(
      `select public.claim_pro_welcome('pay_unconfirmed_01')`
    );
    assert.equal(beforeClaim.rows[0].claim_pro_welcome, false);

    // Client return URL alone NEVER confirms Pro
    const urlCheck = detectPaymentReturnUrl('?payment=success&razorpay_payment_id=pay_unconfirmed_01', '');
    assert.equal(urlCheck.intent, 'return');

    const snapshot = evaluateServerProSnapshot({
      userId: freeUserId,
      entitlement: { is_premium: false, plan: null, status: 'none', premium_until: null },
      subscription: null,
      profile: { pro_welcome_seen_for: null, name: 'Alex' },
    });
    assert.equal(snapshot.isConfirmedPro, false);
    assert.equal(
      isEligibleForProWelcome({
        snapshot,
        wasAlreadyProBeforeSession: false,
        initiatedCheckoutInSession: true,
        hasPaymentReturnIntent: true,
      }),
      false
    );
  });

  it('allows claiming exactly once per purchase across concurrent devices and reloads', async () => {
    // Webhook lands on server with confirmed active yearly subscription
    await db.query(
      `insert into public.subscriptions (user_id, provider, provider_subscription_id, plan, status, premium_until, cancel_at_cycle_end)
       values ($1, 'razorpay', 'sub_purchase_001', 'yearly', 'active', now() + interval '365 days', false)
       on conflict (user_id) do update set
         provider_subscription_id = excluded.provider_subscription_id,
         plan = excluded.plan,
         status = excluded.status,
         premium_until = excluded.premium_until,
         cancel_at_cycle_end = false`,
      [freeUserId]
    );

    await db.exec(`select set_config('request.jwt.claim.sub', '${freeUserId}', false);`);

    // Simulate Device A and Device B opening success URL at the exact same moment
    const [claimA, claimB] = await Promise.all([
      db.query<{ claim_pro_welcome: boolean }>(`select public.claim_pro_welcome('sub_purchase_001')`),
      db.query<{ claim_pro_welcome: boolean }>(`select public.claim_pro_welcome('sub_purchase_001')`),
    ]);

    const outcomes = [claimA.rows[0].claim_pro_welcome, claimB.rows[0].claim_pro_welcome];
    assert.equal(outcomes.filter(Boolean).length, 1, 'Exactly one concurrent device may claim the welcome');

    // Reload / third attempt on either device returns false
    const reloadClaim = await db.query<{ claim_pro_welcome: boolean }>(
      `select public.claim_pro_welcome('sub_purchase_001')`
    );
    assert.equal(reloadClaim.rows[0].claim_pro_welcome, false);

    // Eligibility check with stored profile flag returns false across reloads
    const profileRow = await db.query<{ pro_welcome_seen_for: string | null }>(
      'select pro_welcome_seen_for from public.profiles where id = $1',
      [freeUserId]
    );
    assert.equal(profileRow.rows[0].pro_welcome_seen_for, 'sub_purchase_001');

    const snapshotAfterReload = evaluateServerProSnapshot({
      userId: freeUserId,
      entitlement: {
        is_premium: true,
        plan: 'yearly',
        status: 'active',
        premium_until: new Date(Date.now() + 86400_000).toISOString(),
        cancel_at_cycle_end: false,
      },
      subscription: {
        provider: 'razorpay',
        provider_subscription_id: 'sub_purchase_001',
        plan: 'yearly',
        status: 'active',
        premium_until: new Date(Date.now() + 86400_000).toISOString(),
        cancel_at_cycle_end: false,
      },
      profile: { pro_welcome_seen_for: profileRow.rows[0].pro_welcome_seen_for, name: 'Alex' },
    });

    assert.equal(
      isEligibleForProWelcome({
        snapshot: snapshotAfterReload,
        wasAlreadyProBeforeSession: false,
        initiatedCheckoutInSession: false,
        hasPaymentReturnIntent: true,
      }),
      false
    );
  });

  it('never shows on renewals or to already-Pro users', async () => {
    // 1. Renewal extends premium_until with the same subscription ID (subscription.charged)
    await db.query(
      `update public.subscriptions
       set premium_until = now() + interval '730 days', updated_at = now()
       where user_id = $1`,
      [freeUserId]
    );

    await db.exec(`select set_config('request.jwt.claim.sub', '${freeUserId}', false);`);
    const renewalClaim = await db.query<{ claim_pro_welcome: boolean }>(
      `select public.claim_pro_welcome('sub_purchase_001')`
    );
    assert.equal(renewalClaim.rows[0].claim_pro_welcome, false);

    // 2. User who was already Pro before session never sees popup even without return param
    const preExistingSnap = evaluateServerProSnapshot({
      userId: legacyProUserId,
      entitlement: {
        is_premium: true,
        plan: 'yearly',
        status: 'active',
        premium_until: new Date(Date.now() + 86400_000).toISOString(),
        cancel_at_cycle_end: false,
      },
      subscription: {
        provider: 'razorpay',
        provider_subscription_id: 'sub_brand_new_unbackfilled',
        plan: 'yearly',
        status: 'active',
        premium_until: new Date(Date.now() + 86400_000).toISOString(),
        cancel_at_cycle_end: false,
      },
      profile: { pro_welcome_seen_for: null, name: 'Jordan' },
    });

    assert.equal(
      isEligibleForProWelcome({
        snapshot: preExistingSnap,
        wasAlreadyProBeforeSession: true,
        initiatedCheckoutInSession: false,
        hasPaymentReturnIntent: false,
      }),
      false
    );
  });

  it('shows again if an expired user genuinely buys a brand-new subscription later', async () => {
    await db.query(
      `update public.subscriptions
       set provider_subscription_id = 'sub_new_after_expiry_02',
           plan = 'monthly',
           status = 'active',
           premium_until = now() + interval '30 days',
           cancel_at_cycle_end = false
       where user_id = $1`,
      [expiredUserId]
    );

    await db.exec(`select set_config('request.jwt.claim.sub', '${expiredUserId}', false);`);
    const newSubClaim = await db.query<{ claim_pro_welcome: boolean }>(
      `select public.claim_pro_welcome('sub_new_after_expiry_02')`
    );
    assert.equal(newSubClaim.rows[0].claim_pro_welcome, true);
  });

  it('never shows for failed, canceled, refunded, halted, expired, or plan-less payments', () => {
    const future = new Date(Date.now() + 86400_000).toISOString();
    const past = new Date(Date.now() - 86400_000).toISOString();

    for (const status of ['failed', 'cancelled', 'canceled', 'refunded', 'halted', 'paused', 'none']) {
      const snap = evaluateServerProSnapshot({
        userId: freeUserId,
        entitlement: { is_premium: true, plan: 'monthly', status, premium_until: future },
        subscription: { provider_subscription_id: `sub_${status}`, plan: 'monthly', status, premium_until: future },
        profile: { pro_welcome_seen_for: null },
      });
      assert.equal(snap.isConfirmedPro, false, `Expected ${status} to not confirm Pro`);
    }

    const cancelAtCycleEndSnap = evaluateServerProSnapshot({
      userId: freeUserId,
      entitlement: { is_premium: true, plan: 'monthly', status: 'active', premium_until: future, cancel_at_cycle_end: true },
      subscription: { provider_subscription_id: 'sub_canceling', plan: 'monthly', status: 'active', premium_until: future, cancel_at_cycle_end: true },
    });
    assert.equal(cancelAtCycleEndSnap.isConfirmedPro, false);

    const expiredSnap = evaluateServerProSnapshot({
      userId: freeUserId,
      entitlement: { is_premium: true, plan: 'yearly', status: 'active', premium_until: past },
      subscription: { provider_subscription_id: 'sub_past', plan: 'yearly', status: 'active', premium_until: past },
    });
    assert.equal(expiredSnap.isConfirmedPro, false);

    const noPlanSnap = evaluateServerProSnapshot({
      userId: freeUserId,
      entitlement: { is_premium: true, plan: null, status: 'active', premium_until: future },
      subscription: { provider_subscription_id: 'sub_noplan', plan: null, status: 'active', premium_until: future },
    });
    assert.equal(noPlanSnap.isConfirmedPro, false);

    assert.equal(detectPaymentReturnUrl('?payment=failed', '').intent, 'failed_or_canceled');
    assert.equal(detectPaymentReturnUrl('?payment=cancelled', '').intent, 'failed_or_canceled');
    assert.equal(detectPaymentReturnUrl('?status=canceled', '').intent, 'failed_or_canceled');
  });

  it('formats real receipt cleanly and hides unavailable pricing/dates without inventing data', () => {
    const withRealPrices = formatProReceipt({
      plan: 'yearly',
      plansData: {
        configured: true,
        yearly: { name: 'study.io Pro Yearly', formattedAmount: '₹999', period: 'yearly' },
      },
      premiumUntil: '2027-12-05T00:00:00Z',
      provider: 'razorpay',
      providerSubscriptionId: 'sub_abc123',
      cancelAtCycleEnd: false,
    });
    assert.ok(withRealPrices.line?.includes('study.io Pro Yearly'));
    assert.ok(withRealPrices.line?.includes('₹999 / yr'));
    assert.ok(withRealPrices.line?.includes('Renews Dec'));

    const manualGrantWithoutPrice = formatProReceipt({
      plan: 'monthly',
      plansData: { configured: false },
      premiumUntil: '2027-01-05T00:00:00Z',
      provider: 'manual',
      providerSubscriptionId: null,
      cancelAtCycleEnd: false,
    });
    assert.equal(manualGrantWithoutPrice.priceText, null);
    assert.ok(manualGrantWithoutPrice.line?.includes('Pro Monthly'));
    assert.ok(manualGrantWithoutPrice.line?.includes('Valid until Jan'));
    assert.ok(REAL_PRO_PERKS.length === 5);
  });

  it('applies down-migration cleanly and re-applies up-migration without error', async () => {
    const downSql = fs.readFileSync(
      path.join(process.cwd(), 'supabase/migrations/20261205_pro_welcome_seen_for_down.sql'),
      'utf8'
    );
    const upSql = fs.readFileSync(
      path.join(process.cwd(), 'supabase/migrations/20261205_pro_welcome_seen_for.sql'),
      'utf8'
    );

    await db.exec(downSql);
    const colCheck = await db.query(
      `select column_name from information_schema.columns
       where table_schema = 'public' and table_name = 'profiles' and column_name = 'pro_welcome_seen_for'`
    );
    assert.equal(colCheck.rows.length, 0);

    await db.exec(upSql);
    const reAdded = await db.query(
      `select column_name from information_schema.columns
       where table_schema = 'public' and table_name = 'profiles' and column_name = 'pro_welcome_seen_for'`
    );
    assert.equal(reAdded.rows.length, 1);
  });
});
