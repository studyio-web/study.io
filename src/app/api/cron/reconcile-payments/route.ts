import 'server-only';
import { NextRequest, NextResponse } from 'next/server';
import { runPaymentReconciliation } from '@/lib/server/reconcilePayments';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Daily scheduled reconciliation job (dry-run reporting by default).
 * Logs mismatches at error level so alerts fire cleanly.
 */
export async function GET(req: NextRequest) {
  const authHeader = req.headers.get('authorization');
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret && authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { rows, mismatches } = await runPaymentReconciliation({ apply: false });
    if (mismatches.length > 0) {
      console.error('[cron/reconcile-payments] Payment-to-Pro mismatches detected:', mismatches);
    }
    return NextResponse.json({
      success: true,
      checked: rows.length,
      mismatchCount: mismatches.length,
      mismatches,
    });
  } catch (err: any) {
    console.error('[cron/reconcile-payments] Failed:', err?.message || err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Reconciliation error' },
      { status: 500 }
    );
  }
}
