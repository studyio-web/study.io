import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { validateAndSaveSession } from '../src/lib/server/sessionValidation';
import {
  clearPersistedTimerStorage,
  evaluateRemoteStopForSession,
  hasPersistedActiveTimerStorage,
  isDesktopPcBrowser,
  resolveFallbackStudySubject,
} from '../src/lib/timerSyncGuards';
import {
  getServerClockOffset,
  getServerNow,
  setServerClockOffset,
  syncServerClockOffset,
} from '../src/lib/serverTime';
import { TimerSessionEngine } from '../src/lib/timerEngine';
import { flushTimerOutbox, enqueueTimerEvent } from '../src/lib/timerOutbox';
import { getSyncOutboxQueue, flushSyncOutbox } from '../src/lib/syncOutbox';

function createMockMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
    removeItem(key: string) {
      store.delete(key);
    },
    clear() {
      store.clear();
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    get length() {
      return store.size;
    },
  };
}

function createMockSupabaseForValidation() {
  const insertedRows: any[] = [];
  const mockClient: any = {
    from: (table: string) => {
      if (table === 'study_sessions') {
        return {
          select: () => {
            const b: any = {
              eq: () => b,
              gte: () => b,
              lt: () => b,
              gt: () => b,
              limit: () => Promise.resolve({ data: [], error: null }),
              maybeSingle: async () => ({ data: null, error: null }),
            };
            return b;
          },
          insert: (rows: any[]) => {
            const row = { id: `saved-${insertedRows.length + 1}`, ...rows[0] };
            insertedRows.push(row);
            return {
              select: async () => ({ data: [row], error: null }),
            };
          },
        };
      }
      if (table === 'active_sessions') {
        return {
          select: () => {
            const b: any = {
              eq: () => b,
              maybeSingle: async () => ({ data: null, error: null }),
            };
            return b;
          },
          update: () => ({ eq: async () => ({ data: null, error: null }) }),
        };
      }
      return {};
    },
  };
  return { mockClient, insertedRows };
}

