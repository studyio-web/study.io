/**
 * Anti-Cheat & Multi-Device Time Non-Overlapping Engine
 *
 * Core Guarantee:
 * Physical wall-clock time is absolute. In any given 1-hour real-world window,
 * a user can only study for at most 1 hour.
 *
 * If multiple devices or sessions overlap in time (e.g. 2 hours of logged time in a 1-hour window),
 * overlapping time intervals are strictly merged so that each second of physical time
 * is counted at most once.
 */

export interface TimeInterval {
  startMs: number;
  endMs: number;
}

export interface SessionWithTime {
  started_at?: string | number | Date | null;
  ended_at?: string | number | Date | null;
  startTime?: string | number | Date | null;
  endTime?: string | number | Date | null;
  duration_seconds?: number | null;
  durationSeconds?: number | null;
  credited_seconds?: number | null;
  creditedSeconds?: number | null;
  duration?: number | null;
  seconds?: number | null;
  [key: string]: any;
}

/**
 * Normalizes any session-like object into a clean [startMs, endMs] interval.
 */
export function sessionToInterval(s: SessionWithTime): TimeInterval | null {
  if (!s) return null;

  const rawDuration = Number(
    s.credited_seconds ?? s.creditedSeconds ?? s.durationSeconds ?? s.duration_seconds ?? s.duration ?? s.seconds ?? 0
  );

  const rawStart = s.started_at ?? s.startTime;
  const rawEnd = s.ended_at ?? s.endTime;

  let startMs: number | null = null;
  let endMs: number | null = null;

  if (rawStart) {
    const t = new Date(rawStart).getTime();
    if (!isNaN(t)) startMs = t;
  }

  if (rawEnd) {
    const t = new Date(rawEnd).getTime();
    if (!isNaN(t)) endMs = t;
  }

  if (startMs !== null && endMs !== null) {
    if (endMs < startMs) {
      const tmp = startMs;
      startMs = endMs;
      endMs = tmp;
    }
    // If explicit duration is shorter than endMs - startMs, clamp start to end - duration
    if (rawDuration > 0 && rawDuration * 1000 < endMs - startMs) {
      startMs = endMs - rawDuration * 1000;
    }
    return { startMs, endMs };
  } else if (endMs !== null && rawDuration > 0) {
    return { startMs: endMs - rawDuration * 1000, endMs };
  } else if (startMs !== null && rawDuration > 0) {
    return { startMs, endMs: startMs + rawDuration * 1000 };
  }

  return null;
}

/**
 * Merges a list of arbitrary time intervals into disjoint, non-overlapping intervals.
 */
export function mergeIntervals(intervals: TimeInterval[]): TimeInterval[] {
  if (intervals.length <= 1) return intervals;

  // Filter out invalid or zero-length intervals
  const valid = intervals.filter((i) => i && i.endMs > i.startMs);
  if (valid.length <= 1) return valid;

  // Sort by start time ascending
  valid.sort((a, b) => a.startMs - b.startMs);

  const merged: TimeInterval[] = [{ startMs: valid[0].startMs, endMs: valid[0].endMs }];

  for (let i = 1; i < valid.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = valid[i];

    if (curr.startMs <= prev.endMs) {
      // Overlapping or contiguous: extend previous interval end
      prev.endMs = Math.max(prev.endMs, curr.endMs);
    } else {
      merged.push({ startMs: curr.startMs, endMs: curr.endMs });
    }
  }

  return merged;
}

/**
 * Computes the total non-overlapping focus time in seconds from an array of sessions.
 * Overlapping seconds between multiple devices or sessions are merged and counted only once.
 */
export function calculateNonOverlappingSeconds(sessions: SessionWithTime[]): number {
  if (!sessions || sessions.length === 0) return 0;

  const intervals: TimeInterval[] = [];
  let unanchoredDurationSeconds = 0;

  for (const s of sessions) {
    const interval = sessionToInterval(s);
    if (interval) {
      intervals.push(interval);
    } else {
      // Fallback for sessions with no start/end timestamps
      unanchoredDurationSeconds += Math.max(
        0,
        Number(s?.credited_seconds ?? s?.creditedSeconds ?? s?.durationSeconds ?? s?.duration_seconds ?? s?.duration ?? s?.seconds ?? 0)
      );
    }
  }

  const merged = mergeIntervals(intervals);
  const totalMergedMs = merged.reduce((acc, curr) => acc + (curr.endMs - curr.startMs), 0);
  const nonOverlappingSeconds = Math.floor(totalMergedMs / 1000);

  return nonOverlappingSeconds + unanchoredDurationSeconds;
}

/**
 * Computes how many seconds of a proposed [startMs, endMs] interval overlap
 * with a set of existing sessions.
 */
