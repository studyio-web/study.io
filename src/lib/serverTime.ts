import { getSupabase } from './supabase';
import { recordStudySession } from '@/app/actions/sessions';
import type { SessionValidationInput, SessionValidationResult } from '@/lib/server/sessionValidation';

let serverClockOffsetMs = 0;

/**
 * Returns the cached offset (in milliseconds) between server time and local device time.
 */
export function getServerClockOffset(): number {
  return serverClockOffsetMs;
}

/**
 * Manually sets or resets the server clock offset (useful for tests or synced network time).
 */
export function setServerClockOffset(offsetMs: number): void {
  serverClockOffsetMs = offsetMs;
}

/**
 * Returns current timestamp adjusted by the measured server clock offset.
 */
export function getServerNow(): number {
  return Date.now() + serverClockOffsetMs;
}

export interface ElapsedCalculationInput {
  startedAt?: number | string | Date | null;
  serverNow?: number;
  accumulatedMs?: number;
  pausedTotalMs?: number;
  sessionCreatedAt?: number | string | Date | null;
  status?: 'running' | 'paused' | 'idle' | string;
}

export interface ElapsedCalculationResult {
  elapsedSeconds: number;
  elapsedMs: number;
  serverNow: number;
  startedAtMs: number | null;
  accumulatedMs: number;
  pausedTotalMs: number;
  isClamped: boolean;
  wallClockCapSeconds?: number;
}

/**
 * Authoritative single formula for elapsed session calculation:
 * Elapsed = (serverNow - started_at) - pausedTotal + accumulated
 * where serverNow = Date.now() + serverClockOffsetMs.
 * 
 * Sanity guard:
 * Clamps elapsed time to real wall-clock time elapsed since session creation (+ 5s grace).
 */
export function computeElapsedSessionSeconds(input: ElapsedCalculationInput): ElapsedCalculationResult {
  const serverNow = typeof input.serverNow === 'number' && !isNaN(input.serverNow)
    ? input.serverNow
    : getServerNow();

  const accumulatedMs = Math.max(0, Number(input.accumulatedMs) || 0);
  const pausedTotalMs = Math.max(0, Number(input.pausedTotalMs) || 0);
  const status = input.status || 'running';

  let startedAtMs: number | null = null;
  if (input.startedAt) {
    const t = new Date(input.startedAt).getTime();
    if (!isNaN(t) && t > 0) {
      startedAtMs = t;
    }
  }

  let runningSliceMs = 0;
  if (status === 'running' && startedAtMs !== null) {
    runningSliceMs = Math.max(0, serverNow - startedAtMs);
  }

  const rawElapsedMs = runningSliceMs + accumulatedMs;
  let elapsedSeconds = Math.max(0, Math.floor(rawElapsedMs / 1000));
  let isClamped = false;

  // Sanity Guard: Check against real wall-clock time elapsed since session creation
  // The anchor must correctly evaluate total elapsed wall-clock time for:
  // 1. Single continuous runs (serverNow - sessionCreatedAt)
  // 2. Paused and resumed sessions (created_at vs started_at plus paused time)
  // 3. Sessions restored on other devices (preserving session_created_at)
  let createdAtMs: number | null = null;
  if (input.sessionCreatedAt) {
    const ct = new Date(input.sessionCreatedAt).getTime();
    if (!isNaN(ct) && ct > 0) {
      createdAtMs = ct;
    }
  } else if (startedAtMs !== null) {
    createdAtMs = startedAtMs - accumulatedMs - pausedTotalMs;
  }

  let wallClockCapSeconds: number | undefined;
  if (createdAtMs !== null && createdAtMs > 0) {
    const wallClockElapsedMs = Math.max(0, serverNow - createdAtMs);
    wallClockCapSeconds = Math.floor(wallClockElapsedMs / 1000);
    // 5-second grace window for rounding / network jitter
    if (elapsedSeconds > wallClockCapSeconds + 5) {
      console.warn(
        `[Timer Sanity Guard] Computed elapsed (${elapsedSeconds}s) exceeds real wall-clock elapsed (${wallClockCapSeconds}s) since session start. Clamping to wall-clock time.`,
        {
          serverNow: new Date(serverNow).toISOString(),
          createdAt: new Date(createdAtMs).toISOString(),
          startedAt: startedAtMs ? new Date(startedAtMs).toISOString() : null,
          accumulatedMs,
          pausedTotalMs,
          computedSeconds: elapsedSeconds,
          clampedSeconds: wallClockCapSeconds,
        }
      );
      elapsedSeconds = wallClockCapSeconds;
      isClamped = true;
    }
  }

  return {
    elapsedSeconds,
    elapsedMs: elapsedSeconds * 1000,
    serverNow,
    startedAtMs,
    accumulatedMs,
    pausedTotalMs,
    isClamped,
    wallClockCapSeconds,
  };
}

