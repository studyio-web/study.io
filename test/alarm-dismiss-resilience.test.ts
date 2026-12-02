import './setup';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { soundFx } from '../src/lib/audio';

describe('Pomodoro & Countdown alarm dismissal resilience', () => {
  it('stops active alarm cleanly and keeps isAlarmRinging false even when audio nodes/contexts are unavailable in headless env', () => {
    const prevWindow = (globalThis as any).window;
    try {
      (globalThis as any).window = {
        setInterval: globalThis.setInterval,
        clearInterval: globalThis.clearInterval,
        setTimeout: globalThis.setTimeout,
        clearTimeout: globalThis.clearTimeout,
      };

      soundFx.startTimerAlarm(300);
      assert.equal(soundFx.isAlarmRinging(), true);

      soundFx.stopTimerAlarm();
      assert.equal(soundFx.isAlarmRinging(), false);
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as any).window;
      } else {
        (globalThis as any).window = prevWindow;
      }
    }
  });

  it('prevents stale async WAV decode from restarting alarm after stopTimerAlarm()', async () => {
    const prevWindow = (globalThis as any).window;
    let sourceStarted = false;
    let resolveFetch!: (val: any) => void;

    try {
      const fakeCtx = {
        state: 'running',
        currentTime: 0,
        destination: {},
        resume: async () => {},
        decodeAudioData: async () => ({ duration: 2 }),
        createBufferSource: () => ({
          buffer: null,
          loop: false,
          connect: () => {},
          start: () => {
            sourceStarted = true;
          },
          stop: () => {},
          disconnect: () => {},
        }),
        createGain: () => ({
          gain: {
            setValueAtTime: () => {},
            linearRampToValueAtTime: () => {},
            exponentialRampToValueAtTime: () => {},
          },
          connect: () => {},
          disconnect: () => {},
        }),
        createOscillator: () => ({
          type: 'sine',
          frequency: { setValueAtTime: () => {} },
          connect: () => {},
          start: () => {},
          stop: () => {},
          disconnect: () => {},
        }),
      };

      (globalThis as any).window = {
        AudioContext: function () {
          return fakeCtx;
        },
        setInterval: globalThis.setInterval,
        clearInterval: globalThis.clearInterval,
        setTimeout: globalThis.setTimeout,
        clearTimeout: globalThis.clearTimeout,
      };

      const prevFetch = globalThis.fetch;
      (globalThis as any).fetch = () =>
        new Promise((resolve) => {
          resolveFetch = resolve;
        });

      try {
        soundFx.startTimerAlarm(300);
        // Immediately stop before WAV resolves
        soundFx.stopTimerAlarm();
        assert.equal(soundFx.isAlarmRinging(), false);

        // Even if WAV resolves later (and even if another alarm isn't ringing), sourceStarted stays false
        resolveFetch({
          ok: true,
          arrayBuffer: async () => new ArrayBuffer(8),
        });
        await new Promise((r) => setTimeout(r, 20));
        assert.equal(sourceStarted, false, 'Stale async WAV resolution must not start audio after alarm dismissal');

        // Even if a brand-new alarm starts later, the stale gen-1 WAV must NOT create an extra source
        let startedCount = 0;
        fakeCtx.createBufferSource = () => ({
          buffer: null,
          loop: false,
          connect: () => {},
          start: () => {
            startedCount++;
          },
          stop: () => {},
          disconnect: () => {},
        });
        soundFx.startTimerAlarm(300);
        resolveFetch({
          ok: true,
          arrayBuffer: async () => new ArrayBuffer(8),
        });
        await new Promise((r) => setTimeout(r, 20));
        soundFx.stopTimerAlarm();
        // Only the new alarm's own resolution (at most 1) should ever have started
        assert.ok(startedCount <= 1, 'Stale async WAV from previous generation must not start alongside current alarm');
      } finally {
        globalThis.fetch = prevFetch;
      }
    } finally {
      soundFx.stopTimerAlarm();
      if (prevWindow === undefined) {
        delete (globalThis as any).window;
      } else {
        (globalThis as any).window = prevWindow;
      }
    }
  });
});
