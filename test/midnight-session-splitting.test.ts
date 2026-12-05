import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { splitSessionAtMidnights, deriveSplitSessionId } from '../src/lib/sessionSplitting';
import {
  calculateNonOverlappingSeconds,
  calculateNonOverlappingSecondsInRange,
  expandSessionsByLocalDay,
  splitSessionIntoLocalDaySegments,
} from '../src/lib/nonOverlappingTime';
import { calculateStreak, calculateGoalStreak } from '../src/lib/mockData';
import { getCurrentMonthFocusSeconds } from '../src/lib/ranks';
import { validateAndSaveSession } from '../src/lib/server/sessionValidation';

function localDateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

describe('Cross-Midnight Session Splitting & Day Attribution', () => {
  it('splits 11 PM today -> 2 AM tomorrow into 1 hour today and 2 hours tomorrow', () => {
    const start = new Date(2026, 11, 5, 23, 0, 0, 0); // Dec 5, 2026 23:00 local
    const end = new Date(2026, 11, 6, 2, 0, 0, 0);   // Dec 6, 2026 02:00 local

    const splits = splitSessionAtMidnights(start, end, {
      userId: 'user-1',
      subjectId: 'sub-math',
      subjectName: 'Math',
    });

    assert.equal(splits.length, 2, 'Session crossing one midnight must split into 2 day chunks');
    assert.equal(splits[0].date, '2026-12-05');
    assert.equal(splits[0].durationSeconds, 3600, 'Pre-midnight chunk must be exactly 1 hour (3600s)');
    assert.equal(splits[1].date, '2026-12-06');
    assert.equal(splits[1].durationSeconds, 7200, 'Post-midnight chunk must be exactly 2 hours (7200s)');
    assert.equal(splits[0].endTime, splits[1].startTime, 'Chunks must meet cleanly at exact local midnight');
  });

  it('derives deterministic valid UUIDv4 IDs for multi-day split chunks', () => {
    const base = '123e4567-e89b-42d3-a456-426614174000';
    const id0 = deriveSplitSessionId(base, 0);
    const id1a = deriveSplitSessionId(base, 1);
    const id1b = deriveSplitSessionId(base, 1);
    const id2 = deriveSplitSessionId(base, 2);

    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    assert.equal(id0, base);
    assert.match(id1a, uuidRe);
    assert.match(id2, uuidRe);
    assert.equal(id1a, id1b, 'Derived split IDs must be deterministic across retries');
    assert.notEqual(id0, id1a);
    assert.notEqual(id1a, id2);
  });

  it('splits multi-day continuous sessions across every crossed local midnight without bogus slivers', () => {
    // Spanning Dec 5 23:30 -> Dec 7 00:30 (25 hours)
    const start = new Date(2026, 11, 5, 23, 30, 0, 0);
    const end = new Date(2026, 11, 7, 0, 30, 0, 0);

    const splits = splitSessionAtMidnights(start, end, { userId: 'u1' });
    assert.equal(splits.length, 3);
    assert.deepEqual(
      splits.map((s) => ({ date: s.date, sec: s.durationSeconds })),
      [
        { date: '2026-12-05', sec: 1800 },
        { date: '2026-12-06', sec: 86400 },
        { date: '2026-12-07', sec: 1800 },
      ]
    );

    // Sub-second pre-midnight sliver (23:59:59.700 -> 00:05:00.000) must not emit a 1s fake chunk
    const sliverStart = new Date(2026, 11, 5, 23, 59, 59, 700);
    const sliverEnd = new Date(2026, 11, 6, 0, 5, 0, 0);
    const sliverSplits = splitSessionAtMidnights(sliverStart, sliverEnd, { userId: 'u1' });
    assert.equal(sliverSplits.length, 1);
    assert.equal(sliverSplits[0].date, '2026-12-06');
    assert.equal(sliverSplits[0].durationSeconds, 300);
  });

  it('clips even unsplit legacy DB rows at local midnights for Today/Tomorrow metrics and deduplicates overlaps', () => {
    const day1Start = new Date(2026, 11, 5, 0, 0, 0, 0).getTime();
    const day2Start = new Date(2026, 11, 6, 0, 0, 0, 0).getTime();
    const day3Start = new Date(2026, 11, 7, 0, 0, 0, 0).getTime();

    const unsplitSession = {
      id: 'legacy-1',
      startTime: new Date(2026, 11, 5, 23, 0, 0, 0).toISOString(),
      endTime: new Date(2026, 11, 6, 2, 0, 0, 0).toISOString(),
      durationSeconds: 10800,
    };

    const overlappingSecondDevice = {
      id: 'device-2',
      startTime: new Date(2026, 11, 5, 23, 30, 0, 0).toISOString(),
      endTime: new Date(2026, 11, 6, 0, 30, 0, 0).toISOString(),
      durationSeconds: 3600,
    };

    const day1Sec = calculateNonOverlappingSecondsInRange([unsplitSession, overlappingSecondDevice], day1Start, day2Start);
    const day2Sec = calculateNonOverlappingSecondsInRange([unsplitSession, overlappingSecondDevice], day2Start, day3Start);
    const expanded = expandSessionsByLocalDay([unsplitSession]);

    assert.equal(day1Sec, 3600, 'Day 1 must receive exactly 1 hour (3600s) even with unsplit row + overlap');
    assert.equal(day2Sec, 7200, 'Day 2 must receive exactly 2 hours (7200s) even with unsplit row + overlap');
    assert.equal(calculateNonOverlappingSeconds([unsplitSession, overlappingSecondDevice]), 10800);
    assert.equal(expanded.length, 2);
    assert.equal(expanded[0].dateKey, '2026-12-05');
    assert.equal(expanded[0].durationSeconds, 3600);
    assert.equal(expanded[1].dateKey, '2026-12-06');
    assert.equal(expanded[1].durationSeconds, 7200);
  });

  it('does not leak a session ending at exact midnight 00:00:00 into the next day', () => {
    const day1Chunk = {
      startTime: new Date(2026, 11, 5, 23, 0, 0, 0).toISOString(),
      endTime: new Date(2026, 11, 6, 0, 0, 0, 0).toISOString(),
      durationSeconds: 3600,
    };
    const segments = splitSessionIntoLocalDaySegments(day1Chunk);
    assert.equal(segments.length, 1);
    assert.equal(segments[0].dateKey, '2026-12-05');
    assert.equal(
      calculateNonOverlappingSecondsInRange(
        [day1Chunk],
        new Date(2026, 11, 6, 0, 0, 0, 0).getTime(),
        new Date(2026, 11, 7, 0, 0, 0, 0).getTime()
      ),
      0
    );
  });

  it('credits both days for active streak & goal streak only when each day actually meets criteria', () => {
    const now = new Date();
    const today2am = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 2, 0, 0, 0);
    const yesterday11pm = new Date(today2am.getTime() - 3 * 3600 * 1000);

    // 1h yesterday (23:00-00:00) + 2h today (00:00-02:00)
    const crossMidnightSession = {
      startTime: yesterday11pm.toISOString(),
      endTime: today2am.toISOString(),
      durationSeconds: 10800,
    };

    assert.equal(calculateStreak([crossMidnightSession]), 2, 'Both yesterday and today must count as active study days');
    // Daily goal = 1.5h (5400s): today has 2h (met), yesterday has only 1h (not met -> goal streak is 1, not 2!)
    assert.equal(calculateGoalStreak([crossMidnightSession], 5400), 1);
    // Daily goal = 1h (3600s): yesterday 1h + today 2h both met -> goal streak is 2!
    assert.equal(calculateGoalStreak([crossMidnightSession], 3600), 2);
  });

  it('clips cross-month sessions cleanly at UTC month boundaries for Season RP', () => {
    const start = new Date(Date.UTC(2026, 2, 31, 23, 0, 0, 0)); // Mar 31 23:00 UTC
    const end = new Date(Date.UTC(2026, 3, 1, 2, 0, 0, 0));   // Apr 1 02:00 UTC
    const unsplit = {
      started_at: start.toISOString(),
      ended_at: end.toISOString(),
      duration_seconds: 10800,
    };

    assert.equal(getCurrentMonthFocusSeconds([unsplit], new Date(Date.UTC(2026, 2, 15))), 3600);
    assert.equal(getCurrentMonthFocusSeconds([unsplit], new Date(Date.UTC(2026, 3, 15))), 7200);
  });

  it('allows sequential validateAndSaveSession inserts of contiguous midnight-split chunks without self-overlap or duplicate discard', async () => {
    const storedRows: any[] = [];
    const baseClientId = '123e4567-e89b-42d3-a456-426614174000';
    const user = { id: 'a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d' };

    const mockClient: any = {
      from: (table: string) => {
        if (table === 'study_sessions') {
          let filters: Array<(row: any) => boolean> = [];
          const q: any = {
            select: () => q,
            eq: (col: string, val: any) => {
              filters.push((r) => r[col] === val);
              return q;
            },
            gte: (col: string, val: string) => {
              filters.push((r) => new Date(r[col]).getTime() >= new Date(val).getTime());
              return q;
            },
            lt: (col: string, val: string) => {
              filters.push((r) => new Date(r[col]).getTime() < new Date(val).getTime());
              return q;
            },
            gt: (col: string, val: string) => {
              filters.push((r) => new Date(r[col]).getTime() > new Date(val).getTime());
              return q;
            },
            maybeSingle: async () => ({
              data: storedRows.find((r) => filters.every((fn) => fn(r))) || null,
              error: null,
            }),
            then: (resolve: any) =>
              resolve({ data: storedRows.filter((r) => filters.every((fn) => fn(r))), error: null }),
            insert: (rows: any[]) => ({
              select: async () => {
                const inserted = rows.map((r, i) => ({
                  id: `db-row-${storedRows.length + i + 1}`,
                  ...r,
                }));
                storedRows.push(...inserted);
                return { data: inserted, error: null };
              },
            }),
          };
          return q;
        }
        if (table === 'active_sessions') {
          const aq: any = {
            select: () => aq,
            eq: () => aq,
            not: () => aq,
            lt: () => aq,
            maybeSingle: async () => ({ data: null, error: null }),
            update: () => ({ eq: async () => ({ data: null, error: null }) }),
          };
          return aq;
        }
        return {};
      },
    };

    const endMs = Math.floor(Date.now() / 1000) * 1000;
    const endDate = new Date(endMs);
    const midnightBetween = new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate(), 0, 0, 0, 0);
    // Ensure a valid past 11 PM -> +3h span in the past (use yesterday 23:00 -> yesterday+1 02:00 if endDate >= 02:00, else 2 days ago)
    const refDay = endDate.getHours() >= 2 ? new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate() - 1) : new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate() - 2);
    const sStart = new Date(refDay.getFullYear(), refDay.getMonth(), refDay.getDate(), 23, 0, 0, 0);
    const sEnd = new Date(refDay.getFullYear(), refDay.getMonth(), refDay.getDate() + 1, 2, 0, 0, 0);

    const chunks = splitSessionAtMidnights(sStart, sEnd, { userId: user.id });
    assert.equal(chunks.length, 2);

    const res1 = await validateAndSaveSession(mockClient, user, {
      started_at: chunks[0].startTime,
      ended_at: chunks[0].endTime,
      mode: 'stopwatch',
      client_session_id: deriveSplitSessionId(baseClientId, 0),
    });
    const res2 = await validateAndSaveSession(mockClient, user, {
      started_at: chunks[1].startTime,
      ended_at: chunks[1].endTime,
      mode: 'stopwatch',
      client_session_id: deriveSplitSessionId(baseClientId, 1),
    });

    assert.equal(res1.success, true);
    assert.equal(res1.calculatedSeconds, 3600);
    assert.equal(res2.success, true);
    assert.equal(res2.calculatedSeconds, 7200);
    assert.equal(storedRows.length, 2);
    assert.notEqual(res1.isDuplicate, true);
    assert.notEqual(res2.isDuplicate, true);
    assert.notEqual(res2.discarded, true);
    assert.equal(localDateKey(new Date(storedRows[0].started_at)), chunks[0].date);
    assert.equal(localDateKey(new Date(storedRows[1].started_at)), chunks[1].date);
  });
});
