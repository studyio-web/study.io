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
  } else if (input.isLocalSession && status === 'idle' && (!activeSess || !remoteSess)) {
    // An idle DB row must never kill a locally active session whose session_id has not finished hydrating yet
    return { shouldStop: false, reason: 'local_session_protected_from_idle' };
  }

  return { shouldStop: true, reason: 'confirmed_matching_remote_stop' };
}

/**
 * Checks whether localStorage holds an active, paused, or completed-pending-save timer session.
 * Prevents startup auth/user-id transitions from clearing timer subject state prematurely.
 */
export function hasPersistedActiveTimerStorage(storage?: Pick<Storage, 'getItem'> | null): boolean {
  const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
  if (!store) return false;
  try {
    const isActive =
      store.getItem('studyio_timer_is_active') === 'true' ||
      store.getItem('timer-is-active') === 'true';
    const savedSeconds = parseInt(store.getItem('studyio_timer_seconds') || '0', 10);
    const startTime = parseInt(store.getItem('studyio_timer_start_time') || '0', 10);
    const pomoCompleted = store.getItem('studyio_timer_pomodoro_completed') === 'work';
    const countdownCompleted = store.getItem('studyio_timer_countdown_completed') === 'true';
    return (isActive && startTime > 0) || (!isNaN(savedSeconds) && savedSeconds > 0) || pomoCompleted || countdownCompleted;
  } catch {
    return false;
  }
}

export interface FallbackSubjectCandidate {
  id: string;
  name: string;
  color?: string;
  userId?: string;
  createdAt?: string;
  is_archived?: boolean;
  daily_goal_minutes?: number;
  targetMinutesPerDay?: number;
}

export function isValidStudySubject(sub?: FallbackSubjectCandidate | null): sub is FallbackSubjectCandidate {
  if (!sub || !sub.id) return false;
  return !isPlaceholderSubjectNameLocal(sub.name) && (sub.name || '').trim().length > 0;
}

function isPlaceholderSubjectNameLocal(name?: string | null): boolean {
  const n = (name || '').trim().toLowerCase();
  return n === 'subject' || n === 'unassigned';
}

/**
 * Resolves a valid subject for saving a completed study session without ever aborting with an alert
 * when focus time has already been recorded.
 */
export function resolveFallbackStudySubject<T extends FallbackSubjectCandidate>(options: {
  subjectOverride?: T | null;
  activeSubjectRef?: T | null;
  selectedSubject?: T | null;
  selectedSubjectId?: string | null;
  subjects?: T[] | null;
  userId?: string | null;
  storage?: Pick<Storage, 'getItem'> | null;
  selectedSubjectStorageKey?: string;
  subjectsStorageKey?: string;
}): T | FallbackSubjectCandidate {
  if (isValidStudySubject(options.subjectOverride)) return options.subjectOverride;
  if (isValidStudySubject(options.activeSubjectRef)) return options.activeSubjectRef;
  if (isValidStudySubject(options.selectedSubject)) return options.selectedSubject;

  const list = Array.isArray(options.subjects) ? options.subjects : [];
  if (options.selectedSubjectId) {
    const byId = list.find(s => s && s.id === options.selectedSubjectId && !s.is_archived);
    if (isValidStudySubject(byId)) return byId;
  }

  const store = options.storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
  let storedSubs: FallbackSubjectCandidate[] = [];
  if (store) {
    try {
      const uid = options.userId || 'guest';
      const storedSubId =
        (options.selectedSubjectStorageKey ? store.getItem(options.selectedSubjectStorageKey) : null) ||
        store.getItem(`study_io_selected_subject_${uid}`) ||
        store.getItem('study_io_selected_subject_guest') ||
        store.getItem('studypulse_selected_subject_id');
      const storedSubName = store.getItem('studyio_timer_subject');
      const rawSubs =
        (options.subjectsStorageKey ? store.getItem(options.subjectsStorageKey) : null) ||
        store.getItem(`study_io_subjects_${uid}`) ||
        store.getItem('study_io_subjects_guest') ||
        store.getItem('studypulse_subjects');
      if (rawSubs) {
        const parsed = JSON.parse(rawSubs);
        if (Array.isArray(parsed)) storedSubs = parsed;
      }

      const pool = [...list, ...storedSubs];
      if (options.selectedSubjectId || storedSubId) {
        const targetId = options.selectedSubjectId || storedSubId;
        const matched = pool.find(s => s && s.id === targetId && !s.is_archived);
        if (isValidStudySubject(matched)) return matched;
      }
      if (storedSubName) {
        const rawTarget = storedSubName.trim();
        const normalizedTarget = rawTarget.toLowerCase();
        const byIdOrName = pool.find(
          s => s && (s.id === rawTarget || (s.name || '').trim().toLowerCase() === normalizedTarget) && !s.is_archived
        );
        if (isValidStudySubject(byIdOrName)) return byIdOrName;
        if (!isPlaceholderSubjectNameLocal(rawTarget) && !/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(rawTarget)) {
          return {
            id: 'restored-subject-name',
            name: rawTarget,
            color: '#10B981',
          };
        }
      }
    } catch { }
  }

  const firstActive = [...list, ...storedSubs].find(s => !s?.is_archived && isValidStudySubject(s));
  if (firstActive) return firstActive;

  return {
    id: 'default-study-session',
    name: 'General Focus',
    color: '#5A6B6A',
    createdAt: new Date().toISOString(),
  };
}

/**
 * Returns true strictly on desktop PC web browsers (never native Android or mobile/tablet web browsers).
 */
export function isDesktopPcBrowser(params?: {
  userAgent?: string;
  maxTouchPoints?: number;
  innerWidth?: number;
  isNative?: boolean;
}): boolean {
  const isNative = params?.isNative ?? false;
  if (isNative) return false;
  const ua =
    params?.userAgent ??
    (typeof navigator !== 'undefined' ? navigator.userAgent || '' : '');
  if (!ua) return true;
  if (/StudyIoNativeApp|Android|iPhone|iPad|iPod|Mobile|webOS|BlackBerry|IEMobile|Opera Mini/i.test(ua)) {
    return false;
  }
  const touchPoints =
    params?.maxTouchPoints ??
    (typeof navigator !== 'undefined' ? navigator.maxTouchPoints || 0 : 0);
  const width =
    params?.innerWidth ??
    (typeof window !== 'undefined' ? window.innerWidth || 1024 : 1024);
  if (touchPoints > 1 && width < 1024) {
    return false;
  }
  return true;
}

/**
 * Clears active and paused timer keys from localStorage when stopping/saving a session.
 */
export function clearPersistedTimerStorage(storage: Storage | null | undefined): void {
  if (!storage) return;
  try {
    storage.setItem('timer-is-active', 'false');
    storage.setItem('studyio_timer_is_active', 'false');
    storage.removeItem('studyio_timer_seconds');
    storage.removeItem('studyio_timer_start_time');
    storage.removeItem('studyio_timer_session_id');
    storage.removeItem('studyio_timer_accumulated');
    storage.removeItem('studyio_timer_paused_at');
    storage.removeItem('studyio_timer_countdown_completed');
    storage.removeItem('studyio_timer_alarm_dismissed');
    storage.removeItem('studyio_timer_alarm_fired');
  } catch {}
}
