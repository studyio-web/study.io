'use client';

import { useState, useRef, useCallback, useEffect } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  PRO_CONFIRM_POLL_INTERVAL_MS,
  PRO_CONFIRM_MAX_WAIT_MS,
  ServerProSnapshot,
  BillingPlanReceiptInput,
  detectPaymentReturnUrl,
  isEligibleForProWelcome,
  fetchServerProConfirmationSnapshot,
  claimProWelcomeOnServer,
  markProWelcomeSeenOnServer,
} from '../lib/proWelcome';

export type ProWelcomePhase = 'idle' | 'confirming' | 'timeout' | 'thank_you';

export interface PlansReceiptData {
  configured?: boolean;
  monthly?: BillingPlanReceiptInput | null;
  yearly?: BillingPlanReceiptInput | null;
}

export interface UseProWelcomeFlowOptions {
  userId?: string | null;
  isRealUser: boolean;
  supabase: SupabaseClient | null;
  onConfirmedLiveRefresh: (snapshot: ServerProSnapshot) => Promise<void> | void;
}

export interface ProWelcomeFlowState {
  phase: ProWelcomePhase;
  snapshot: ServerProSnapshot | null;
  plansData: PlansReceiptData | null;
  isManualRefreshing: boolean;
  notifyInitialServerEntitlement: (confirmedPro: boolean) => void;
  notifyServerProSnapshot: (snapshot: ServerProSnapshot, fromCheckout?: boolean) => Promise<void>;
  beginCheckoutConfirmation: () => void;
  manualRefresh: () => Promise<void>;
  dismiss: () => Promise<void>;
}

/**
 * Coordinates post-purchase server confirmation (2s polling up to 30s),
 * atomic cross-device seen-flag claiming, and Thank You state transitions
 * purely as a UI controller reading server state.
 */
