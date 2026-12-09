'use client';

import React, { useEffect, useState, useRef, useCallback } from 'react';
import { useAuth } from '../../context/AuthContext';
import { Capacitor } from '@capacitor/core';
import { ArrowRightLeft, Layers } from 'lucide-react';
import { Logo } from '../Logo';
import { soundFx } from '../../lib/audio';

interface TabLockData {
  tabId: string;
  userId: string;
  lastHeartbeat: number;
  createdAt: number;
}

export function SingleTabGuard() {
  const { user, isAuthenticated } = useAuth();

  const [isBlocked, setIsBlocked] = useState(false);
  const [isMounted, setIsMounted] = useState(false);

  const tabIdRef = useRef<string>('');
  const channelRef = useRef<BroadcastChannel | null>(null);
  const heartbeatTimerRef = useRef<NodeJS.Timeout | null>(null);
  const checkTimerRef = useRef<NodeJS.Timeout | null>(null);
  const isBlockedRef = useRef(false);

  // Keep isBlockedRef in sync
  useEffect(() => {
    isBlockedRef.current = isBlocked;
  }, [isBlocked]);

  // Generate a unique ID for this browser tab on mount
  useEffect(() => {
    setIsMounted(true);
    tabIdRef.current = `tab_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  }, []);

  const isNativeApp = useCallback(() => {
    if (typeof window === 'undefined') return false;
    return (
      Capacitor.isNativePlatform() ||
      Boolean((window as any).Capacitor?.isNativePlatform?.()) ||
      Boolean(
        navigator?.userAgent &&
          (navigator.userAgent.includes('StudyIoNativeApp') ||
            /StudyIoNativeApp/i.test(navigator.userAgent))
      )
    );
  }, []);

  // Claim leadership for this tab
  const claimActiveTab = useCallback(
    (channel: BroadcastChannel | null, userId: string) => {
      if (typeof window === 'undefined') return;
      const myTabId = tabIdRef.current;
      const storageKey = `studyio_active_tab_${userId}`;

      const lockData: TabLockData = {
        tabId: myTabId,
        userId,
        lastHeartbeat: Date.now(),
        createdAt: Date.now(),
      };

      try {
        localStorage.setItem(storageKey, JSON.stringify(lockData));
      } catch {}

      if (channel) {
        channel.postMessage({
          type: 'CLAIM_LEADERSHIP',
          tabId: myTabId,
          userId,
        });
      }

      setIsBlocked(false);
      try {
        window.dispatchEvent(new CustomEvent('studyio:tab-claimed-leadership', { detail: { tabId: myTabId, userId } }));
      } catch {}
    },
    []
  );

  useEffect(() => {
    // Only run on web browsers, never on native Android app
    if (!isMounted || typeof window === 'undefined' || isNativeApp()) {
      return;
    }

    // Only enforce when logged into an account and this tab is actually visible (never in prerendered/hidden tabs)
    if (!isAuthenticated || !user?.id || (typeof document !== 'undefined' && (document as any).prerendering)) {
      setIsBlocked(false);
      return;
    }

    const userId = user.id;
    const myTabId = tabIdRef.current;
    const storageKey = `studyio_active_tab_${userId}`;
    const channelName = `studyio_account_tabs_${userId}`;

    let channel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        channel = new BroadcastChannel(channelName);
        channelRef.current = channel;
      } catch (err) {
        console.warn('[SingleTabGuard] BroadcastChannel not supported:', err);
      }
    }

    // 1. Check existing lock in localStorage (do not block immediately if BroadcastChannel can verify liveness)
    const hasFreshExternalLock = () => {
      try {
        const raw = localStorage.getItem(storageKey);
        if (raw) {
          const lock: TabLockData = JSON.parse(raw);
          const now = Date.now();
          const isFresh = now - (lock.lastHeartbeat || 0) < 5500;
          if (lock.tabId && lock.tabId !== myTabId && isFresh) {
            return true;
          }
        }
      } catch {}

      return false;
    };

    const hasOtherActiveTab = hasFreshExternalLock();
    let pongReceived = false;
    let verifyLeaderTimer: ReturnType<typeof setTimeout> | null = null;

    if (!hasOtherActiveTab || !channel) {
      // Claim leadership if no other active tab holds a fresh lock (or BroadcastChannel cannot verify liveness)
      claimActiveTab(channel, userId);
    } else {
      // Ping the active tab to verify whether another visible tab is actually open
      channel.postMessage({
        type: 'PING_LEADER',
        fromTabId: myTabId,
        userId,
      });
      verifyLeaderTimer = setTimeout(() => {
        if (!pongReceived) {
          claimActiveTab(channel, userId);
        }
      }, 180);
    }

    // 2. BroadcastChannel Message Listener
    const handleBroadcastMessage = (event: MessageEvent) => {
      const data = event.data;
      if (!data || data.userId !== userId) return;

      switch (data.type) {
        case 'PING_LEADER':
          // Any non-blocked, non-prerendering active tab (including a backgrounded Tab 1) asserts leadership
          if (
            !isBlockedRef.current &&
            tabIdRef.current !== data.fromTabId &&
            (typeof document === 'undefined' || !(document as any).prerendering)
          ) {
            channel?.postMessage({
              type: 'PONG_LEADER',
              activeTabId: tabIdRef.current,
              userId,
            });
            // Update heartbeat in localStorage
            try {
              localStorage.setItem(
                storageKey,
                JSON.stringify({
                  tabId: tabIdRef.current,
                  userId,
                  lastHeartbeat: Date.now(),
                  createdAt: Date.now(),
                })
              );
            } catch {}
          }
          break;

        case 'PONG_LEADER':
          // Another live tab responded saying it is active
          if (data.activeTabId && data.activeTabId !== myTabId) {
            pongReceived = true;
            if (verifyLeaderTimer) {
              clearTimeout(verifyLeaderTimer);
              verifyLeaderTimer = null;
            }
            setIsBlocked(true);
            try {
              window.dispatchEvent(new CustomEvent('studyio:tab-lost-leadership', { detail: { tabId: myTabId, userId } }));
            } catch {}
          }
          break;

        case 'CLAIM_LEADERSHIP':
          // Another tab forcibly claimed leadership (e.g. user clicked "Use This Tab Instead")
          if (data.tabId && data.tabId !== myTabId) {
            setIsBlocked(true);
            try {
              window.dispatchEvent(new CustomEvent('studyio:tab-lost-leadership', { detail: { tabId: myTabId, userId } }));
            } catch {}
          }
          break;

        case 'TAB_CLOSED':
          // The other tab was closed; automatically unblock this tab and claim leadership
          if (data.closedTabId && data.closedTabId !== myTabId) {
            claimActiveTab(channel, userId);
          }
          break;

        default:
          break;
      }
    };

    if (channel) {
      channel.addEventListener('message', handleBroadcastMessage);
    }

    // 3. Heartbeat loop (every 2.5s)
    heartbeatTimerRef.current = setInterval(() => {
      if (!isBlockedRef.current) {
        // Active tab writes fresh heartbeat
        try {
          localStorage.setItem(
            storageKey,
            JSON.stringify({
              tabId: myTabId,
              userId,
              lastHeartbeat: Date.now(),
              createdAt: Date.now(),
            })
          );
        } catch {}
      } else {
        // Blocked tab checks if the active tab has gone stale/closed without sending TAB_CLOSED
        try {
          const raw = localStorage.getItem(storageKey);
          if (raw) {
            const lock: TabLockData = JSON.parse(raw);
            const now = Date.now();
            const isFresh = now - (lock.lastHeartbeat || 0) < 5500;
            if (!isFresh || lock.tabId === myTabId) {
              // Active tab died or closed; take over leadership
              claimActiveTab(channel, userId);
            }
          } else {
            claimActiveTab(channel, userId);
          }
        } catch {}
      }
    }, 2500);

    // 4. Release lock on tab close / navigation
    const handleUnload = () => {
      if (!isBlockedRef.current) {
        try {
          const raw = localStorage.getItem(storageKey);
          if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed.tabId === myTabId) {
              localStorage.removeItem(storageKey);
            }
          }
        } catch {}

        if (channel) {
          channel.postMessage({
            type: 'TAB_CLOSED',
            closedTabId: myTabId,
            userId,
          });
        }
      }
    };

    window.addEventListener('beforeunload', handleUnload);
    window.addEventListener('pagehide', handleUnload);

    return () => {
      window.removeEventListener('beforeunload', handleUnload);
      window.removeEventListener('pagehide', handleUnload);
      if (verifyLeaderTimer) clearTimeout(verifyLeaderTimer);
      if (heartbeatTimerRef.current) clearInterval(heartbeatTimerRef.current);
      if (checkTimerRef.current) clearInterval(checkTimerRef.current);
      if (channel) {
        channel.removeEventListener('message', handleBroadcastMessage);
        channel.close();
      }
    };
  }, [isAuthenticated, user?.id, isMounted, isNativeApp, claimActiveTab]);

  const handleTakeOver = () => {
    soundFx.resumeContext();
    if (!user?.id) return;
    claimActiveTab(channelRef.current, user.id);
  };

  // If tab is not blocked, render nothing (invisible guard)
  if (!isBlocked || !isAuthenticated) {
    return null;
  }

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-label="Open in another tab"
      className="fixed inset-0 z-[99999] bg-[#08090C]/95 backdrop-blur-xl flex items-center justify-center p-4 sm:p-6 select-none animate-in fade-in duration-200"
    >
      {/* Subtle ambient glow matching app accent */}
      <div
        className="absolute w-80 h-80 rounded-full blur-[120px] opacity-15 pointer-events-none"
        style={{ backgroundColor: 'var(--accent, #10b981)' }}
      />

      <div className="relative z-10 w-full max-w-[400px] rounded-3xl bg-[#0F1117] border border-white/[0.08] p-6 sm:p-7 shadow-2xl flex flex-col items-center text-center">
        {/* Brand + Dual-Tab Icon Header */}
        <div className="w-full flex items-center justify-between mb-6 pb-4 border-b border-white/[0.06]">
          <div className="flex items-center gap-2.5">
            <Logo className="w-7 h-7" />
            <span className="font-hud font-bold text-sm tracking-wide text-white">
              study.io
            </span>
          </div>
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/[0.04] border border-white/[0.08] text-[10px] font-hud-mono font-semibold tracking-widest uppercase text-slate-300">
            <span
              className="w-1.5 h-1.5 rounded-full animate-pulse"
              style={{ backgroundColor: 'var(--accent, #10b981)' }}
            />
            <span>Active Elsewhere</span>
          </div>
        </div>

        {/* Minimalist Icon */}
        <div
          className="w-14 h-14 rounded-2xl flex items-center justify-center border mb-4"
          style={{
            backgroundColor: 'color-mix(in srgb, var(--accent, #10b981) 10%, transparent)',
            borderColor: 'color-mix(in srgb, var(--accent, #10b981) 25%, transparent)',
            color: 'var(--accent, #10b981)',
          }}
        >
          <Layers className="w-6 h-6" />
        </div>

        {/* Title & Copy */}
        <h2 className="text-lg sm:text-xl font-hud font-bold tracking-wide text-white mb-2">
          Open in Another Tab
        </h2>

        <p className="text-xs sm:text-[13px] text-slate-400 leading-relaxed mb-4">
          Your session is currently active in another browser tab to keep timer tracking and XP in sync.
        </p>

        {/* Account Badge */}
        <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white/[0.03] border border-white/[0.07] text-xs text-slate-300 mb-6 max-w-full">
          <span
            className="w-2 h-2 rounded-full shrink-0"
            style={{ backgroundColor: 'var(--accent, #10b981)' }}
          />
          <span className="truncate font-medium text-white/90">
            {user?.email || user?.displayName || 'Active Account'}
          </span>
        </div>

        {/* Action Button */}
        <button
          type="button"
          onClick={handleTakeOver}
          className="w-full py-3.5 px-5 rounded-xl font-hud font-bold text-xs tracking-widest uppercase text-[#08090C] transition-all duration-200 active:scale-[0.98] flex items-center justify-center gap-2 cursor-pointer hover:brightness-110 shadow-lg"
          style={{
            backgroundColor: 'var(--accent, #10b981)',
            boxShadow: '0 8px 24px -6px color-mix(in srgb, var(--accent, #10b981) 45%, transparent)',
          }}
        >
          <ArrowRightLeft className="w-4 h-4 stroke-[2.2]" />
          <span>Use This Tab Instead</span>
        </button>

        <p className="mt-3 text-[11px] text-slate-500">
          Switching safely pauses the other tab.
        </p>
      </div>
    </div>
  );
}
