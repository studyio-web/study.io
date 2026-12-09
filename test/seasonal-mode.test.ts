import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SEASON_START,
  SEASON_END,
  isWithinSeasonWindow,
  getSeasonYear,
  isSeasonalDecorationsEnabled,
  setSeasonalDecorationsEnabled,
  isSeasonalGreetingDismissed,
  dismissSeasonalGreeting,
} from '../src/lib/seasonConfig';

test('Seasonal window constants and date boundaries (Dec 1 – Jan 2)', () => {
  assert.deepEqual(SEASON_START, { month: 12, day: 1 });
  assert.deepEqual(SEASON_END, { month: 1, day: 2 });

  assert.equal(isWithinSeasonWindow(new Date(2026, 10, 30)), false); // Nov 30
  assert.equal(isWithinSeasonWindow(new Date(2026, 11, 1)), true);   // Dec 1
  assert.equal(isWithinSeasonWindow(new Date(2026, 11, 25)), true);  // Dec 25
  assert.equal(isWithinSeasonWindow(new Date(2026, 11, 31)), true);  // Dec 31
  assert.equal(isWithinSeasonWindow(new Date(2027, 0, 1)), true);    // Jan 1
  assert.equal(isWithinSeasonWindow(new Date(2027, 0, 2)), true);    // Jan 2
  assert.equal(isWithinSeasonWindow(new Date(2027, 0, 3)), false);   // Jan 3
  assert.equal(isWithinSeasonWindow(new Date(2026, 6, 15)), false);  // Jul 15

  assert.equal(getSeasonYear(new Date(2026, 11, 9)), 2026);
  assert.equal(getSeasonYear(new Date(2027, 0, 2)), 2026);
});

test('Seasonal decorations toggle and per-user per-year greeting dismissal', () => {
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => store.set(k, String(v)),
    removeItem: (k: string) => store.delete(k),
    clear: () => store.clear(),
  };
  (globalThis as any).window = { dispatchEvent: () => true };
  (globalThis as any).localStorage = mockStorage;
  (globalThis as any).CustomEvent = class CustomEvent { constructor(public type: string, public init?: any) {} };

  assert.equal(isSeasonalDecorationsEnabled(), true);
  setSeasonalDecorationsEnabled(false);
  assert.equal(isSeasonalDecorationsEnabled(), false);
  setSeasonalDecorationsEnabled(true);
  assert.equal(isSeasonalDecorationsEnabled(), true);

  assert.equal(isSeasonalGreetingDismissed('user-1', 2026), false);
  dismissSeasonalGreeting('user-1', 2026);
  assert.equal(isSeasonalGreetingDismissed('user-1', 2026), true);
  assert.equal(isSeasonalGreetingDismissed('user-2', 2026), false);
  assert.equal(isSeasonalGreetingDismissed('user-1', 2027), false);
});
