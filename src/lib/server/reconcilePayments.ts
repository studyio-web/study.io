import fs from 'node:fs';
import path from 'node:path';
import { getRazorpayClient } from './razorpay';
import { withSupabaseAdminFallback } from './supabaseAdmin';
import { ONE_DAY_MS, upsertOrderPaymentSubscription } from './billing';

export interface ReconciliationRow {
  user: string;
  paymentId: string;
  amount: string;
  providerStatus: string;
  databaseStatus: string;
  proposedFix: string;
  userId?: string | null;
  plan?: 'monthly' | 'yearly';
  paidAtSeconds?: number;
}

export async function runPaymentReconciliation({
  apply = false,
  backupDir,
  limit = 50,
}: {
  apply?: boolean;
  backupDir?: string;
  limit?: number;
} = {}): Promise<{
  rows: ReconciliationRow[];
  mismatches: ReconciliationRow[];
  appliedCount: number;
  backupFile?: string;
}> {
  const razorpay = getRazorpayClient();

  const paymentsRes = (await razorpay.payments.all({ count: limit })) as {
    items?: Array<{
      id: string;
      order_id?: string;
      amount?: number;
      currency?: string;
      status?: string;
      captured?: boolean;
      email?: string;
      notes?: Record<string, any>;
      created_at?: number;
    }>;
  };

  const payments = (paymentsRes?.items || []).filter(
    (p) => p.status === 'captured' || Boolean(p.captured)
  );

  // Fetch current subscriptions & profiles for comparison
  const [{ data: dbSubs }, { data: dbProfiles }] = await Promise.all([
    withSupabaseAdminFallback(async (client) => {
      const res = await client.from('subscriptions').select('*');
      return { data: res.data || [], error: res.error };
    }),
    withSupabaseAdminFallback(async (client) => {
      const res = await client.from('profiles').select('id, email, username');
      return { data: res.data || [], error: res.error };
    }),
  ]);

  const subByUser = new Map<string, any>();
  for (const s of dbSubs || []) {
    if (s.user_id) subByUser.set(s.user_id, s);
  }

  const profileByEmail = new Map<string, any>();
  const profileById = new Map<string, any>();
  for (const prof of dbProfiles || []) {
    if (prof.id) profileById.set(prof.id, prof);
    if (prof.email) profileByEmail.set(String(prof.email).trim().toLowerCase(), prof);
  }

  const rows: ReconciliationRow[] = [];
  const mismatches: ReconciliationRow[] = [];
  const backupRows: any[] = [];

  for (const p of payments) {
    let notes: Record<string, any> =
      p.notes && typeof p.notes === 'object' ? { ...p.notes } : {};
    if (!notes.user_id && !notes.userId && p.order_id) {
      try {
        const order = (await razorpay.orders.fetch(p.order_id)) as {
          notes?: Record<string, any>;
        };
        if (order?.notes) notes = { ...order.notes, ...notes };
      } catch {}
    }

    const rawUid = String(notes.user_id || notes.userId || '').trim();
    const email = String(p.email || notes.user_email || '').trim().toLowerCase();
    const matchedProfile =
      (rawUid && rawUid !== 'anonymous' ? profileById.get(rawUid) : null) ||
      (email ? profileByEmail.get(email) : null);

    const userId =
      (rawUid && rawUid !== 'anonymous' ? rawUid : null) ||
      matchedProfile?.id ||
      null;

    const amountPaise = Number(p.amount || 0);
    const plan: 'monthly' | 'yearly' =
      notes.plan === 'yearly' || amountPaise >= 90000 ? 'yearly' : 'monthly';
    const days = plan === 'yearly' ? 365 : 30;
    const expectedUntilMs = ((p.created_at || 0) * 1000 || Date.now()) + days * ONE_DAY_MS;
    const isStillValid = expectedUntilMs > Date.now();

    const existingSub = userId ? subByUser.get(userId) : null;
    const dbUntilMs = existingSub?.premium_until
      ? new Date(existingSub.premium_until).getTime()
      : 0;
    const dbActive =
      Boolean(existingSub) &&
      (existingSub.status === 'active' || existingSub.status === 'authenticated') &&
      dbUntilMs > Date.now();

    let proposedFix = 'OK (in sync)';
    let isMismatch = false;

    if (!isStillValid) {
      proposedFix = 'Expired window — no action';
    } else if (!userId) {
      proposedFix = 'ALERT: Unmatched user (manual check)';
      isMismatch = true;
    } else if (!dbActive) {
      proposedFix = `Activate Pro (${plan}) until ${new Date(expectedUntilMs).toISOString().slice(0, 10)}`;
      isMismatch = true;
      if (existingSub) backupRows.push(existingSub);
    }

    const row: ReconciliationRow = {
      user: userId || email || 'unknown',
      paymentId: p.id,
      amount: `₹${(amountPaise / 100).toFixed(0)}`,
      providerStatus: p.status || 'captured',
      databaseStatus: existingSub
        ? `${existingSub.status} (until ${existingSub.premium_until ? String(existingSub.premium_until).slice(0, 10) : 'null'})`
        : 'missing',
      proposedFix,
      userId,
      plan,
      paidAtSeconds: p.created_at,
    };

    rows.push(row);
    if (isMismatch) mismatches.push(row);
  }

  let backupFile: string | undefined;
  let appliedCount = 0;

  if (apply && mismatches.length > 0) {
    const dir = backupDir || path.join(process.cwd(), 'scripts', 'backups');
    fs.mkdirSync(dir, { recursive: true });
    backupFile = path.join(dir, `reconcile-backup-${Date.now()}.json`);
    fs.writeFileSync(backupFile, JSON.stringify({ backedUpAt: new Date().toISOString(), rows: backupRows, mismatches }, null, 2));

    for (const m of mismatches) {
      if (!m.userId || !m.plan) continue;
      await upsertOrderPaymentSubscription({
        userId: m.userId,
        paymentId: m.paymentId,
        plan: m.plan,
        paidAtSeconds: m.paidAtSeconds,
      });
      appliedCount++;
    }
  }

  return { rows, mismatches, appliedCount, backupFile };
}
