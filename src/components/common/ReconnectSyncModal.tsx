'use client';

import React, { useEffect, useRef, useState, useCallback } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Loader2, CheckCircle2, CloudUpload } from 'lucide-react';
import { flushSyncOutbox, getSyncOutboxQueue } from '../../lib/syncOutbox';
import { getSupabase } from '../../lib/supabase';

export interface ReconnectSyncDetail {
  register: (promise: Promise<unknown>) => void;
}

function hasAnyDirtyLocalStore(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith('studypulse_timetable_dirty_') && localStorage.getItem(k) === 'true') {
        return true;
      }
    }
  } catch {}
  return false;
}

/**
 * Displays an "Updating app" popup when returning online (or launching online with queued offline records)
 * and orchestrates a strict push-first sync so offline data is saved before pulling server state.
 */
export function ReconnectSyncModal() {
  const [phase, setPhase] = useState<'hidden' | 'updating' | 'done'>('hidden');
  const [statusNote, setStatusNote] = useState('Saving offline progress & updating cache...');
  const wasOfflineRef = useRef<boolean>(typeof navigator !== 'undefined' ? !navigator.onLine : false);
  const isSyncingRef = useRef<boolean>(false);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const runPushThenPull = useCallback(async (showUpdatingSpinner: boolean) => {
    if (isSyncingRef.current || typeof window === 'undefined') return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;

    isSyncingRef.current = true;
    if (hideTimerRef.current) {
      clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }

    try {
      const initialQueue = await getSyncOutboxQueue().catch(() => []);
      const pendingCount = initialQueue.length;
      const dirtyBefore = hasAnyDirtyLocalStore();
      const hasPendingWork = pendingCount > 0 || dirtyBefore;

      // Only show the updating spinner when returning from offline with actual offline data to save
      if (showUpdatingSpinner && hasPendingWork) {
        setStatusNote(
          pendingCount > 0
            ? `Saving ${pendingCount} offline record${pendingCount === 1 ? '' : 's'}...`
            : 'Saving offline progress & updating cache...'
        );
        setPhase('updating');
      }

      // 1. Ensure auth session token is warm before replaying writes
      try {
        const supabase = getSupabase();
        if (supabase) {
          await supabase.auth.getSession();
        }
      } catch {}

      // 2. Push all offline queues FIRST so server never overwrites local offline work
      await flushSyncOutbox().catch(() => {});

      const dirtyPromises: Promise<unknown>[] = [];
      window.dispatchEvent(
        new CustomEvent<ReconnectSyncDetail>('studyio:push-offline-dirty', {
          detail: {
            register: (p) => {
              if (p && typeof p.then === 'function') dirtyPromises.push(p);
            },
          },
        })
      );
      if (dirtyPromises.length > 0) {
        await Promise.allSettled(dirtyPromises);
      }

      // 3. Refresh SW/WebView cache silently for next offline open
      window.dispatchEvent(new CustomEvent('studyio:refresh-sw-cache'));

      // 4. Only AFTER push finishes cleanly, pull latest server snapshots (contexts merge remaining items cleanly)
      window.dispatchEvent(new CustomEvent('studyio:sync-pull-after-push'));

      // Only show the "App updated" notification when offline data actually got saved
      if (hasPendingWork) {
        const remainingQueue = await getSyncOutboxQueue().catch(() => []);
        const dirtyAfter = hasAnyDirtyLocalStore();
        const savedOutboxCount = Math.max(0, pendingCount - remainingQueue.length);
        const clearedDirtyStore = dirtyBefore && !dirtyAfter;
        const didActuallySave = savedOutboxCount > 0 || clearedDirtyStore;

        if (didActuallySave) {
          if (remainingQueue.length === 0 && !dirtyAfter) {
            setStatusNote('All offline data saved successfully');
          } else {
            setStatusNote(
              savedOutboxCount > 0
                ? `Saved ${savedOutboxCount} offline record${savedOutboxCount === 1 ? '' : 's'} (${remainingQueue.length} queued for retry)`
                : 'Offline data saved & synced'
            );
          }
          setPhase('done');
          hideTimerRef.current = setTimeout(() => {
            setPhase('hidden');
          }, 1800);
        } else {
          setPhase('hidden');
        }
      } else {
        setPhase('hidden');
      }
    } finally {
      isSyncingRef.current = false;
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleOffline = () => {
      wasOfflineRef.current = true;
    };

    const handleBackOnline = () => {
      const cameFromOffline = wasOfflineRef.current;
      wasOfflineRef.current = false;
      void runPushThenPull(cameFromOffline);
    };

    const handleVisibilityOrResume = () => {
      if (typeof navigator !== 'undefined' && navigator.onLine) {
        if (wasOfflineRef.current) {
          wasOfflineRef.current = false;
          void runPushThenPull(true);
        }
      } else {
        wasOfflineRef.current = true;
      }
    };

    window.addEventListener('offline', handleOffline);
    window.addEventListener('studyio:network-lost', handleOffline);
    window.addEventListener('online', handleBackOnline);
    window.addEventListener('studyio:network-restored', handleBackOnline);
    document.addEventListener('visibilitychange', handleVisibilityOrResume);

    let appStateHandle: { remove: () => Promise<void> } | null = null;
    import('@capacitor/app')
      .then(({ App }) =>
        App.addListener('appStateChange', ({ isActive }) => {
          if (isActive) handleVisibilityOrResume();
        })
      )
      .then((h) => {
        appStateHandle = h;
      })
      .catch(() => {});

    // Check on initial online boot whether offline recordings exist waiting to sync (silently unless something actually saves)
    if (typeof navigator !== 'undefined' && navigator.onLine) {
      void (async () => {
        const q = await getSyncOutboxQueue().catch(() => []);
        if (q.length > 0 || hasAnyDirtyLocalStore()) {
          void runPushThenPull(false);
        }
      })();
    }

    return () => {
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('studyio:network-lost', handleOffline);
      window.removeEventListener('online', handleBackOnline);
      window.removeEventListener('studyio:network-restored', handleBackOnline);
      document.removeEventListener('visibilitychange', handleVisibilityOrResume);
      appStateHandle?.remove?.().catch(() => {});
    };
  }, [runPushThenPull]);

  return (
    <AnimatePresence>
      {phase !== 'hidden' && (
        <motion.div
          initial={{ opacity: 0, y: -20, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -16, scale: 0.96 }}
          transition={{ duration: 0.22, ease: 'easeOut' }}
          role="status"
          aria-live="polite"
          className="fixed top-4 left-1/2 -translate-x-1/2 z-[9999] w-[min(92vw,360px)] pointer-events-auto"
          style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}
        >
          <div className="flex items-center gap-3 px-4 py-3 rounded-2xl bg-[var(--surface)]/95 backdrop-blur-xl border border-[var(--border)] shadow-2xl">
            <div className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 bg-emerald-500/15 border border-emerald-500/25 text-emerald-400">
              {phase === 'updating' ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <CheckCircle2 className="w-4 h-4" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold text-[var(--text)] leading-tight flex items-center gap-1.5">
                <span>{phase === 'updating' ? 'Updating app' : 'App updated'}</span>
                {phase === 'updating' && <CloudUpload className="w-3.5 h-3.5 text-emerald-400 shrink-0" />}
              </div>
              <p className="text-xs text-[var(--text-dim)] mt-0.5 truncate">{statusNote}</p>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
