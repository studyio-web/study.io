import './setup';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  getActiveUltraLock,
  resolveLocalUltraStrictPreference,
  resolveUltraStrictForSessionStart,
} from '../src/lib/timerUltraLock';

describe('Ultra Strict Mode cross-device sync & server lock enforcement', () => {
  it('enforces lock on modern active_sessions rows with is_ultra and ultra_ends_at', () => {
    const now = Date.now();
    const lock = getActiveUltraLock(
      {
        status: 'running',
        is_ultra: true,
        ultra_ends_at: new Date(now + 1200 * 1000).toISOString(),
        device_id: 'phone-1#countdown#ultra#sess:aaaa',
      },
      now
    );

    assert.equal(lock.isUltra, true);
    assert.equal(lock.locked, true);
    assert.equal(lock.remainingSec, 1200);
  });

  it('enforces lock on legacy active_sessions rows lacking is_ultra / ultra_ends_at columns via #ultra tag and duration', () => {
    const now = Date.now();
    const lock = getActiveUltraLock(
      {
        status: 'running',
        started_at: new Date(now - 300 * 1000).toISOString(),
        accumulated_seconds: 0,
        pomodoro_duration_seconds: 1500,
        device_id: 'phone-1#countdown#ultra#sess:11111111-1111-4111-8111-111111111111',
      },
      now
    );

    assert.equal(lock.isUltra, true);
    assert.equal(lock.locked, true);
    assert.equal(lock.remainingSec, 1200);
  });

  it('unlocks cleanly once Ultra countdown duration elapses or session becomes stopped/idle', () => {
    const now = Date.now();
    const expired = getActiveUltraLock(
      {
        status: 'running',
        started_at: new Date(now - 1600 * 1000).toISOString(),
        pomodoro_duration_seconds: 1500,
        device_id: 'phone-1#countdown#ultra#sess:11111111-1111-4111-8111-111111111111',
      },
      now
    );
    assert.equal(expired.locked, false);

    const stopped = getActiveUltraLock(
      {
        status: 'stopped',
        is_ultra: true,
        ultra_ends_at: new Date(now + 1000 * 1000).toISOString(),
        device_id: 'phone-1#countdown#ultra',
      },
      now
    );
    assert.equal(stopped.locked, false);
  });

  it('never enables Ultra Strict on PC/Web from stale localStorage or when starting a new session after mobile Ultra Strict completes', () => {
    assert.equal(resolveLocalUltraStrictPreference(false, 'true'), false);
    assert.equal(resolveUltraStrictForSessionStart(false, 'countdown', true), false);
    assert.equal(resolveUltraStrictForSessionStart(false, 'stopwatch', true), false);

    assert.equal(resolveLocalUltraStrictPreference(true, 'true'), true);
    assert.equal(resolveLocalUltraStrictPreference(true, 'false'), false);
    assert.equal(resolveUltraStrictForSessionStart(true, 'countdown', true), true);
    assert.equal(resolveUltraStrictForSessionStart(true, 'stopwatch', true), false);
  });
});