export function calculateOverlappingSeconds(
  startMs: number,
  endMs: number,
  existingSessions: SessionWithTime[]
): number {
  if (endMs <= startMs || !existingSessions || existingSessions.length === 0) return 0;

  const candidateOverlapIntervals: TimeInterval[] = [];

  for (const s of existingSessions) {
    const interval = sessionToInterval(s);
    if (!interval) continue;

    const overlapStart = Math.max(startMs, interval.startMs);
    const overlapEnd = Math.min(endMs, interval.endMs);

    if (overlapEnd > overlapStart) {
      candidateOverlapIntervals.push({ startMs: overlapStart, endMs: overlapEnd });
    }
  }

  if (candidateOverlapIntervals.length === 0) return 0;

  const merged = mergeIntervals(candidateOverlapIntervals);
  const totalOverlapMs = merged.reduce((acc, curr) => acc + (curr.endMs - curr.startMs), 0);
  return Math.floor(totalOverlapMs / 1000);
}

/**
 * Clips a single [startMs, endMs] interval to [rangeStartMs, rangeEndMs].
 * Returns null if there is no positive overlap.
 */
export function clipIntervalToRange(
  interval: TimeInterval,
  rangeStartMs: number,
  rangeEndMs: number
): TimeInterval | null {
  if (!interval || rangeEndMs <= rangeStartMs) return null;
  const startMs = Math.max(interval.startMs, rangeStartMs);
  const endMs = Math.min(interval.endMs, rangeEndMs);
  return endMs > startMs ? { startMs, endMs } : null;
}

/**
 * Computes total non-overlapping focus time in seconds clipped strictly to [rangeStartMs, rangeEndMs].
 * Cross-midnight and cross-boundary sessions only contribute the portion falling inside the target window.
 */
export function calculateNonOverlappingSecondsInRange(
  sessions: SessionWithTime[],
  rangeStartMs: number,
  rangeEndMs: number
): number {
  if (!sessions || sessions.length === 0 || rangeEndMs <= rangeStartMs) return 0;

  const clippedIntervals: TimeInterval[] = [];
  let unanchoredSeconds = 0;

  for (const s of sessions) {
    if (!s) continue;
    const interval = sessionToInterval(s);
    if (interval) {
      const clipped = clipIntervalToRange(interval, rangeStartMs, rangeEndMs);
      if (clipped) {
        clippedIntervals.push(clipped);
      }
    } else {
      const dur = Math.max(
        0,
        Number(s?.credited_seconds ?? s?.creditedSeconds ?? s?.durationSeconds ?? s?.duration_seconds ?? s?.duration ?? s?.seconds ?? 0)
      );
      if (dur > 0) {
        const anchorRaw = s.createdAt ?? s.created_at;
        if (anchorRaw) {
          const anchorMs = new Date(anchorRaw).getTime();
          if (!isNaN(anchorMs) && anchorMs >= rangeStartMs && anchorMs < rangeEndMs) {
            unanchoredSeconds += dur;
          }
        }
      }
    }
  }

  const merged = mergeIntervals(clippedIntervals);
  const totalMergedMs = merged.reduce((acc, curr) => acc + (curr.endMs - curr.startMs), 0);
  return Math.floor(totalMergedMs / 1000) + unanchoredSeconds;
}

export type LocalDaySessionSegment<T extends SessionWithTime> = T & {
  dateKey: string;
  segmentStartMs: number;
  segmentEndMs: number;
  segmentSeconds: number;
};

export const LATE_NIGHT_GRACE_HOUR = 4; // Sessions starting 00:00–03:59 local can bridge an immediately prior missed day

function toLocalDateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function shiftLocalDateKey(dateKey: string, offsetDays: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(y, m - 1, d, 12, 0, 0, 0);
  dt.setDate(dt.getDate() + offsetDays);
  return toLocalDateKey(dt);
}

/**
 * Splits a single session at local calendar midnights (00:00:00.000) so any cross-midnight
 * session (even an unsplit legacy row) attributes the exact pre-midnight seconds to Day N
 * and post-midnight seconds to Day N+1.
 */
