import './setup';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { validateAndSaveSession } from '../src/lib/server/sessionValidation';

/**
 * Simulates a production Supabase database that only has legacy columns on study_sessions
 * (no session_id, no credited_seconds, no raw_seconds, no overlap_adjusted)
 * and throws PostgREST 42703 when those missing columns are queried or inserted.
 */
function createLegacySchemaMockDb(options?: {
  activeSessionRow?: { started_at: string; device_id: string; session_id?: string | null } | null;
  omitActiveSessionIdColumn?: boolean;
}) {
  const rows: any[] = [];
  const legacyAllowedCols = new Set([
    'id',
    'user_id',
    'subject_id',
    'duration_seconds',
    'started_at',
    'ended_at',
    'notes',
    'mode',
    'created_at',
    'client_session_id',
  ]);

  return {
    rows,
    from(table: string) {
      if (table === 'study_sessions') {
        return {
          select(cols: string) {
            const requestedCols = cols
              .split(',')
              .map((c) => c.trim())
              .filter(Boolean);
            const missingCols = requestedCols.filter(
              (c) => c !== '*' && !legacyAllowedCols.has(c)
            );

            const filters: Record<string, any> = {};
            const ltFilters: Record<string, string> = {};
            const gtFilters: Record<string, string> = {};
            const gteFilters: Record<string, string> = {};

            const execute = () => {
              if (missingCols.length > 0) {
                return {
                  data: null,
                  error: {
                    code: '42703',
                    message: `column study_sessions.${missingCols[0]} does not exist`,
                  },
                };
              }
              const matched = rows.filter((r) => {
                for (const [k, v] of Object.entries(filters)) {
                  if (r[k] !== v) return false;
                }
                for (const [k, v] of Object.entries(ltFilters)) {
                  if (!(new Date(r[k]).getTime() < new Date(v).getTime())) return false;
                }
                for (const [k, v] of Object.entries(gtFilters)) {
                  if (!(new Date(r[k]).getTime() > new Date(v).getTime())) return false;
                }
                for (const [k, v] of Object.entries(gteFilters)) {
                  if (!(new Date(r[k]).getTime() >= new Date(v).getTime())) return false;
                }
                return true;
              });
              return { data: matched, error: null };
            };

            const builder: any = {
              eq(col: string, val: any) {
                filters[col] = val;
                return builder;
              },
              lt(col: string, val: string) {
                ltFilters[col] = val;
                return builder;
              },
              gt(col: string, val: string) {
                gtFilters[col] = val;
                return builder;
              },
              gte(col: string, val: string) {
                gteFilters[col] = val;
                return builder;
              },
              maybeSingle: async () => {
                const res = execute();
                if (res.error) return res;
                return { data: res.data?.[0] || null, error: null };
              },
              then(resolve: any, reject?: any) {
                return Promise.resolve(execute()).then(resolve, reject);
              },
            };
            return builder;
          },
          insert(insertRows: any[]) {
            const payload = insertRows[0];
            const badCol = Object.keys(payload).find((k) => !legacyAllowedCols.has(k));
            return {
              select: async () => {
                if (badCol) {
                  return {
                    data: null,
                    error: {
                      code: '42703',
                      message: `column "${badCol}" of relation "study_sessions" does not exist`,
                    },
                  };
                }
                if (
                  payload.client_session_id &&
                  rows.some((r) => r.client_session_id === payload.client_session_id)
                ) {
                  return {
                    data: null,
                    error: { code: '23505', message: 'duplicate key value violates unique constraint' },
                  };
                }
                const saved = { id: `row-${rows.length + 1}`, ...payload };
                rows.push(saved);
                return { data: [saved], error: null };
              },
            };
          },
        };
      }

      if (table === 'active_sessions') {
        return {
          select(cols: string) {
            const builder: any = {
              eq: () => builder,
              not: () => builder,
              lt: () => builder,
              maybeSingle: async () => {
                if (
                  options?.omitActiveSessionIdColumn &&
                  cols.includes('session_id')
                ) {
                  return {
                    data: null,
                    error: {
                      code: '42703',
                      message: 'column active_sessions.session_id does not exist',
                    },
                  };
                }
                if (!options?.activeSessionRow) {
                  return { data: null, error: null };
                }
                return { data: options.activeSessionRow, error: null };
              },
            };
            return builder;
          },
          update: () => ({ eq: async () => ({ data: null, error: null }) }),
        };
      }

      return {};
    },
  };
}

