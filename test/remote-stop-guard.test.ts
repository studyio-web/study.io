import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateRemoteStopForSession,
  extractSessionIdFromSyncPayload,
  cleanSyncDeviceId,
} from '../src/lib/timerSyncGuards';

describe('Timer Notification Remote Stop & Session Ownership Guards', () => {
  it('ignores stop/idle event originating from this device own write (with or without #tags)', () => {
    const res = evaluateRemoteStopForSession({
      status: 'stopped',
      remoteDeviceId: 'dev-android-1#countdown#sess:sess-111',
      localDeviceId: 'dev-android-1',
      remoteSessionId: 'sess-111',
      activeSessionId: 'sess-111',
      isLocalSession: true,
    });
    assert.equal(res.shouldStop, false);
    assert.equal(res.reason, 'same_device_echo');

    assert.equal(cleanSyncDeviceId('dev-android-1#ultra#sess:abc'), 'dev-android-1');
  });

  it('ignores stop/cancel coming from remote sync or FCM for a DIFFERENT session_id', () => {
    const res = evaluateRemoteStopForSession({
      status: 'stopped',
      remoteDeviceId: 'dev-web-pc',
      localDeviceId: 'dev-android-1',
      remoteSessionId: 'old-session-000',
      activeSessionId: 'current-android-sess-222',
      isLocalSession: true,
    });
    assert.equal(res.shouldStop, false);
    assert.equal(res.reason, 'mismatched_session_id');
  });

  it('ignores synthetic DELETE / remote stop events missing session_id while a local session is active', () => {
    const res = evaluateRemoteStopForSession({
      status: 'stopped',
      remoteDeviceId: 'remote',
      localDeviceId: 'dev-android-1',
      remoteSessionId: null,
      activeSessionId: 'current-android-sess-222',
      isLocalSession: true,
    });
    assert.equal(res.shouldStop, false);
    assert.equal(res.reason, 'missing_remote_session_id');
  });

  it('accepts confirmed server stop from another device ONLY when session_id matches the running session', () => {
    const payload = {
      status: 'stopped',
      device_id: 'dev-web-pc#sess:sess-333',
      client_session_id: 'sess-333',
    };
    const extracted = extractSessionIdFromSyncPayload(payload);
    assert.equal(extracted, 'sess-333');

    const res = evaluateRemoteStopForSession({
      status: payload.status,
      remoteDeviceId: payload.device_id,
      localDeviceId: 'dev-android-1',
      remoteSessionId: extracted,
      activeSessionId: 'sess-333',
      isLocalSession: true,
    });
    assert.equal(res.shouldStop, true);
    assert.equal(res.reason, 'confirmed_matching_remote_stop');
  });

  it('extracts session_id from device_id #sess tag fallback when explicit column is absent', () => {
    const extracted = extractSessionIdFromSyncPayload({
      status: 'idle',
      device_id: 'dev-web-pc#countdown#sess:a1b2c3d4-1111-2222-3333-444455556666',
    });
    assert.equal(extracted, 'a1b2c3d4-1111-2222-3333-444455556666');
  });
});
