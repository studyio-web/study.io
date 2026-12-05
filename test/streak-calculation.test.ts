import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateStreak,
  getEffectiveStreakStudyDates,
  getLastStreakStudyDate,
} from '../src/lib/mockData';

function makeLocalSession(
  year: number,
  monthZeroBased: number,
  day: number,
  hour: number,
  minute: number,
  durationSeconds: number
) {
  const start = new Date(year, monthZeroBased, day, hour, minute, 0, 0);
  const end = new Date(start.getTime() + durationSeconds * 1000);
  return {
    startTime: start.toISOString(),
    endTime: end.toISOString(),
    durationSeconds,
  };
}

describe('Streak Calculation & Late-Night Grace Specification', () => {
  it('preserves multi-day streak when a late-night session starts between 00:00 and 03:59 local time after a prior-day streak (wren case)', () => {
    const sessions = [
      // 10 consecutive days Nov 25 – Dec 4
      ...Array.from({ length: 6 }, (_, i) => makeLocalSession(2026, 10, 25 + i, 20, 0, 1800)),
      ...Array.from({ length: 4 }, (_, i) => makeLocalSession(2026, 11, 1 + i, 21, 0, 2400)),
      // Skipped Dec 5 before midnight; studied at 00:10 AM on Dec 6 (late-night grace)
      makeLocalSession(2026, 11, 6, 0, 10, 366),
    ];

    // Checked shortly after midnight (00:29 AM on Dec 6)
    const shortlyAfterMidnight = new Date(2026, 11, 6, 0, 29, 0, 0);
    assert.equal(calculateStreak(sessions, shortlyAfterMidnight), 11);

    // Checked later the same day (15:00 PM on Dec 6) — still preserves 11
    const laterDec6 = new Date(2026, 11, 6, 15, 0, 0, 0);
    assert.equal(calculateStreak(sessions, laterDec6), 11);

    // Studying again later on Dec 6 evening extends the streak to 12
    const withEveningSession = [...sessions, makeLocalSession(2026, 11, 6, 19, 0, 1800)];
    assert.equal(calculateStreak(withEveningSession, new Date(2026, 11, 6, 20, 0, 0, 0)), 12);
    assert.equal(getLastStreakStudyDate(sessions), '2026-12-05');
    assert.equal(getLastStreakStudyDate(withEveningSession), '2026-12-06');
  });

  it('breaks the streak if a user misses a calendar day and studies at or after 04:00 AM', () => {
    const sessions = [
      makeLocalSession(2026, 11, 3, 20, 0, 1800),
      makeLocalSession(2026, 11, 4, 20, 0, 1800),
      // Missed Dec 5; studied at 04:15 AM on Dec 6 (outside late-night grace)
      makeLocalSession(2026, 11, 6, 4, 15, 1800),
    ];

    assert.equal(calculateStreak(sessions, new Date(2026, 11, 6, 10, 0, 0, 0)), 1);
  });

  it('maintains streak for users who consistently study after midnight every night', () => {
    const sessions = [
      makeLocalSession(2026, 11, 3, 21, 0, 1800),
      makeLocalSession(2026, 11, 4, 21, 0, 1800),
      // Dec 5 night logged at 00:30 AM Dec 6 -> Dec 5 credited
      makeLocalSession(2026, 11, 6, 0, 30, 1800),
      // Dec 6 night logged at 01:15 AM Dec 7 -> Dec 6 credited
      makeLocalSession(2026, 11, 7, 1, 15, 1800),
    ];

    assert.equal(calculateStreak(sessions, new Date(2026, 11, 7, 12, 0, 0, 0)), 4);
  });

  it('keeps D-2 streak alive before 04:00 AM until the late-night grace window expires', () => {
    const sessions = [
      makeLocalSession(2026, 11, 3, 20, 0, 1800),
      makeLocalSession(2026, 11, 4, 20, 0, 1800),
    ];

    // At 01:30 AM on Dec 6, Dec 5 late-night grace is still open
    assert.equal(calculateStreak(sessions, new Date(2026, 11, 6, 1, 30, 0, 0)), 2);
    // At 04:05 AM on Dec 6, grace window has closed -> streak is 0
    assert.equal(calculateStreak(sessions, new Date(2026, 11, 6, 4, 5, 0, 0)), 0);
  });

  it('does not double-credit a single session crossing 04:00 AM (03:50 -> 04:20)', () => {
    const sessions = [
      makeLocalSession(2026, 11, 4, 20, 0, 1800),
      makeLocalSession(2026, 11, 6, 3, 50, 1800), // ends 04:20 AM
    ];

    const dates = getEffectiveStreakStudyDates(sessions);
    assert.deepEqual(Array.from(dates).sort(), ['2026-12-04', '2026-12-05']);
    assert.equal(calculateStreak(sessions, new Date(2026, 11, 6, 12, 0, 0, 0)), 2);
  });

  it('credits a brand-new user studying at 01:00 AM cleanly on their current day', () => {
    const sessions = [
      makeLocalSession(2026, 11, 5, 1, 0, 1200),
      makeLocalSession(2026, 11, 6, 1, 0, 1200),
    ];

    assert.equal(calculateStreak(sessions, new Date(2026, 11, 6, 12, 0, 0, 0)), 2);
  });
});