describe('Pomodoro duplicate save & legacy Supabase schema resilience', () => {
  const user = { id: '74d953a5-27b1-40b4-8edd-1407829045aa' };

  it('stores only one 25-min Pomodoro session on legacy DB schema even with repeated clicks (same ID and shifted-time new ID)', async () => {
    const db = createLegacySchemaMockDb();
    const now = Date.now();
    const endedAt1 = new Date(now - 60 * 1000).toISOString();
    const startedAt1 = new Date(now - 60 * 1000 - 1500 * 1000).toISOString();
    const firstClientId = '11111111-1111-4111-8111-111111111111';

    // 1. Initial Stop & Save succeeds with full 1500s despite missing session_id/credited_seconds columns
    const res1 = await validateAndSaveSession(db as any, user, {
      started_at: startedAt1,
      ended_at: endedAt1,
      mode: 'pomodoro',
      planned_duration_seconds: 1500,
      client_session_id: firstClientId,
    });

    assert.equal(res1.success, true);
    assert.equal(res1.calculatedSeconds, 1500);
    assert.equal(res1.discarded, undefined);
    assert.equal(db.rows.length, 1);
    assert.equal(db.rows[0].client_session_id, firstClientId);

    // 2. Rapid duplicate click with the same client_session_id -> idempotently blocked
    const res2 = await validateAndSaveSession(db as any, user, {
      started_at: startedAt1,
      ended_at: endedAt1,
      mode: 'pomodoro',
      planned_duration_seconds: 1500,
      client_session_id: firstClientId,
    });

    assert.equal(res2.success, true);
    assert.equal(res2.isDuplicate, true);
    assert.equal(db.rows.length, 1);

    // 3. Delayed repeat click 25s later WITH a brand-new client_session_id (like an unpatched client sliding started_at)
    const endedAt3 = new Date(now - 35 * 1000).toISOString();
    const startedAt3 = new Date(now - 35 * 1000 - 1500 * 1000).toISOString();
    const res3 = await validateAndSaveSession(db as any, user, {
      started_at: startedAt3,
      ended_at: endedAt3,
      mode: 'pomodoro',
      planned_duration_seconds: 1500,
      client_session_id: '22222222-2222-4222-8222-222222222222',
    });

    assert.equal(res3.success, true);
    assert.equal(res3.discarded, true, 'Delayed repeat click with >=90% overlap and <60s sliver must be discarded');
    assert.equal(res3.calculatedSeconds, 0);
    assert.equal(db.rows.length, 1, 'Only one Pomodoro session must be stored in study_sessions');
  });

  it('does not self-discard a legitimate session when active_sessions still holds this same running session', async () => {
    const now = Date.now();
    const sessUuid = '33333333-3333-4333-8333-333333333333';
    const startedAt = new Date(now - 1500 * 1000).toISOString();
    const endedAt = new Date(now).toISOString();

    const db = createLegacySchemaMockDb({
      omitActiveSessionIdColumn: true,
      activeSessionRow: {
        started_at: startedAt,
        device_id: `dev-abc#sess:${sessUuid}`,
      },
    });

    const res = await validateAndSaveSession(db as any, user, {
      started_at: startedAt,
      ended_at: endedAt,
      mode: 'pomodoro',
      planned_duration_seconds: 1500,
      client_session_id: sessUuid,
    });

    assert.equal(res.success, true);
    assert.equal(res.discarded, undefined);
    assert.equal(res.calculatedSeconds, 1500);
    assert.equal(db.rows.length, 1);
  });

  it('still enforces overlap against active_sessions belonging to a different device/session ID', async () => {
    const now = Date.now();
    const startedAt = new Date(now - 1500 * 1000).toISOString();
    const endedAt = new Date(now).toISOString();

    const db = createLegacySchemaMockDb({
      activeSessionRow: {
        started_at: startedAt,
        device_id: 'other-phone#sess:44444444-4444-4444-8444-444444444444',
        session_id: '44444444-4444-4444-8444-444444444444',
      },
    });

    const res = await validateAndSaveSession(db as any, user, {
      started_at: startedAt,
      ended_at: endedAt,
      mode: 'pomodoro',
      planned_duration_seconds: 1500,
      client_session_id: '55555555-5555-4555-8555-555555555555',
    });

    assert.equal(res.success, true);
    assert.equal(res.discarded, true);
    assert.equal(res.calculatedSeconds, 0);
    assert.equal(db.rows.length, 0);
  });

  it('calls persistCompletedSession before recordLocalStop in saveAndStartBreak and skipPomodoroBreak', () => {
    const src = fs.readFileSync(path.resolve(process.cwd(), 'src/context/StudyContext.tsx'), 'utf8');
    const saveBreakSection = src.slice(
      src.indexOf('const saveAndStartBreak = useCallback'),
      src.indexOf('const skipPomodoroBreak = useCallback')
    );
    const skipBreakSection = src.slice(
      src.indexOf('const skipPomodoroBreak = useCallback'),
      src.indexOf('const startPomodoroBreak = useCallback')
    );

    assert.ok(saveBreakSection.includes('await persistCompletedSession(secondsToSave)'));
    assert.ok(saveBreakSection.includes('recordLocalStop(prevWorkSessionId)'));
    assert.ok(
      saveBreakSection.indexOf('await persistCompletedSession(secondsToSave)') <
        saveBreakSection.indexOf('recordLocalStop(prevWorkSessionId)'),
      'saveAndStartBreak must persist session & open RankSettlementModal before recording local stop'
    );

    assert.ok(skipBreakSection.includes('await persistCompletedSession(secondsToSave)'));
    assert.ok(skipBreakSection.includes('recordLocalStop(prevWorkSessionId)'));
    assert.ok(
      skipBreakSection.indexOf('await persistCompletedSession(secondsToSave)') <
        skipBreakSection.indexOf('recordLocalStop(prevWorkSessionId)'),
      'skipPomodoroBreak must persist session & open RankSettlementModal before recording local stop'
    );
  });
});
