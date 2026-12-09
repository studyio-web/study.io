import fs from 'node:fs';
import path from 'node:path';
import { runPaymentReconciliation } from '../src/lib/server/reconcilePayments';

// Load .env.local / .env when run directly via tsx CLI
for (const envFile of ['.env.local', '.env']) {
  const full = path.join(process.cwd(), envFile);
  if (!fs.existsSync(full)) continue;
  for (const line of fs.readFileSync(full, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const k = trimmed.slice(0, eq).trim();
    const v = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    if (!process.env[k]) process.env[k] = v;
  }
}

async function main() {
  const apply = process.argv.includes('--apply');
  console.log(`[reconcile-payments] Running in ${apply ? 'APPLY' : 'DRY-RUN'} mode...`);

  const { rows, mismatches, appliedCount, backupFile } = await runPaymentReconciliation({
    apply,
  });

  if (rows.length === 0) {
    console.log('No captured Razorpay payments found in recent history.');
    return;
  }

  console.table(
    rows.map((r) => ({
      User: r.user,
      'Payment ID': r.paymentId,
      Amount: r.amount,
      'Provider Status': r.providerStatus,
      'Database Status': r.databaseStatus,
      'Proposed Fix': r.proposedFix,
    }))
  );

  console.log(`Total checked: ${rows.length} | Mismatches: ${mismatches.length}`);
  if (apply) {
    console.log(`Backup written to: ${backupFile || 'N/A'}`);
    console.log(`Applied fixes: ${appliedCount}`);
  } else if (mismatches.length > 0) {
    console.log('Dry-run complete. Re-run with --apply to write backups and apply fixes.');
  }
}

main().catch((err) => {
  console.error('[reconcile-payments] Fatal error:', err?.message || err);
  process.exit(1);
});
