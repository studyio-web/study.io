import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateNonOverlappingSeconds,
  expandSessionsWithLateNightGrace,
} from '../src/lib/nonOverlappingTime';
import { buildClientWeeklyReport } from '../src/lib/weeklyReport';
import { StudySession, Subject } from '../src/types';

function makeLocalSession(
  id: string,
  year: number,
  monthZeroBased: number,
  day: number,
  hour: number,
  minute: number,
  durationSeconds: number,
  subjectId = 'sub-main',
  subjectName = 'Physics'
): StudySession {
  const start = new Date(year, monthZeroBased, day, hour, minute, 0, 0);
  const end = new Date(start.getTime() + durationSeconds * 1000);
  return {
    id,
    userId: 'user-wren',
    userName: 'wren',
    subjectId,
    subjectName,
    subjectColor: '#10B981',
    startTime: start.toISOString(),
    endTime: end.toISOString(),
    durationSeconds,
    notes: '',
    mode: 'stopwatch',
    createdAt: end.toISOString(),
  };
}

describe('Late-Night Grace Stats Attribution & Weekly Report Reconciliation', () => {
  it('credits late-night grace sessions (00:00–03:59) to yesterday in stats when yesterday had no pre-midnight sessions and D-2 was active (wren case)', () => {
    const sessions: StudySession[] = [
      // Active streak days Mon Nov 30 – Fri Dec 4
      makeLocalSession('s-nov30', 2026, 10, 30, 19, 0, 4944),
      makeLocalSession('s-dec1', 2026, 11, 1, 19, 0, 8583),
      makeLocalSession('s-dec2', 2026, 11, 2, 19, 0, 9524),
      makeLocalSession('s-dec3', 2026, 11, 3, 19, 0, 11663),
      makeLocalSession('s-dec4', 2026, 11, 4, 16, 0, 10865),
      // Dec 5 had no pre-midnight session; studied Dec 6 00:10, 01:00, 01:42 (total 1013s = 16m 53s)
      makeLocalSession('s-dec6-grace-1', 2026, 11, 6, 0, 10, 366),
      makeLocalSession('s-dec6-grace-2', 2026, 11, 6, 1, 0, 646),
      makeLocalSession('s-dec6-grace-3', 2026, 11, 6, 1, 42, 1),
      // Later on Dec 6 daytime/evening (total 7759s = 2h 09m 19s)
      makeLocalSession('s-dec6-day-1', 2026, 11, 6, 11, 4, 2762),
      makeLocalSession('s-dec6-day-2', 2026, 11, 6, 14, 25, 1),
      makeLocalSession('s-dec6-day-3', 2026, 11, 6, 18, 54, 1041),
      makeLocalSession('s-dec6-day-4', 2026, 11, 6, 22, 48, 3955),
    ];

    const segs = expandSessionsWithLateNightGrace(sessions);
    const byDate: Record<string, typeof segs> = {};
    for (const seg of segs) {
      if (!byDate[seg.dateKey]) byDate[seg.dateKey] = [];
      byDate[seg.dateKey].push(seg);
    }

    assert.equal(calculateNonOverlappingSeconds(byDate['2026-12-04'] || []), 10865);
    assert.equal(
      calculateNonOverlappingSeconds(byDate['2026-12-05'] || []),
      1013,
      'Dec 5 must show the 1013s (16m 53s) late-night study block bridged from Dec 6 00:10–01:42 AM'
    );
    assert.equal(
      calculateNonOverlappingSeconds(byDate['2026-12-06'] || []),
      7759,
      'Dec 6 keeps its daytime/evening sessions (7759s) without double-counting the bridged grace block'
    );

    const subjects: Subject[] = [
      { id: 'sub-main', name: 'Physics', color: '#10B981', createdAt: '2026-11-01T00:00:00Z' },
    ];
    const weekly = buildClientWeeklyReport(sessions, subjects, new Date(2026, 11, 6, 23, 57, 0, 0));
    assert.deepEqual(weekly.this_week_by_day, [4944, 8583, 9524, 11663, 10865, 1013, 7759]);
    assert.equal(weekly.this_week_active_days, 7);
    assert.equal(weekly.this_week_seconds, 4944 + 8583 + 9524 + 11663 + 10865 + 1013 + 7759);
  });

  it('keeps cross-midnight sessions (23:00 -> 02:00) split onto their respective calendar days', () => {
    const start = new Date(2026, 11, 5, 23, 0, 0, 0);
    const end = new Date(2026, 11, 6, 2, 0, 0, 0);
    const session: StudySession = {
      id: 'cross-mid',
      userId: 'u1',
      userName: 'Tester',
      subjectId: 'sub-1',
      subjectName: 'Math',
      subjectColor: '#10B981',
      startTime: start.toISOString(),
      endTime: end.toISOString(),
      durationSeconds: 10800,
      mode: 'stopwatch',
      createdAt: end.toISOString(),
    };

    const segs = expandSessionsWithLateNightGrace([session]);
    const dec5 = segs.filter((s) => s.dateKey === '2026-12-05');
    const dec6 = segs.filter((s) => s.dateKey === '2026-12-06');
    assert.equal(calculateNonOverlappingSeconds(dec5), 3600);
    assert.equal(calculateNonOverlappingSeconds(dec6), 7200);
  });

  it('does not bridge 04:15 AM sessions or first-time sessions without an active D-2 day', () => {
    const outsideGrace = [
      makeLocalSession('d4', 2026, 11, 4, 20, 0, 1800),
      makeLocalSession('d6-early', 2026, 11, 6, 4, 15, 1200),
    ];
    const segs1 = expandSessionsWithLateNightGrace(outsideGrace);
    assert.equal(segs1.filter((s) => s.dateKey === '2026-12-05').length, 0);
    assert.equal(
      calculateNonOverlappingSeconds(segs1.filter((s) => s.dateKey === '2026-12-06')),
      1200
    );

    const noPriorD2 = [makeLocalSession('first', 2026, 11, 6, 1, 0, 900)];
    const segs2 = expandSessionsWithLateNightGrace(noPriorD2);
    assert.equal(segs2.filter((s) => s.dateKey === '2026-12-05').length, 0);
    assert.equal(
      calculateNonOverlappingSeconds(segs2.filter((s) => s.dateKey === '2026-12-06')),
      900
    );
  });

  it('deduplicates overlapping bridged grace sessions so multi-device intervals never double count', () => {
    const sessions = [
      makeLocalSession('d4', 2026, 11, 4, 20, 0, 1800),
      makeLocalSession('g1', 2026, 11, 6, 0, 10, 1200), // 00:10 - 00:30
      makeLocalSession('g2', 2026, 11, 6, 0, 20, 1200), // 00:20 - 00:40 (overlaps 10m)
    ];

    const segs = expandSessionsWithLateNightGrace(sessions);
    const dec5 = segs.filter((s) => s.dateKey === '2026-12-05');
    assert.equal(calculateNonOverlappingSeconds(dec5), 1800);
  });
});