/**
 * Internal helper that resolves authoritative server time and reports whether the value came from the server.
 */
async function fetchServerTimeResult(): Promise<{ timestamp: number; authoritative: boolean }> {
  // 1. In browser contexts, query /api/server-time directly first to avoid failed RPC 404 roundtrips
  if (typeof window !== 'undefined') {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 3500);

      const res = await fetch('/api/server-time', {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
        headers: {
          'Cache-Control': 'no-cache',
        },
      });

      clearTimeout(timeoutId);

      if (res.ok) {
        const data = await res.json();
        if (typeof data.timestamp === 'number' && data.timestamp > 0) {
          return { timestamp: data.timestamp, authoritative: true };
        }
        if (data.serverTime) {
          const t = new Date(data.serverTime).getTime();
          if (!isNaN(t) && t > 0) return { timestamp: t, authoritative: true };
        }
      }
    } catch {
      // Offline or network timeout; fall back to Supabase RPC / local clock
    }
  }

  // 2. Fallback attempt: Supabase RPC (used when SSR or when API route is unavailable)
  try {
    const supabase = getSupabase();
    if (supabase) {
      const { data, error } = await supabase.rpc('get_server_time');
      if (!error && data) {
        const time = new Date(data).getTime();
        if (!isNaN(time) && time > 0) {
          return { timestamp: time, authoritative: true };
        }
      }
    }
  } catch {
    // Ignore RPC error
  }

  // 3. Fallback: Local device clock (not authoritative)
  return { timestamp: Date.now(), authoritative: false };
}

/**
 * Synchronizes and updates the local server clock offset without overwriting an existing
 * calibrated offset when offline.
 */
export async function syncServerClockOffset(): Promise<number> {
  const start = Date.now();
  const { timestamp: serverTime, authoritative } = await fetchServerTimeResult();
  if (!authoritative) {
    return serverClockOffsetMs;
  }
  const latency = Math.max(0, Math.floor((Date.now() - start) / 2));
  serverClockOffsetMs = (serverTime + latency) - Date.now();
  return serverClockOffsetMs;
}

/**
 * Fetches the authoritative current server time to prevent local clock manipulation
 * and recover accurately from mobile WebView / browser tab sleep.
 */
export async function fetchAuthoritativeServerTime(): Promise<number> {
  const res = await fetchServerTimeResult();
  return res.timestamp;
}

/**
 * Saves a study session through server-side validation.
 * Calculates duration strictly from server timestamps and enforces 12h/24h caps.
 */