describe('Timer Save Loss & Sync Resilience Fixes', () => {
  it('preserves full session duration when client device clock is ahead of server UTC', async () => {
    const { mockClient, insertedRows } = createMockSupabaseForValidation();
    const serverNowMs = Date.now();
    // Case 1: Unsynced offline device with clock 60 minutes fast running a 25-minute countdown
    const fastOffsetMs = 60 * 60 * 1000;
    const endedAt = new Date(serverNowMs + fastOffsetMs).toISOString();
    const startedAt = new Date(serverNowMs + fastOffsetMs - 1500 * 1000).toISOString();

    const result = await validateAndSaveSession(
      mockClient,
      { id: 'user-chacko' },
      {
        started_at: startedAt,
        ended_at: endedAt,
        mode: 'countdown',
        planned_duration_seconds: 1500,
        client_session_id: '11111111-1111-4111-8111-111111111111',
      }
    );

    assert.equal(result.success, true);
    assert.equal(result.calculatedSeconds, 1500, 'Clock-ahead device must not collapse 25m session to 0s/1s');
    assert.equal(insertedRows.length, 1);
    assert.ok(new Date(insertedRows[0].ended_at).getTime() <= Date.now() + 5000);

    // Case 2: Device clock 10 minutes fast aligned with synced server clock offset
    try {
      setServerClockOffset(-10 * 60 * 1000);
      const syncedNow = getServerNow();
      const alignedRes = await validateAndSaveSession(
        mockClient,
        { id: 'user-chacko' },
        {
          started_at: new Date(syncedNow - 1500 * 1000).toISOString(),
          ended_at: new Date(syncedNow).toISOString(),
          mode: 'countdown',
          planned_duration_seconds: 1500,
          client_session_id: '22222222-2222-4222-8222-222222222222',
        }
      );
      assert.equal(alignedRes.success, true);
      assert.equal(alignedRes.calculatedSeconds, 1500);
    } finally {
      setServerClockOffset(0);
    }
  });

  it('protects an unhydrated local timer session from idle active_sessions startup polls', () => {
    const decision = evaluateRemoteStopForSession({
      status: 'idle',
      remoteDeviceId: 'other-tab-or-old-device',
      localDeviceId: 'dev-android-current',
      remoteSessionId: null,
      activeSessionId: null,
      isLocalSession: true,
    });
    assert.equal(decision.shouldStop, false);
    assert.equal(decision.reason, 'local_session_protected_from_idle');
  });

  it('detects persisted active/paused/completed timer state and resolves subject fallbacks cleanly', () => {
    const storage = createMockMemoryStorage();
    assert.equal(hasPersistedActiveTimerStorage(storage), false);

    storage.setItem('studyio_timer_seconds', '945');
    storage.setItem('studyio_timer_is_active', 'true');
    storage.setItem('studyio_timer_start_time', String(Date.now() - 945000));
    storage.setItem('studyio_timer_subject', 'Anatomy');
    assert.equal(hasPersistedActiveTimerStorage(storage), true);

    const recovered = resolveFallbackStudySubject({
      userId: 'user-123',
      storage,
      subjects: [
        { id: 'sub-1', name: 'Subject', is_archived: false },
        { id: 'sub-real', name: 'Anatomy', color: '#3b82f6' },
      ],
    });
    assert.equal(recovered.id, 'sub-real');
    assert.equal(recovered.name, 'Anatomy');

    // Never returns null even with zero configured subjects so studied focus time is always saved
    storage.clear();
    const emergencyFallback = resolveFallbackStudySubject({
      userId: 'guest',
      storage,
      subjects: [{ id: 'sub-p', name: 'Unassigned' }],
    });
    assert.equal(emergencyFallback.id, 'default-study-session');
    assert.equal(emergencyFallback.name, 'General Focus');
  });

  it('keeps existing calibrated server clock offset when offline instead of resetting to 0', async () => {
    const origWindow = (globalThis as any).window;
    const origFetch = (globalThis as any).fetch;
    try {
      setServerClockOffset(-120000); // previously synced: device clock 2 mins fast
      (globalThis as any).window = {};
      (globalThis as any).fetch = async () => {
        throw new Error('Network offline');
      };

      const offset = await syncServerClockOffset();
      assert.equal(offset, -120000);
      assert.equal(getServerClockOffset(), -120000);
    } finally {
      setServerClockOffset(0);
      (globalThis as any).window = origWindow;
      (globalThis as any).fetch = origFetch;
    }
  });

  it('shifts TimerSessionEngine timestamps smoothly when clock offset recalibrates mid-session', () => {
    const engine = new TimerSessionEngine();
    const baseNow = 1_760_000_000_000;
    engine.startTimer({ mode: 'stopwatch', serverNow: baseNow });

    // 300s elapsed at base clock
    assert.equal(engine.getElapsedSeconds(baseNow + 300_000), 300);

    // Server clock offset adjusts by -60_000ms (all server timestamps shift by -60s)
    engine.shiftClockOffset(-60_000);
    const shiftedNow = baseNow + 300_000 - 60_000;
    assert.equal(engine.getElapsedSeconds(shiftedNow), 300, 'Elapsed seconds must remain continuous without jump');
  });

  it('retains failed session events AND trailing queue items when /api/sync returns 200 with success:false', async () => {
    const origWindow = (globalThis as any).window;
    const origLocalStorage = (globalThis as any).localStorage;
    const origNavigator = (globalThis as any).navigator;
    const origFetch = (globalThis as any).fetch;

    try {
      const mem = createMockMemoryStorage();
      mem.setItem(
        'studyio_sync_outbox',
        JSON.stringify([
          {
            event_id: 'evt-yesterday',
            entity_type: 'session',
            action: 'create',
            entity_id: 'sess-1',
            client_ts: new Date(Date.now() - 60_000).toISOString(),
            updated_at: new Date().toISOString(),
            payload: { duration_seconds: 1800, started_at: new Date().toISOString(), ended_at: new Date().toISOString() },
            attempts: 0,
            last_attempt: 0,
          },
          {
            event_id: 'evt-today',
            entity_type: 'session',
            action: 'create',
            entity_id: 'sess-2',
            client_ts: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            payload: { duration_seconds: 1200, started_at: new Date().toISOString(), ended_at: new Date().toISOString() },
            attempts: 0,
            last_attempt: 0,
          },
        ])
      );

      (globalThis as any).localStorage = mem;
      (globalThis as any).window = {
        localStorage: mem,
        addEventListener: () => {},
        dispatchEvent: () => true,
      };
      Object.defineProperty(globalThis, 'navigator', {
        value: { onLine: true },
        configurable: true,
      });
      (globalThis as any).fetch = async () => ({
        ok: true,
        status: 200,
        json: async () => ({ success: false, error: 'Temporary DB timeout' }),
      });

      await flushSyncOutbox();
      const remaining = await getSyncOutboxQueue();
      assert.equal(remaining.length, 2, 'Both failed event and trailing queued event must remain for retry');
      assert.equal(remaining[0].event_id, 'evt-yesterday');
      assert.equal(remaining[1].event_id, 'evt-today');
    } finally {
      (globalThis as any).window = origWindow;
      (globalThis as any).localStorage = origLocalStorage;
      if (origNavigator !== undefined) {
        Object.defineProperty(globalThis, 'navigator', { value: origNavigator, configurable: true });
      }
      (globalThis as any).fetch = origFetch;
    }
  });

  it('retains failed timer outbox event AND subsequent tail events on transient send error', async () => {
    const origWindow = (globalThis as any).window;
    const origLocalStorage = (globalThis as any).localStorage;
    const origNavigator = (globalThis as any).navigator;

    try {
      const mem = createMockMemoryStorage();
      (globalThis as any).localStorage = mem;
      (globalThis as any).window = {
        localStorage: mem,
        addEventListener: () => {},
        dispatchEvent: () => true,
      };
      Object.defineProperty(globalThis, 'navigator', {
        value: { onLine: true },
        configurable: true,
      });

      mem.removeItem('studyio_timer_outbox');
      enqueueTimerEvent('start', 'sess-100', 0, {});
      enqueueTimerEvent('stop', 'sess-100', 1, {});

      // Reset attempts/last_attempt so backoff doesn't skip the test items
      const seeded = JSON.parse(mem.getItem('studyio_timer_outbox')!).map((e: any) => ({ ...e, lastAttempt: 0 }));
      mem.setItem('studyio_timer_outbox', JSON.stringify(seeded));

      await flushTimerOutbox(async () => ({ success: false, error: '503 Service Unavailable' }));

      const remaining = JSON.parse(mem.getItem('studyio_timer_outbox') || '[]');
      assert.equal(remaining.length, 2, 'Trailing timer action stop must not be wiped when start fails transiently');
      assert.equal(remaining[0].type, 'start');
      assert.equal(remaining[1].type, 'stop');
    } finally {
      (globalThis as any).window = origWindow;
      (globalThis as any).localStorage = origLocalStorage;
      if (origNavigator !== undefined) {
        Object.defineProperty(globalThis, 'navigator', { value: origNavigator, configurable: true });
      }
    }
  });

  it('identifies desktop PC browsers strictly and clears persisted timer keys on tab close stop', () => {
    assert.equal(
      isDesktopPcBrowser({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0.0.0', maxTouchPoints: 0, innerWidth: 1440, isNative: false }),
      true
    );
    assert.equal(
      isDesktopPcBrowser({ userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile Safari/537.36', maxTouchPoints: 5, innerWidth: 390, isNative: false }),
      false
    );
    assert.equal(
      isDesktopPcBrowser({ userAgent: 'Mozilla/5.0 (Windows NT 10.0) StudyIoNativeApp', maxTouchPoints: 0, innerWidth: 390, isNative: true }),
      false
    );

    const mem = createMockMemoryStorage();
    mem.setItem('timer-is-active', 'true');
    mem.setItem('studyio_timer_is_active', 'true');
    mem.setItem('studyio_timer_seconds', '125');
    mem.setItem('studyio_timer_start_time', String(Date.now()));
    mem.setItem('studyio_timer_session_id', 'sess-pc-close');
    clearPersistedTimerStorage(mem as unknown as Storage);

    assert.equal(mem.getItem('timer-is-active'), 'false');
    assert.equal(mem.getItem('studyio_timer_is_active'), 'false');
    assert.equal(mem.getItem('studyio_timer_seconds'), null);
    assert.equal(mem.getItem('studyio_timer_start_time'), null);
    assert.equal(mem.getItem('studyio_timer_session_id'), null);
    assert.equal(hasPersistedActiveTimerStorage(mem as unknown as Storage), false);
  });
});
