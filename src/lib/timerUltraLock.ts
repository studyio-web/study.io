export interface UltraLockResult {
  locked: boolean;
  remainingSec: number;
  ultraEndsAt: string | null;
  isUltra: boolean;
}

/**
 * Evaluates whether an active_sessions row represents an active Ultra Strict lock,
 * supporting both modern schemas (`is_ultra`, `ultra_ends_at`) and legacy schemas
 * (`device_id` `#ultra` tag + `started_at` + `pomodoro_duration_seconds`).
 */
export function getActiveUltraLock(active: any, nowMs: number = Date.now()): UltraLockResult {
  if (!active || active.status === 'idle' || active.status === 'stopped') {
    return { locked: false, remainingSec: 0, ultraEndsAt: null, isUltra: false };
  }

  const rawDev = String(active.device_id || '');
  const isUltra = Boolean(
    active.is_ultra ?? active.is_ultra_strict ?? active.isUltraStrict ?? rawDev.includes('#ultra')
  );

  if (!isUltra) {
    return { locked: false, remainingSec: 0, ultraEndsAt: null, isUltra: false };
  }

  let ultraEndMs = 0;
  if (active.ultra_ends_at) {
    ultraEndMs = new Date(active.ultra_ends_at).getTime();
  } else if (active.planned_end_at) {
    ultraEndMs = new Date(active.planned_end_at).getTime();
  } else {
    const plannedSec = Number(active.pomodoro_duration_seconds ?? active.target_duration ?? 0);
    const accumSec = Number(active.accumulated_seconds ?? active.elapsed_before_pause ?? 0);
    const remainingAtStartSec = Math.max(0, plannedSec - accumSec);
    if (plannedSec > 0 && remainingAtStartSec > 0) {
      if (active.started_at) {
        ultraEndMs = new Date(active.started_at).getTime() + remainingAtStartSec * 1000;
      } else if (active.status === 'paused') {
        ultraEndMs = nowMs + remainingAtStartSec * 1000;
      }
    }
  }

  if (ultraEndMs > nowMs) {
    const remainingSec = Math.max(0, Math.ceil((ultraEndMs - nowMs) / 1000));
    return {
      locked: true,
      remainingSec,
      ultraEndsAt: new Date(ultraEndMs).toISOString(),
      isUltra: true,
    };
  }

  return { locked: false, remainingSec: 0, ultraEndsAt: null, isUltra: true };
}

/**
 * Resolves persisted Ultra Strict preference for the current device.
 * Non-Android devices (PC/Web) can never enable or persist Ultra Strict locally.
 */
export function resolveLocalUltraStrictPreference(
  isStrictSupportedDevice: boolean,
  storedUltraFlag: string | null | undefined
): boolean {
  return Boolean(isStrictSupportedDevice && storedUltraFlag === 'true');
}

/**
 * Resolves whether a newly started local session on this device may enable Ultra Strict.
 */
export function resolveUltraStrictForSessionStart(
  isStrictSupportedDevice: boolean,
  mode: string,
  currentUltraFlag: boolean
): boolean {
  return Boolean(isStrictSupportedDevice && mode === 'countdown' && currentUltraFlag);
}