export async function saveValidatedSession(
  input: SessionValidationInput
): Promise<SessionValidationResult> {
  const safeInput: SessionValidationInput = {
    ...input,
    client_session_id:
      input.client_session_id ||
      (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : undefined),
  };

  // 1. In browser contexts, call POST /api/sessions/save FIRST (supports both cookies and Bearer JWT in 1 fast call)
  if (typeof window !== 'undefined') {
    try {
      const supabase = getSupabase();
      let bearerToken: string | null = null;
      if (supabase) {
        try {
          const { data } = await supabase.auth.getSession();
          bearerToken = data?.session?.access_token || null;
        } catch {}
      }

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (bearerToken) {
        headers['Authorization'] = `Bearer ${bearerToken}`;
      }

      const postSave = async (hdrs: Record<string, string>) => {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 8000);
        return fetch('/api/sessions/save', {
          method: 'POST',
          headers: hdrs,
          body: JSON.stringify(safeInput),
          signal: controller.signal,
        }).finally(() => clearTimeout(timeoutId));
      };

      let res = await postSave(headers);

      // On 401 (e.g. rotated mobile WebView JWT after background sleep), refresh once and retry
      if (res.status === 401 && supabase) {
        try {
          const { data: refreshed } = await supabase.auth.refreshSession();
          const newToken = refreshed?.session?.access_token;
          if (newToken) {
            res = await postSave({
              'Content-Type': 'application/json',
              Authorization: `Bearer ${newToken}`,
            });
          }
        } catch {}
      }

      if (res.ok) {
        const json = await res.json();
        if (json && json.success) {
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('studypulse:session-saved'));
          }
          return json;
        }
        console.warn('[Session Save] API route returned error response, attempting Server Action / direct fallback:', json?.error);
      } else if (res.status !== 401) {
        console.warn('[Session Save] API route response status not OK:', res.status);
      }
    } catch (apiErr: any) {
      console.warn('[Session Save] API save failed with exception, attempting Server Action / direct fallback:', apiErr);
    }
  }

  // 2. Try Server Action (primary when called server-side, fallback in browser)
  try {
    const result = await recordStudySession(safeInput);
    if (result && result.success) {
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('studypulse:session-saved'));
      }
      return result;
    }
    console.warn('[Session Save] Server action returned unsuccessful status, proceeding to direct fallback:', result?.error);
  } catch (err) {
    console.warn('[Session Save] Server action call threw exception, attempting direct Supabase fallback:', err);
  }

  if (typeof window !== 'undefined') {
    // 3. Fallback: Direct client Supabase insert (Guaranteed fail-safe when online)
    try {
      const supabase = getSupabase();
      if (supabase) {
        const { data: authData } = await supabase.auth.getUser();
        const activeUid = authData?.user?.id;
        if (activeUid) {
          const clientSessId = safeInput.client_session_id || null;

          // 3A. Idempotency check in direct client fallback
          if (clientSessId) {
            try {
              const { data: existingDup } = await supabase
                .from('study_sessions')
                .select('*')
                .eq('user_id', activeUid)
                .eq('client_session_id', clientSessId)
                .maybeSingle();

              if (existingDup) {
                return {
                  success: true,
                  isDuplicate: true,
                  session: existingDup,
                  calculatedSeconds: Number(existingDup.duration_seconds || 0),
                  reason: 'Session already recorded (client idempotency check).',
                };
              }
            } catch {}
          }

          const startMs = new Date(safeInput.started_at).getTime();
          const endMs = new Date(safeInput.ended_at || Date.now()).getTime();
          let rawDuration = Math.max(0, Math.floor((endMs - startMs) / 1000));
          if (
            (safeInput.mode === 'countdown' || safeInput.mode === 'pomodoro') &&
            typeof safeInput.planned_duration_seconds === 'number' &&
            safeInput.planned_duration_seconds > 0 &&
            rawDuration > safeInput.planned_duration_seconds + 60
          ) {
            rawDuration = safeInput.planned_duration_seconds;
          }
          rawDuration = Math.min(rawDuration, 43200);

          const effectiveEndIso = new Date(endMs).toISOString();
          const effectiveStartMs = endMs - rawDuration * 1000;
          const effectiveStartIso = new Date(effectiveStartMs).toISOString();

          // 3B. Overlap protection in direct client fallback so repeat clicks cannot multiply focus hours
          let creditedDuration = rawDuration;
          try {
            const { data: overlapping } = await supabase
              .from('study_sessions')
              .select('*')
              .eq('user_id', activeUid)
              .lt('started_at', effectiveEndIso)
              .gt('ended_at', effectiveStartIso);

            if (Array.isArray(overlapping) && overlapping.length > 0) {
              const intervals: Array<{ start: number; end: number }> = [];
              for (const row of overlapping) {
                if (Number(row.duration_seconds || 0) <= 0) continue;
                if (clientSessId && row.client_session_id === clientSessId) {
                  return {
                    success: true,
                    isDuplicate: true,
                    session: row,
                    calculatedSeconds: Number(row.duration_seconds || 0),
                    reason: 'Session already recorded.',
                  };
                }
                const sStart = new Date(row.started_at).getTime();
                const sEnd = new Date(row.ended_at).getTime();
                const clampedStart = Math.max(effectiveStartMs, sStart);
                const clampedEnd = Math.min(endMs, sEnd);
                if (clampedStart < clampedEnd) {
                  intervals.push({ start: clampedStart, end: clampedEnd });
                }
              }

              if (intervals.length > 0) {
                intervals.sort((a, b) => a.start - b.start || b.end - a.end);
                let unionMs = 0;
                let curS = intervals[0].start;
                let curE = intervals[0].end;
                for (let i = 1; i < intervals.length; i++) {
                  if (intervals[i].start <= curE) {
                    curE = Math.max(curE, intervals[i].end);
                  } else {
                    unionMs += curE - curS;
                    curS = intervals[i].start;
                    curE = intervals[i].end;
                  }
                }
                unionMs += curE - curS;
                const overlapSec = Math.round(unionMs / 1000);
                creditedDuration = Math.max(0, rawDuration - overlapSec);
                if (rawDuration >= 300 && overlapSec >= rawDuration * 0.9 && creditedDuration < 60) {
                  creditedDuration = 0;
                }
              }
            }
          } catch {}

          if (rawDuration > 0 && creditedDuration <= 0) {
            return {
              success: true,
              discarded: true,
              isDuplicate: true,
              session: null,
              calculatedSeconds: 0,
              overlap_adjusted: true,
              overlap_seconds_removed: rawDuration,
              reason: 'Session overlapped completely with an already recorded session.',
            };
          }

          const payload: any = {
            user_id: activeUid,
            subject_id: safeInput.subject_id || null,
            duration_seconds: creditedDuration,
            started_at: new Date(endMs - creditedDuration * 1000).toISOString(),
            ended_at: effectiveEndIso,
            notes: safeInput.notes && safeInput.notes.trim().length > 0 ? safeInput.notes.trim() : null,
            mode: safeInput.mode || 'stopwatch',
          };
          if (clientSessId) {
            payload.client_session_id = clientSessId;
          }

          let { data: directData, error: directErr } = await supabase
            .from('study_sessions')
            .insert([payload])
            .select()
            .single();

          if (directErr && (directErr.code === '42703' || directErr.message?.toLowerCase().includes('client_session_id'))) {
            const { client_session_id: _omit, ...compatPayload } = payload;
            const retry = await supabase
              .from('study_sessions')
              .insert([compatPayload])
              .select()
              .single();
            directData = retry.data;
            directErr = retry.error;
          }

          if (directErr && directErr.code === '23505' && clientSessId) {
            return {
              success: true,
              isDuplicate: true,
              session: null,
              calculatedSeconds: 0,
              reason: 'Session already recorded (unique constraint).',
            };
          }

          if (!directErr && directData) {
            console.log('[Session Save] Successfully saved via direct Supabase client fallback:', directData);
            if (typeof window !== 'undefined') {
              window.dispatchEvent(new CustomEvent('studypulse:session-saved'));
            }
            return {
              success: true,
              session: directData,
              calculatedSeconds: directData.duration_seconds || creditedDuration,
            };
          } else if (directErr) {
            console.warn('[Session Save] Direct Supabase insert error:', directErr);
          }
        }
      }
    } catch (clientErr) {
      console.error('[Session Save] Direct Supabase client fallback failed:', clientErr);
    }
  }

  return { success: false, error: 'Unable to reach server to save session.' };
}
