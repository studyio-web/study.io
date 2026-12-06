export interface RemoteStopDecisionInput {
  status?: string | null;
  remoteDeviceId?: string | null;
  localDeviceId?: string | null;
  remoteSessionId?: string | null;
  activeSessionId?: string | null;
  action?: string | null;
  isLocalSession?: boolean;
}

export interface RemoteStopDecision {
  shouldStop: boolean;
  reason: string;
}

export function cleanSyncDeviceId(raw?: string | null): string {
  if (!raw || typeof raw !== 'string') return '';
  return raw.split('#')[0].trim();
}

export function extractSessionIdFromSyncPayload(payload: any): string | null {
  if (!payload || typeof payload !== 'object') return null;
  const direct = payload.client_session_id || payload.session_id || payload.sessionId;
  if (typeof direct === 'string' && direct.trim()) {
    return direct.trim();
  }
  const rawDeviceId = String(payload.device_id || '');
  const match = rawDeviceId.match(/#sess:([a-f0-9-]+)/i);
  return match ? match[1] : null;
}

/**
 * Determines whether an incoming remote/FCM/realtime stop or idle event is allowed
 * to stop the currently running local timer and cancel its native notification.
 *
 * Rules:
 * 1. Only 'stopped' or 'idle' states can stop the timer.
 * 2. Events originating from this same device's own writes are ALWAYS ignored.
 * 3. If a local session is actively running with a known session_id, any remote stop
 *    WITHOUT a matching session_id (missing or belonging to a different session) MUST
 *    be ignored so stale DB/FCM echoes or peer session cleanups never kill the active timer.
 */
export function evaluateRemoteStopForSession(input: RemoteStopDecisionInput): RemoteStopDecision {
  const status = (input.status || '').toLowerCase();
  if (status !== 'stopped' && status !== 'idle') {
    return { shouldStop: false, reason: 'non_stop_status' };
  }

  const remoteDev = cleanSyncDeviceId(input.remoteDeviceId);
  const localDev = cleanSyncDeviceId(input.localDeviceId);
  if (remoteDev && localDev && remoteDev === localDev) {
    return { shouldStop: false, reason: 'same_device_echo' };
  }

  const activeSess = typeof input.activeSessionId === 'string' ? input.activeSessionId.trim() : '';
  const remoteSess = typeof input.remoteSessionId === 'string' ? input.remoteSessionId.trim() : '';

  if (input.isLocalSession && activeSess) {
    if (!remoteSess) {
      return { shouldStop: false, reason: 'missing_remote_session_id' };
    }
    if (remoteSess !== activeSess) {
      return { shouldStop: false, reason: 'mismatched_session_id' };
    }
  }

  return { shouldStop: true, reason: 'confirmed_matching_remote_stop' };
}
