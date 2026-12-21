'use client';

import { useEffect, useRef, useCallback } from 'react';

export type SWMessage =
  | { type: 'TIMER_START';  startTime: number; elapsed?: number; subject?: string; mode?: string; target?: number | null; hidden?: boolean }
  | { type: 'TIMER_RESUME'; startTime: number; elapsed?: number; subject?: string; hidden?: boolean }
  | { type: 'TIMER_PAUSE';  elapsed: number }
  | { type: 'TIMER_STOP' }
  | { type: 'TIMER_TICK';   startTime?: number; elapsed: number; subject?: string }
  | { type: 'APP_HIDDEN' }
  | { type: 'APP_VISIBLE' }
  | { type: 'PING' }
  | { type: 'CACHE_CURRENT_ASSETS'; urls: string[]; shellUrls?: string[] };

type SWCallback = (msg: MessageEvent) => void;

/**
 * Registers /sw.js and provides:
 * - `postToSW(msg)` — send a typed message to the service worker
 * - `requestNotificationPermission()` — request notification permission
 * - `notificationPermission` ref value
 */
export function useServiceWorker(onMessage?: SWCallback) {
  const swReadyRef = useRef(false);

  // Register SW and keep online shell + lazy chunks cached for seamless offline launches
  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;

    let delayedCacheTimer: ReturnType<typeof setTimeout> | null = null;
    let prefetchTimer: ReturnType<typeof setTimeout> | null = null;

    const pushNativeShellSnapshot = async () => {
      try {
        const bridge = (window as any).AndroidFullscreenBridge;
        if (!bridge || typeof bridge.saveCachedShellHtml !== 'function') return;

        let html = '';
        if ('caches' in window) {
          try {
            const keys = await caches.keys();
            const shellKey = keys.find((k) => k.startsWith('studyio-shell-'));
            if (shellKey) {
              const cache = await caches.open(shellKey);
              const hit = (await cache.match('/')) || (await cache.match('/dashboard'));
              if (hit) {
                html = await hit.text();
              }
            }
          } catch {}
        }

        // Fallback: if SW shell cache isn't populated yet while online, fetch current route HTML
        if ((!html || !html.includes('/_next/static/')) && navigator.onLine) {
          try {
            const res = await fetch(window.location.pathname || '/', { credentials: 'include', cache: 'no-store' });
            if (res.ok) {
              const fetched = await res.text();
              if (fetched && fetched.includes('/_next/static/')) {
                html = fetched;
              }
            }
          } catch {}
        }

        if (html && html.includes('/_next/static/')) {
          // Ensure every /_next/static/ chunk referenced by this HTML is cached in SW static cache before saving shell
          if ('caches' in window && navigator.onLine) {
            try {
              const keys = await caches.keys();
              const staticKey = keys.find((k) => k.startsWith('studyio-static-')) || 'studyio-static-v13';
              const staticCache = await caches.open(staticKey);
              const matches = html.match(/\/_next\/static\/[^"'\s<>)]+/g) || [];
              const uniqueChunks = Array.from(new Set(matches));
              await Promise.allSettled(
                uniqueChunks.map(async (chunkPath) => {
                  const hit = await staticCache.match(chunkPath);
                  if (!hit) {
                    const cRes = await fetch(chunkPath);
                    if (cRes && cRes.status === 200) {
                      await staticCache.put(chunkPath, cRes);
                    }
                  }
                })
              );
            } catch {}
          }
          bridge.saveCachedShellHtml(html);
        }
      } catch {}
    };

    // Save native shell snapshot immediately on online mount (don't wait for SW ready)
    if (typeof navigator === 'undefined' || navigator.onLine) {
      void pushNativeShellSnapshot();
    }

    const collectLoadedAssetUrls = (): string[] => {
      const urlSet = new Set<string>();
      try {
        const entries =
          typeof performance !== 'undefined' && performance.getEntriesByType
            ? performance.getEntriesByType('resource')
            : [];
        for (const e of entries) {
          const u = e.name;
          if (
            u.includes('/_next/static/') ||
            u.includes('/audio/') ||
            u.includes('/ranks/') ||
            u.includes('/images/ranks/') ||
            u.includes('/images/avatars/') ||
            u.includes('fonts.googleapis.com') ||
            u.includes('fonts.gstatic.com')
          ) {
            urlSet.add(u);
          }
        }
        document.querySelectorAll('script[src], link[rel="stylesheet"][href]').forEach((el) => {
          const attr = el.getAttribute('src') || el.getAttribute('href');
          if (!attr) return;
          const abs = new URL(attr, window.location.origin).toString();
          if (abs.includes('/_next/static/') || abs.includes('fonts.googleapis.com')) {
            urlSet.add(abs);
          }
        });
      } catch {}
      return Array.from(urlSet);
    };

    const syncLoadedAssetsToSW = (reg: ServiceWorkerRegistration) => {
      try {
        const urls = collectLoadedAssetUrls();
        const sw = navigator.serviceWorker.controller || reg.active;
        sw?.postMessage({
          type: 'CACHE_CURRENT_ASSETS',
          urls,
          shellUrls: [window.location.pathname || '/', '/', '/dashboard'],
        });
        void pushNativeShellSnapshot();
      } catch {}
    };

    const prefetchDashboardTabsWhenOnline = async (reg: ServiceWorkerRegistration) => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      await Promise.allSettled([
        import('../components/todo/TasksOverview'),
        import('../components/analytics/AnalyticsDashboard'),
        import('../components/leaderboard/MonthlyLeaderboard'),
        import('../components/rooms/StudyRoomsTab'),
        import('../components/common/SettingsTabContent'),
        import('../components/common/ProfileModal'),
        import('../components/common/SettingsModal'),
        import('../components/timer/FocusModeModal'),
      ]);
      syncLoadedAssetsToSW(reg);
    };

    navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((reg) => {
        swReadyRef.current = true;
        console.log('[SW] Registered, scope:', reg.scope);
        return navigator.serviceWorker.ready;
      })
      .then((reg) => {
        syncLoadedAssetsToSW(reg);
        // Second pass after dynamic chunks (StudyDashboard, StudyTimer, tabs) finish loading
        delayedCacheTimer = setTimeout(() => syncLoadedAssetsToSW(reg), 2500);
        // Warm all main tab/modal chunks when idle online so offline tabs match the online UI cleanly
        prefetchTimer = setTimeout(() => {
          void prefetchDashboardTabsWhenOnline(reg);
        }, 4000);
      })
      .catch((err) => {
        console.warn('[SW] Registration failed:', err);
      });

    const handleRefreshSwCache = () => {
      navigator.serviceWorker.ready
        .then((reg) => {
          reg.update().catch(() => {});
          syncLoadedAssetsToSW(reg);
        })
        .catch(() => {});
    };
    window.addEventListener('studyio:refresh-sw-cache', handleRefreshSwCache);

    // Listen for messages from SW (e.g. SW_PAUSE_TIMER)
    const handler = (event: MessageEvent) => {
      onMessage?.(event);
    };
    navigator.serviceWorker.addEventListener('message', handler);
    return () => {
      if (delayedCacheTimer) clearTimeout(delayedCacheTimer);
      if (prefetchTimer) clearTimeout(prefetchTimer);
      window.removeEventListener('studyio:refresh-sw-cache', handleRefreshSwCache);
      navigator.serviceWorker.removeEventListener('message', handler);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const postToSW = useCallback((msg: SWMessage) => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
    const controller = navigator.serviceWorker.controller;
    if (controller) {
      controller.postMessage(msg);
    }
  }, []);

  const requestNotificationPermission = useCallback(async (): Promise<NotificationPermission> => {
    if (typeof window === 'undefined' || !('Notification' in window)) return 'denied';
    if (Notification.permission === 'granted') return 'granted';
    if (Notification.permission === 'denied') return 'denied';
    const result = await Notification.requestPermission();
    return result;
  }, []);

  return { postToSW, requestNotificationPermission };
}