export function useProWelcomeFlow({
  userId,
  isRealUser,
  supabase,
  onConfirmedLiveRefresh,
}: UseProWelcomeFlowOptions): ProWelcomeFlowState {
  const [phase, setPhase] = useState<ProWelcomePhase>('idle');
  const [snapshot, setSnapshot] = useState<ServerProSnapshot | null>(null);
  const [plansData, setPlansData] = useState<PlansReceiptData | null>(null);
  const [isManualRefreshing, setIsManualRefreshing] = useState(false);

  const phaseRef = useRef<ProWelcomePhase>('idle');
  phaseRef.current = phase;

  const wasAlreadyProRef = useRef<boolean>(false);
  const hasResolvedInitialProRef = useRef<boolean>(false);
  const initiatedCheckoutRef = useRef<boolean>(false);
  const hasPaymentReturnIntentRef = useRef<boolean>(false);
  const initialUrlIntentRef = useRef(
    typeof window !== 'undefined'
      ? detectPaymentReturnUrl(window.location.search, window.location.hash)
      : { intent: 'none' as const, purchaseIdHint: null }
  );
  const isClaimingRef = useRef<boolean>(false);
  const activePurchaseIdRef = useRef<string | null>(null);
  const pollIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const pollDeadlineRef = useRef<number>(0);

  const stopPolling = useCallback(() => {
    if (pollIntervalRef.current) {
      clearInterval(pollIntervalRef.current);
      pollIntervalRef.current = null;
    }
  }, []);

  // Load real plan metadata (name/price/period) for receipt display if configured
  const loadPlansIfNeeded = useCallback(async () => {
    if (plansData) return;
    try {
      const res = await fetch('/api/billing/plans');
      if (res.ok) {
        const json = (await res.json()) as PlansReceiptData;
        setPlansData(json);
      }
    } catch {
      // Receipt gracefully hides unavailable price fields
    }
  }, [plansData]);

  // Reset all session-scoped flow state when user changes or signs out
  useEffect(() => {
    stopPolling();
    wasAlreadyProRef.current = false;
    hasResolvedInitialProRef.current = false;
    initiatedCheckoutRef.current = false;
    hasPaymentReturnIntentRef.current = false;
    isClaimingRef.current = false;
    activePurchaseIdRef.current = null;
    setPhase('idle');
    setSnapshot(null);
  }, [userId, stopPolling]);

  const tryClaimAndPresent = useCallback(
    async (candidate: ServerProSnapshot, fromCheckout: boolean): Promise<'shown' | 'claiming' | 'ineligible' | 'already_seen'> => {
      if (!supabase || !userId || !isRealUser) return 'ineligible';

      const eligible = isEligibleForProWelcome({
        snapshot: candidate,
        wasAlreadyProBeforeSession: wasAlreadyProRef.current,
        initiatedCheckoutInSession: fromCheckout || initiatedCheckoutRef.current,
        hasPaymentReturnIntent: hasPaymentReturnIntentRef.current,
        seenForOverride: candidate.seenFor,
      });

      if (!eligible || !candidate.purchaseId) {
        return 'ineligible';
      }

      if (isClaimingRef.current) return 'claiming';
      isClaimingRef.current = true;

      try {
        // Refresh Pro state across the entire app behind the window BEFORE/AS it opens
        await Promise.all([
          Promise.resolve(onConfirmedLiveRefresh(candidate)),
          loadPlansIfNeeded(),
        ]);

        const claimRes = await claimProWelcomeOnServer(supabase, userId, candidate.purchaseId);
        if (!claimRes.claimed) {
          stopPolling();
          if (phaseRef.current === 'confirming') {
            setPhase('idle');
          }
          return 'already_seen';
        }

        activePurchaseIdRef.current = candidate.purchaseId;
        stopPolling();
        setSnapshot({
          ...candidate,
          seenFor: candidate.purchaseId,
        });
        setPhase('thank_you');
        return 'shown';
      } finally {
        isClaimingRef.current = false;
      }
    },
    [supabase, userId, isRealUser, onConfirmedLiveRefresh, loadPlansIfNeeded, stopPolling]
  );

  const runServerPollOnce = useCallback(async () => {
    if (!supabase || !userId || !isRealUser) return;
    let snap = await fetchServerProConfirmationSnapshot(supabase, userId);

    if (!snap.isConfirmedPro) {
      // Fallback: ask server to sync/recover any captured Razorpay order for this user
      try {
        const headers: Record<string, string> = {};
        const { data: sess } = await supabase.auth.getSession();
        if (sess?.session?.access_token) {
          headers['Authorization'] = `Bearer ${sess.session.access_token}`;
        }
        const syncRes = await fetch('/api/billing/sync', { method: 'POST', headers });
        if (syncRes.ok) {
          const syncJson = await syncRes.json().catch(() => null);
          if (syncJson?.isPremium) {
            snap = await fetchServerProConfirmationSnapshot(supabase, userId);
          }
        }
      } catch {}
    }

    if (snap.isConfirmedPro) {
      const outcome = await tryClaimAndPresent(snap, initiatedCheckoutRef.current);
      if (outcome === 'shown' || outcome === 'claiming') {
        return;
      }
      // Confirmed on server but already seen or ineligible (e.g., already-Pro user / renewal)
      stopPolling();
      if (phaseRef.current === 'confirming') {
        setPhase('idle');
      }
      return;
    }

    if (pollDeadlineRef.current > 0 && Date.now() >= pollDeadlineRef.current) {
      stopPolling();
      if (phaseRef.current === 'confirming') {
        setPhase('timeout');
      }
    }
  }, [supabase, userId, isRealUser, tryClaimAndPresent, stopPolling]);

  const startConfirmPolling = useCallback(() => {
    if (!supabase || !userId || !isRealUser) return;
    stopPolling();
    setPhase('confirming');
    pollDeadlineRef.current = Date.now() + PRO_CONFIRM_MAX_WAIT_MS;

    // Immediate first check
    void runServerPollOnce();

    pollIntervalRef.current = setInterval(() => {
      void runServerPollOnce();
    }, PRO_CONFIRM_POLL_INTERVAL_MS);
  }, [supabase, userId, isRealUser, stopPolling, runServerPollOnce]);

  // Detect URL return parameters (?payment=success, ?razorpay_payment_id=..., etc.) on mount
  useEffect(() => {
    if (typeof window === 'undefined' || !userId || !isRealUser || !supabase) return;

    const currentUrlCheck = detectPaymentReturnUrl(window.location.search, window.location.hash);
    const { intent } =
      currentUrlCheck.intent !== 'none' ? currentUrlCheck : initialUrlIntentRef.current;

    if (intent === 'failed_or_canceled') {
      hasPaymentReturnIntentRef.current = false;
      return;
    }

    if (intent === 'return') {
      hasPaymentReturnIntentRef.current = true;
      startConfirmPolling();
    }
  }, [userId, isRealUser, supabase, startConfirmPolling]);

  useEffect(() => {
    return () => stopPolling();
  }, [stopPolling]);

  const notifyInitialServerEntitlement = useCallback((confirmedPro: boolean) => {
    if (!hasResolvedInitialProRef.current) {
      hasResolvedInitialProRef.current = true;
      wasAlreadyProRef.current = confirmedPro;
    }
  }, []);

  const notifyServerProSnapshot = useCallback(
    async (snap: ServerProSnapshot, fromCheckout: boolean = false) => {
      if (!hasResolvedInitialProRef.current) {
        hasResolvedInitialProRef.current = true;
        wasAlreadyProRef.current = snap.isConfirmedPro;
      }

      if (phaseRef.current === 'thank_you') return;
      if (!snap.isConfirmedPro) return;

      const outcome = await tryClaimAndPresent(snap, fromCheckout);
      if (outcome === 'ineligible' && phaseRef.current === 'confirming' && snap.seenFor === snap.purchaseId) {
        stopPolling();
        setPhase('idle');
      }
    },
    [tryClaimAndPresent, stopPolling]
  );

  const beginCheckoutConfirmation = useCallback(() => {
    initiatedCheckoutRef.current = true;
    hasPaymentReturnIntentRef.current = true;
    if (hasResolvedInitialProRef.current && !wasAlreadyProRef.current) {
      wasAlreadyProRef.current = false;
    }
    startConfirmPolling();
  }, [startConfirmPolling]);

  const manualRefresh = useCallback(async () => {
    if (!supabase || !userId || !isRealUser || isManualRefreshing) return;
    setIsManualRefreshing(true);
    try {
      const headers: Record<string, string> = {};
      try {
        const { data: sess } = await supabase.auth.getSession();
        if (sess?.session?.access_token) {
          headers['Authorization'] = `Bearer ${sess.session.access_token}`;
        }
      } catch {}
      await fetch('/api/billing/sync', { method: 'POST', headers }).catch(() => {});
      const snap = await fetchServerProConfirmationSnapshot(supabase, userId);
      if (snap.isConfirmedPro) {
        const outcome = await tryClaimAndPresent(snap, true);
        if (outcome === 'already_seen') {
          setPhase('idle');
        }
      }
    } finally {
      setIsManualRefreshing(false);
    }
  }, [supabase, userId, isRealUser, isManualRefreshing, tryClaimAndPresent]);

  const dismiss = useCallback(async () => {
    stopPolling();
    const pid = activePurchaseIdRef.current || snapshot?.purchaseId || null;
    setPhase('idle');
    if (pid && supabase && userId && isRealUser) {
      await markProWelcomeSeenOnServer(supabase, userId, pid);
    }
  }, [stopPolling, snapshot?.purchaseId, supabase, userId, isRealUser]);

  return {
    phase,
    snapshot,
    plansData,
    isManualRefreshing,
    notifyInitialServerEntitlement,
    notifyServerProSnapshot,
    beginCheckoutConfirmation,
    manualRefresh,
    dismiss,
  };
}
