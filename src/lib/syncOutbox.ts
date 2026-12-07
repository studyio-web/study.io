'use client';

import { db, OfflineOutboxEvent } from './db';
import { getSupabase } from './supabase';
import toast from 'react-hot-toast';

export interface SyncOutboxEvent {
  event_id: string;
  entity_type: 'timer' | 'task' | 'subject' | 'setting' | 'session';
  action: string;
  entity_id?: string;
  client_ts: string;
  updated_at: string;
  payload: Record<string, any>;
  attempts: number;
  last_attempt: number;
}

const SYNC_OUTBOX_STORAGE_KEY = 'studyio_sync_outbox';
const LISTENERS: Set<(hasPending: boolean) => void> = new Set();
let activeFlushPromise: Promise<void> | null = null;
let autoFlushRegistered = false;

function generateUUID(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function getLocalFallback(): SyncOutboxEvent[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(SYNC_OUTBOX_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function setLocalFallback(events: SyncOutboxEvent[]): void {
  if (typeof window === 'undefined') return;
  try {
    if (events.length === 0) {
      localStorage.removeItem(SYNC_OUTBOX_STORAGE_KEY);
    } else {
      localStorage.setItem(SYNC_OUTBOX_STORAGE_KEY, JSON.stringify(events));
    }
  } catch {}
}

/**
 * Read all queued sync events from Dexie and localStorage fallback
 */
export async function getSyncOutboxQueue(): Promise<SyncOutboxEvent[]> {
  if (typeof window === 'undefined') return [];

  const localEvents = getLocalFallback();
  try {
    if (db && db.outbox) {
      const records = (await db.outbox.orderBy('client_ts').toArray()) as SyncOutboxEvent[];
      if (records && records.length > 0) {
        if (localEvents.length === 0) return records;
        const seen = new Set(records.map((r) => r.event_id));
        const merged = [...records, ...localEvents.filter((e) => !seen.has(e.event_id))];
        return merged;
      }
    }
  } catch (err) {
    console.warn('[SyncOutbox] Dexie read error, falling back to localStorage:', err);
  }

  return localEvents;
}

/**
 * Persist queue to Dexie and localStorage
 */
async function saveSyncOutboxQueue(queue: SyncOutboxEvent[]): Promise<void> {
  setLocalFallback(queue);

  if (typeof window !== 'undefined' && db && db.outbox) {
    try {
      await db.outbox.clear();
      if (queue.length > 0) {
        await db.outbox.bulkAdd(queue as OfflineOutboxEvent[]);
      }
    } catch (err) {
      console.warn('[SyncOutbox] Dexie save error:', err);
    }
  }

  notifyListeners(queue.length > 0);
}

export function subscribeSyncOutbox(callback: (hasPending: boolean) => void): () => void {
  LISTENERS.add(callback);
  getSyncOutboxQueue().then((q) => callback(q.length > 0));
  return () => {
    LISTENERS.delete(callback);
  };
}

function notifyListeners(hasPending: boolean): void {
  LISTENERS.forEach((cb) => {
    try {
      cb(hasPending);
    } catch {}
  });
}

export async function hasPendingSyncEvents(): Promise<boolean> {
  const q = await getSyncOutboxQueue();
  return q.length > 0;
}

/**
 * Enqueue a sync event (tasks, subjects, settings, sessions)
 */
export async function enqueueSyncEvent(
  entity_type: SyncOutboxEvent['entity_type'],
  action: string,
  payload: Record<string, any>,
  entity_id?: string,
  updated_at?: string
): Promise<SyncOutboxEvent> {
  const event: SyncOutboxEvent = {
    event_id: generateUUID(),
    entity_type,
    action,
    entity_id,
    client_ts: new Date().toISOString(),
    updated_at: updated_at || payload.updated_at || new Date().toISOString(),
    payload,
    attempts: 0,
    last_attempt: 0,
  };

  const queue = await getSyncOutboxQueue();
  queue.push(event);
  await saveSyncOutboxQueue(queue);

  // If online, flush immediately
  if (typeof navigator !== 'undefined' && navigator.onLine) {
    flushSyncOutbox().catch(() => {});
  }

  return event;
}

/**
 * Remove an event from the outbox
 */
export async function dequeueSyncEvent(eventId: string): Promise<void> {
  const queue = (await getSyncOutboxQueue()).filter((e) => e.event_id !== eventId);
  await saveSyncOutboxQueue(queue);
}

/**
 * Flush all pending events in chronological order with exponential backoff
 */
export async function flushSyncOutbox(): Promise<void> {
  if (typeof window === 'undefined' || !navigator.onLine) return;
  if (activeFlushPromise) return activeFlushPromise;

  activeFlushPromise = (async () => {
    try {
      const queue = await getSyncOutboxQueue();
      if (queue.length === 0) return;

      const remaining: SyncOutboxEvent[] = [];

      for (let i = 0; i < queue.length; i++) {
        const event = queue[i];
        const now = Date.now();
        const attempts = event.attempts || 0;
        const backoffDelay = Math.min(30000, 1000 * Math.pow(2, attempts));
        if (now - (event.last_attempt || 0) < backoffDelay) {
          remaining.push(event);
          continue;
        }

        try {
          const headers: Record<string, string> = { 'Content-Type': 'application/json' };
          let supabaseClient: ReturnType<typeof getSupabase> | null = null;
          let currentSessionUserId: string | null = null;
          try {
            supabaseClient = getSupabase();
            if (supabaseClient) {
              const { data } = await supabaseClient.auth.getSession();
              if (data?.session?.access_token) {
                headers['Authorization'] = `Bearer ${data.session.access_token}`;
              }
              currentSessionUserId = data?.session?.user?.id || null;
            }
          } catch {}

          // Never replay an offline event queued under a different user account
          const eventUserId = typeof event.payload?.user_id === 'string' ? event.payload.user_id : undefined;
          if (
            eventUserId &&
            eventUserId !== 'guest' &&
            !eventUserId.startsWith('user-scholar') &&
            currentSessionUserId &&
            eventUserId !== currentSessionUserId
          ) {
            console.warn(`[SyncOutbox] Dropping cross-account event ${event.event_id} (${event.entity_type}:${event.action}) belonging to another user.`);
            continue;
          }
          if (event.entity_type === 'task' && !currentSessionUserId) {
            // Auth session not ready yet; defer without penalizing backoff attempts
            remaining.push(event);
            continue;
          }

          event.attempts = attempts + 1;
          event.last_attempt = now;

          let res = await fetch('/api/sync', {
          method: 'POST',
          headers,
          body: JSON.stringify(event),
        });

        if (res.status === 401 && supabaseClient) {
          try {
            const { data: refreshed } = await supabaseClient.auth.refreshSession();
            if (refreshed?.session?.access_token) {
              res = await fetch('/api/sync', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  Authorization: `Bearer ${refreshed.session.access_token}`,
                },
                body: JSON.stringify(event),
              });
            }
          } catch {}
        }

        if (res.ok) {
          const json = await res.json().catch(() => ({}));
          if (json && json.success === false && !json.rejected) {
            console.warn(`[SyncOutbox] Event ${event.event_id} (${event.entity_type}:${event.action}) reported failure despite 200 OK; retaining queue tail for retry.`, json.error);
            remaining.push(...queue.slice(i));
            break;
          }
          console.log(`[SyncOutbox] Event ${event.event_id} (${event.entity_type}:${event.action}) synced.`);

          const overlapAdjusted = Boolean(json.overlap_adjusted ?? json.result?.overlap_adjusted ?? json.result?.session?.overlap_adjusted);
          const overlapRemoved = Number(json.overlap_seconds_removed ?? json.result?.overlap_seconds_removed ?? json.result?.session?.overlap_seconds_removed ?? 0);

          if (overlapAdjusted && overlapRemoved > 0) {
            const mins = Math.max(1, Math.round(overlapRemoved / 60));
            toast(`Time adjusted: ${mins} min overlapped with another device and was counted once.`, {
              id: `sync-overlap-${event.event_id}`,
              icon: '⏱️',
              duration: 6000,
            });
          }

          if (json.rejected) {
            toast(`Sync note: ${json.reason || 'Server has newer updates'}`, {
              id: `sync-reject-${event.event_id}`,
              icon: 'ℹ️',
            });
          }

          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('studyio:reconnect-synced', { detail: { event, response: json } }));
          }
        } else if (res.status === 409) {
          // Version / conflict: dropped per last-write-wins
          console.warn(`[SyncOutbox] Event ${event.event_id} dropped by server conflict rule.`);
          toast('Sync update superseded by newer change', {
            id: `sync-conflict-${event.event_id}`,
            icon: 'ℹ️',
          });
        } else if (res.status === 400 || res.status === 422) {
          // Unprocessable entity or malformed payload, drop to prevent poison pill
          console.error(`[SyncOutbox] Event ${event.event_id} rejected permanently:`, res.status);
          toast.error(`Event sync error: ${event.entity_type}`, { id: `sync-err-${event.event_id}` });
        } else {
          // Transient error: retain this event and all subsequent queued events for backoff retry
          remaining.push(...queue.slice(i));
          break; // preserve FIFO order
        }
      } catch (networkErr) {
        console.warn(`[SyncOutbox] Network error on event ${event.event_id}:`, networkErr);
        remaining.push(...queue.slice(i));
        break; // stop loop while offline/unreachable without losing tail events
      }
    }

      await saveSyncOutboxQueue(remaining);
    } finally {
      activeFlushPromise = null;
    }
  })();

  return activeFlushPromise;
}

/**
 * Register global listeners for reconnect, visibilitychange and periodic backoff
 */
export function registerAutoSync(): void {
  if (autoFlushRegistered || typeof window === 'undefined') return;
  autoFlushRegistered = true;

  window.addEventListener('online', () => {
    flushSyncOutbox().catch(() => {});
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      flushSyncOutbox().catch(() => {});
    }
  });

  // Check periodically if pending events exist
  setInterval(() => {
    if (navigator.onLine) {
      flushSyncOutbox().catch(() => {});
    }
  }, 15000);
}
