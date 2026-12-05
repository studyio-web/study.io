import { calculateSeasonRp } from './ranks';

export interface RawSessionInput {
  subjectId?: string;
  subjectName?: string;
  taskName?: string;
  notes?: string;
  userId: string;
}

export interface SplitSessionRecord {
  userId: string;
  subjectId?: string;
  subjectName?: string;
  taskName?: string;
  notes?: string;
  startTime: string; // ISO String
  endTime: string;   // ISO String
  durationSeconds: number;
  rpEarned: number;
  date: string;      // YYYY-MM-DD (local date)
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function formatLocalDateStr(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Generates a deterministic valid UUIDv4-formatted ID for split chunks beyond idx 0
 * so retries and offline outbox sync remain 100% idempotent per chunk.
 */
export function deriveSplitSessionId(baseUuid: string | null | undefined, chunkIndex: number): string {
  const cleanBase =
    baseUuid && UUID_REGEX.test(baseUuid)
      ? baseUuid.toLowerCase()
      : (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID().toLowerCase()
          : '00000000-0000-4000-8000-000000000000');

  if (chunkIndex === 0) {
    return cleanBase;
  }

  // Deterministically mix chunkIndex into the node/clock segments while preserving UUID v4 & RFC4122 variant nibbles
  const hexOnly = cleanBase.replace(/-/g, '');
  let h1 = 0x811c9dc5 ^ (chunkIndex * 0x9e3779b1);
  let h2 = 0x01000193 + (chunkIndex * 0x85ebca6b);
  for (let i = 0; i < hexOnly.length; i++) {
    const c = hexOnly.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 + c + i, 0x85ebca6b) >>> 0;
  }

  const tailHex =
    h1.toString(16).padStart(8, '0') +
    h2.toString(16).padStart(8, '0');

  const part1 = hexOnly.slice(0, 8);
  const part2 = hexOnly.slice(8, 12);
  const part3 = '4' + tailHex.slice(0, 3);
  const variantNibble = ((parseInt(tailHex[3], 16) & 0x3) | 0x8).toString(16);
  const part4 = variantNibble + tailHex.slice(4, 7);
  const part5 = (tailHex.slice(7, 16) + hexOnly.slice(20, 23)).padEnd(12, '0').slice(0, 12);

  return `${part1}-${part2}-${part3}-${part4}-${part5}`;
}

export function splitSessionAtMidnights(
  start: Date,
  end: Date,
  meta: RawSessionInput
): SplitSessionRecord[] {
  const startMs = start?.getTime?.();
  const endMs = end?.getTime?.();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return [];
  }

  const sessions: SplitSessionRecord[] = [];
  let currentCursor = new Date(startMs);

  while (currentCursor.getTime() < endMs) {
    // Find the next midnight in local time
    const nextMidnight = new Date(
      currentCursor.getFullYear(),
      currentCursor.getMonth(),
      currentCursor.getDate() + 1,
      0, 0, 0, 0
    );

    // Chunk end is either next midnight or the actual session end time
    const chunkEnd = nextMidnight.getTime() < endMs ? nextMidnight : new Date(endMs);
    const chunkSeconds = Math.floor((chunkEnd.getTime() - currentCursor.getTime()) / 1000);

    // Only emit chunks with at least 1 whole second so sub-second slivers across midnight
    // never produce bogus 0s/1s rows rejected by server validation
    if (chunkSeconds > 0) {
      const chunkRp = calculateSeasonRp(0, chunkSeconds);
      sessions.push({
        ...meta,
        startTime: currentCursor.toISOString(),
        endTime: chunkEnd.toISOString(),
        durationSeconds: chunkSeconds,
        rpEarned: chunkRp,
        date: formatLocalDateStr(currentCursor),
      });
    }

    // Move cursor to midnight (or end)
    currentCursor = new Date(chunkEnd.getTime());
  }

  return sessions;
}
