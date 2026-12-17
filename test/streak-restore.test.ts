import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateStreak,
  getRestorableStreakInfo,
  getTodayDateString,
  MAX_PRO_STREAK_RESTORES,
} from '../src/lib/mockData';

function makeSessionOnDay(offsetDays: number, now: Date) {
  const dateStr = getTodayDateString(offsetDays, now);
  const start = new Date(`${dateStr}T10:00:00`);
  const end = new Date(`${dateStr}T10:30:00`);
  return {
    id: `sess-${dateStr}`,
    startTime: start.toISOString(),
    endTime: end.toISOString(),
    durationSeconds: 1800,
  };
}

describe('Pro 2 Free Streak Restores', () => {
  const now = new Date('2026-12-17T15:00:00');

  it('allows up to 2 free restores and restores a 1-day missed streak', () => {
    assert.equal(MAX_PRO_STREAK_RESTORES, 2);

    // Studied D-4, D-3, D-2; missed D-1
    const sessions = [
      makeSessionOnDay(-4, now),
      makeSessionOnDay(-3, now),
      makeSessionOnDay(-2, now),
    ];

    assert.equal(calculateStreak(sessions, now), 0);

    const info = getRestorableStreakInfo(sessions, [], now);
    assert.equal(info.canRestore, true);
    assert.equal(info.restoresNeeded, 1);
    assert.equal(info.previousStreak, 3);
    assert.equal(info.restoredStreak, 4);
    assert.deepEqual(info.missedDates, [getTodayDateString(-1, now)]);

    // After restoring D-1
    const restoredStreak = calculateStreak(sessions, now, info.missedDates);
    assert.equal(restoredStreak, 4);

    // No longer restorable once bridged
    const afterInfo = getRestorableStreakInfo(sessions, info.missedDates, now);
    assert.equal(afterInfo.canRestore, false);
  });

  it('restores a 2-day missed streak when 2 restores are available', () => {
    // Studied D-4, D-3; missed D-2 and D-1; studied today D
    const sessions = [
      makeSessionOnDay(-4, now),
      makeSessionOnDay(-3, now),
      makeSessionOnDay(0, now),
    ];

    assert.equal(calculateStreak(sessions, now), 1);

    const info = getRestorableStreakInfo(sessions, [], now);
    assert.equal(info.canRestore, true);
    assert.equal(info.restoresNeeded, 2);
    assert.equal(info.previousStreak, 2);
    assert.equal(info.restoredStreak, 5); // 2 + 2 restored + 1 today

    const restoredStreak = calculateStreak(sessions, now, info.missedDates);
    assert.equal(restoredStreak, 5);
  });

  it('returns canRestore=false when streak is already active', () => {
    const sessions = [makeSessionOnDay(-2, now), makeSessionOnDay(-1, now)];
    const info = getRestorableStreakInfo(sessions, [], now);
    assert.equal(info.canRestore, false);
  });

  it('detects a missed day (D-2) even after already studying on D-1 (Dec 16 missed, Dec 17 studied, checked on Dec 18)', () => {
    const dec18 = new Date('2026-12-18T00:12:00');
    const sessions = [
      makeSessionOnDay(-5, dec18), // Dec 13
      makeSessionOnDay(-4, dec18), // Dec 14
      makeSessionOnDay(-3, dec18), // Dec 15
      // Dec 16 (-2) missed
      makeSessionOnDay(-1, dec18), // Dec 17 studied
    ];

    assert.equal(calculateStreak(sessions, dec18), 1);

    const info = getRestorableStreakInfo(sessions, [], dec18);
    assert.equal(info.canRestore, true);
    assert.equal(info.restoresNeeded, 1);
    assert.equal(info.previousStreak, 3);
    assert.equal(info.restoredStreak, 5); // 3 + 1 (Dec 16) + 1 (Dec 17)
    assert.deepEqual(info.missedDates, [getTodayDateString(-2, dec18)]);

    assert.equal(calculateStreak(sessions, dec18, info.missedDates), 5);
  });
});
