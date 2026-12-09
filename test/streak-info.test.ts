import test from 'node:test';
import assert from 'node:assert/strict';
import { buildStreakPopupCopy, buildCurrentWeekStrip, STREAK_RULES } from '../src/lib/streakInfo';
import { getTodayDateString } from '../src/lib/mockData';

test('Streak Info Popup Copy & Rules Specification', async (t) => {
  await t.test('streak 0 shows inactive state, prompt to start today, and Start a session CTA', () => {
    const copy = buildStreakPopupCopy({ streak: 0, isTodayCounted: false });
    assert.equal(copy.streak, 0);
    assert.equal(copy.isActive, false);
    assert.equal(copy.isTodayCounted, false);
    assert.equal(copy.statusLine, 'Start a session today to keep your streak.');
    assert.equal(copy.showStartButton, true);
    assert.equal(copy.rules.length, 3);
    assert.deepEqual(
      copy.rules.map((r) => r.title),
      ['One session a day', 'Local midnight reset', 'Miss a day, start over']
    );
  });

  await t.test('today counted shows safe message and hides Start a session CTA', () => {
    for (const n of [1, 7, 30]) {
      const copy = buildStreakPopupCopy({ streak: n, isTodayCounted: true });
      assert.equal(copy.streak, n);
      assert.equal(copy.isActive, true);
      assert.equal(copy.isTodayCounted, true);
      assert.equal(copy.statusLine, "You're safe for today. Come back tomorrow.");
      assert.equal(copy.showStartButton, false);
    }
  });

  await t.test('active streak with today not yet counted shows keep-streak prompt and Start CTA', () => {
    const copy = buildStreakPopupCopy({ streak: 7, isTodayCounted: false });
    assert.equal(copy.streak, 7);
    assert.equal(copy.isActive, true);
    assert.equal(copy.statusLine, 'Start a session today to keep your streak.');
    assert.equal(copy.showStartButton, true);
  });

  await t.test('rules strictly match codebase behavior (no invented freezes or milestones)', () => {
    const text = STREAK_RULES.map((r) => `${r.title} ${r.description}`).join(' ');
    assert.equal(/freeze/i.test(text), false);
    assert.equal(/milestone/i.test(text), false);
    assert.equal(/4:00 AM/i.test(text), true);
  });

  await t.test('buildCurrentWeekStrip marks counted days, today, and future days accurately', () => {
    // Wednesday 2026-12-09 at 14:00 local
    const wed = new Date(2026, 11, 9, 14, 0, 0);
    const monKey = getTodayDateString(-2, wed);
    const tueKey = getTodayDateString(-1, wed);
    const wedKey = getTodayDateString(0, wed);
    const thuKey = getTodayDateString(1, wed);

    const sessions = [
      {
        id: 's1',
        userId: 'u1',
        subjectId: 'sub1',
        startTime: new Date(2026, 11, 7, 10, 0, 0).toISOString(),
        endTime: new Date(2026, 11, 7, 10, 30, 0).toISOString(),
        durationSeconds: 1800,
      },
      {
        id: 's2',
        userId: 'u1',
        subjectId: 'sub1',
        startTime: new Date(2026, 11, 8, 11, 0, 0).toISOString(),
        endTime: new Date(2026, 11, 8, 11, 25, 0).toISOString(),
        durationSeconds: 1500,
      },
    ];

    const strip = buildCurrentWeekStrip(sessions, wed);
    assert.equal(strip.length, 7);
    assert.deepEqual(
      strip.map((d) => d.label),
      ['M', 'T', 'W', 'T', 'F', 'S', 'S']
    );

    const mon = strip.find((d) => d.dateKey === monKey)!;
    const tue = strip.find((d) => d.dateKey === tueKey)!;
    const today = strip.find((d) => d.dateKey === wedKey)!;
    const thu = strip.find((d) => d.dateKey === thuKey)!;

    assert.equal(mon.isCounted, true);
    assert.equal(tue.isCounted, true);
    assert.equal(today.isToday, true);
    assert.equal(today.isCounted, false);
    assert.equal(thu.isFuture, true);
    assert.equal(thu.isCounted, false);
  });
});