export function splitSessionIntoLocalDaySegments<T extends SessionWithTime>(
  session: T
): LocalDaySessionSegment<T>[] {
  if (!session) return [];

  const interval = sessionToInterval(session);
  if (!interval) {
    const rawDuration = Math.floor(
      Math.max(
        0,
        Number(
          session.credited_seconds ??
            session.creditedSeconds ??
            session.durationSeconds ??
            session.duration_seconds ??
            session.duration ??
            session.seconds ??
            0
        )
      )
    );
    const anchorRaw = session.createdAt ?? session.created_at;
    if (rawDuration > 0 && anchorRaw) {
      const anchorDate = new Date(anchorRaw);
      if (!isNaN(anchorDate.getTime())) {
        return [
          {
            ...session,
            durationSeconds: rawDuration,
            duration_seconds: rawDuration,
            credited_seconds: rawDuration,
            dateKey: toLocalDateKey(anchorDate),
            segmentStartMs: anchorDate.getTime(),
            segmentEndMs: anchorDate.getTime(),
            segmentSeconds: rawDuration,
          },
        ];
      }
    }
    return [];
  }

  const segments: LocalDaySessionSegment<T>[] = [];
  let cursorMs = interval.startMs;

  while (cursorMs < interval.endMs) {
    const cursorDate = new Date(cursorMs);
    const nextMidnightMs = new Date(
      cursorDate.getFullYear(),
      cursorDate.getMonth(),
      cursorDate.getDate() + 1,
      0, 0, 0, 0
    ).getTime();

    const chunkEndMs = Math.min(nextMidnightMs, interval.endMs);
    const chunkSeconds = Math.floor((chunkEndMs - cursorMs) / 1000);

    if (chunkSeconds > 0) {
      const startIso = new Date(cursorMs).toISOString();
      const endIso = new Date(chunkEndMs).toISOString();
      segments.push({
        ...session,
        startTime: startIso,
        started_at: startIso,
        endTime: endIso,
        ended_at: endIso,
        durationSeconds: chunkSeconds,
        duration_seconds: chunkSeconds,
        credited_seconds: chunkSeconds,
        dateKey: toLocalDateKey(cursorDate),
        segmentStartMs: cursorMs,
        segmentEndMs: chunkEndMs,
        segmentSeconds: chunkSeconds,
      });
    }

    cursorMs = chunkEndMs;
  }

  return segments;
}

/**
 * Expands an array of sessions across local calendar midnights.
 */
export function expandSessionsByLocalDay<T extends SessionWithTime>(
  sessions: T[]
): LocalDaySessionSegment<T>[] {
  if (!Array.isArray(sessions) || sessions.length === 0) return [];
  const result: LocalDaySessionSegment<T>[] = [];
  for (const s of sessions) {
    const segs = splitSessionIntoLocalDaySegments(s);
    for (const seg of segs) {
      result.push(seg);
    }
  }
  return result;
}

/**
 * Expands sessions across local calendar midnights and applies the 4:00 AM late-night grace rule:
 * when a user had an active study day on D-2, logged nothing before midnight on D-1, and studied
 * during [00:00, graceHour) local time on D, those pre-graceHour segments are attributed to D-1
 * so stats charts, calendar cells, and reports stay consistent with streak tracking.
 */
export function expandSessionsWithLateNightGrace<T extends SessionWithTime>(
  sessions: T[],
  graceHour: number = LATE_NIGHT_GRACE_HOUR
): LocalDaySessionSegment<T>[] {
  const segments = expandSessionsByLocalDay(sessions).filter(
    (seg) => Boolean(seg.dateKey) && (seg.segmentSeconds || 0) > 0
  );
  if (segments.length === 0) return [];

  const isGraceSegment = (seg: LocalDaySessionSegment<T>): boolean => {
    const startMs =
      typeof seg.segmentStartMs === 'number' && !isNaN(seg.segmentStartMs)
        ? seg.segmentStartMs
        : null;
    return startMs !== null && new Date(startMs).getHours() < graceHour;
  };

  const dayMeta = new Map<
    string,
    { hasGrace: boolean; hasDaytime: boolean; segs: LocalDaySessionSegment<T>[] }
  >();

  for (const seg of segments) {
    const existing = dayMeta.get(seg.dateKey) || {
      hasGrace: false,
      hasDaytime: false,
      segs: [],
    };
    if (isGraceSegment(seg)) {
      existing.hasGrace = true;
    } else {
      existing.hasDaytime = true;
    }
    existing.segs.push(seg);
    dayMeta.set(seg.dateKey, existing);
  }

  const creditedDays = new Set<string>();
  const sortedDays = Array.from(dayMeta.keys()).sort();
  const result: LocalDaySessionSegment<T>[] = [];

  for (const dKey of sortedDays) {
    const meta = dayMeta.get(dKey)!;
    const prevKey = shiftLocalDateKey(dKey, -1);
    const prev2Key = shiftLocalDateKey(dKey, -2);
    const shouldBridgePrevDay =
      meta.hasGrace && !creditedDays.has(prevKey) && creditedDays.has(prev2Key);

    if (shouldBridgePrevDay) {
      creditedDays.add(prevKey);
      if (meta.hasDaytime) {
        creditedDays.add(dKey);
      }
      for (const seg of meta.segs) {
        result.push(isGraceSegment(seg) ? { ...seg, dateKey: prevKey } : seg);
      }
    } else {
      creditedDays.add(dKey);
      for (const seg of meta.segs) {
        result.push(seg);
      }
    }
  }

  return result;
}
