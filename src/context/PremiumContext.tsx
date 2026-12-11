'use client';

import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useRef,
  ReactNode,
} from 'react';
import { useRouter } from 'next/navigation';
import { getSupabase } from '../lib/supabase';
import { useAuth } from './AuthContext';
import { PremiumModal } from '../components/premium/PremiumModal';
import { PremiumWelcomeModal } from '../components/premium/PremiumWelcomeModal';
import { getCachedUserState, saveCachedUserState, isRealUserAccount, hasValidCachedSession } from '../lib/userCache';
import { clearFlairCache } from '../lib/flair';
import { fetchServerProConfirmationSnapshot, ServerProSnapshot } from '../lib/proWelcome';
import { useProWelcomeFlow } from '../hooks/useProWelcomeFlow';

export interface PremiumContextType {
  isPremium: boolean;
  premiumUntil: string | null;
  plan: string | null;
  status: string;
  cancelAtCycleEnd: boolean;
  trialUsed: boolean;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
  autoRenew: boolean;
  loading: boolean;
  refresh: () => Promise<void>;
  openPremiumModal: () => void;
  closePremiumModal: () => void;
  isModalOpen: boolean;
  setImmediatePremium: (plan: string, premiumUntilDate: string) => void;
}

const PremiumContext = createContext<PremiumContextType | undefined>(undefined);

export function PremiumProvider({ children }: { children: ReactNode }) {
  const { user, refetchProfile } = useAuth();
  const router = useRouter();

  const [rawIsPremium, setRawIsPremium] = useState<boolean>(false);
  const [premiumUntilDate, setPremiumUntilDate] = useState<Date | null>(null);
  const [plan, setPlan] = useState<string | null>(null);
  const [status, setStatus] = useState<string>('none');
  const [cancelAtCycleEnd, setCancelAtCycleEnd] = useState<boolean>(false);
  const [trialUsed, setTrialUsed] = useState<boolean>(false);
  const [trialEndsAt, setTrialEndsAt] = useState<string | null>(null);
  const [currentPeriodEnd, setCurrentPeriodEnd] = useState<string | null>(null);
  const [autoRenew, setAutoRenew] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);
  const [isModalOpen, setIsModalOpen] = useState<boolean>(false);

  const hasLoadedEntitlementsRef = useRef<boolean>(false);
  const prevEntitlementRef = useRef<boolean>(false);
  const fetchEntitlementsRef = useRef<((isInitial?: boolean, force?: boolean) => Promise<void>) | null>(null);

  const handleConfirmedLiveRefresh = useCallback(
    async (snap: ServerProSnapshot) => {
      const targetUid = isRealUserAccount(user?.id) ? user.id : undefined;
      clearFlairCache(targetUid);
      if (targetUid) {
        saveCachedUserState({ userId: targetUid, isPro: true });
      }
      hasLoadedEntitlementsRef.current = true;
      prevEntitlementRef.current = true;
      setRawIsPremium(true);
      if (snap.plan) setPlan(snap.plan);
      if (snap.status) setStatus(snap.status);
      setCancelAtCycleEnd(snap.cancelAtCycleEnd);
      if (snap.premiumUntil) {
        const d = new Date(snap.premiumUntil);
        if (!isNaN(d.getTime())) {
          setPremiumUntilDate(d);
        }
      }
      setLoading(false);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('studyio:pro-confirmed', {
            detail: { userId: targetUid, plan: snap.plan },
          })
        );
      }
      await Promise.allSettled([
        refetchProfile(true),
        fetchEntitlementsRef.current ? fetchEntitlementsRef.current(false, true) : Promise.resolve(),
      ]);
    },
    [user?.id, refetchProfile]
  );

  const welcomeFlow = useProWelcomeFlow({
    userId: user?.id,
    isRealUser: isRealUserAccount(user?.id),
    supabase: getSupabase(),
    onConfirmedLiveRefresh: handleConfirmedLiveRefresh,
  });

  const {
    notifyInitialServerEntitlement,
    notifyServerProSnapshot,
    beginCheckoutConfirmation,
    dismiss: dismissWelcome,
  } = welcomeFlow;

  const welcomePhaseRef = useRef(welcomeFlow.phase);
  welcomePhaseRef.current = welcomeFlow.phase;

  // Hydrate cached user state on client mount to guarantee zero SSR hydration mismatch
  useEffect(() => {
    try {
      const cached = getCachedUserState(user?.id);
      if (cached && typeof cached.isPro === 'boolean') {
        const cachedUntil = cached.premiumUntil ? new Date(cached.premiumUntil) : null;
        const validUntil = cachedUntil instanceof Date && !isNaN(cachedUntil.getTime()) ? cachedUntil : null;
        const notExpired = !validUntil || validUntil.getTime() > Date.now();
        setRawIsPremium(cached.isPro && notExpired);
        if (validUntil) setPremiumUntilDate(validUntil);
        if (cached.plan !== undefined) setPlan(cached.plan);
        if (cached.subscriptionStatus) setStatus(cached.subscriptionStatus);
        if (typeof cached.cancelAtCycleEnd === 'boolean') setCancelAtCycleEnd(cached.cancelAtCycleEnd);
        if (typeof cached.trialUsed === 'boolean') setTrialUsed(cached.trialUsed);
        if (cached.trialEndsAt !== undefined) setTrialEndsAt(cached.trialEndsAt ?? null);
        if (cached.currentPeriodEnd !== undefined) setCurrentPeriodEnd(cached.currentPeriodEnd ?? null);
        if (typeof cached.autoRenew === 'boolean') setAutoRenew(cached.autoRenew);
        setLoading(false);
      }
    } catch {}
  }, [user?.id]);

  // Single error logging & in-flight deduplication guards
  const hasLoggedErrorRef = useRef(false);
  const inFlightEntitlementRef = useRef<Promise<void> | null>(null);
  const lastEntitlementFetchRef = useRef<number>(0);
  const hasAutoSyncedBillingRef = useRef(false);

  const fetchEntitlements = useCallback(async (isInitial = false, force = false) => {
    const supabase = getSupabase();
    if (!supabase) {
      setLoading(false);
      return;
    }

    if (inFlightEntitlementRef.current) {
      return inFlightEntitlementRef.current;
    }

    const now = Date.now();
    if (!force && now - lastEntitlementFetchRef.current < 4000) {
      if (isInitial) setLoading(false);
      return;
    }

    if (isInitial) {
      setLoading(true);
    }

    const runFetch = (async () => {
      try {
        // Avoid calling authenticated RPC when there is no active session
        let resolvedUid = isRealUserAccount(user?.id) ? user.id : '';
        if (!resolvedUid) {
          const { data: sessData } = await supabase.auth.getSession();
          if (!sessData?.session?.user) {
            const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;
            const cached = getCachedUserState();
            if ((isOffline || hasValidCachedSession()) && cached?.isPro) {
              setLoading(false);
              return;
            }
            setRawIsPremium(false);
            setPremiumUntilDate(null);
            setPlan(null);
            setStatus('none');
            setCancelAtCycleEnd(false);
            setTrialUsed(false);
            setTrialEndsAt(null);
            setCurrentPeriodEnd(null);
            setAutoRenew(false);
            setLoading(false);
            hasLoadedEntitlementsRef.current = false;
            prevEntitlementRef.current = false;
            return;
          }
          resolvedUid = sessData.session.user.id;
        }

        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          const cached = getCachedUserState(resolvedUid);
          if (cached && typeof cached.isPro === 'boolean') {
            setRawIsPremium(cached.isPro);
          }
          setLoading(false);
          return;
        }

        lastEntitlementFetchRef.current = Date.now();
        const { data, error } = await supabase.rpc('get_my_entitlements');
      console.log('[usePremium] Raw RPC response:', { data, error });

      let row = Array.isArray(data) ? data[0] : data;
      let resolvedError = error;

      let subDetails: Record<string, any> | null = null;
      let profileDetails: Record<string, any> | null = null;

      if (resolvedUid) {
        try {
          const [subRes, profRes] = await Promise.all([
            supabase
              .from('subscriptions')
              .select(
                'plan, status, subscription_status, premium_until, trial_used, trial_ends_at, current_period_end, auto_renew, cancel_at_cycle_end, cancel_at_period_end'
              )
              .eq('user_id', resolvedUid)
              .maybeSingle(),
            supabase
              .from('profiles')
              .select(
                'trial_used, subscription_status, trial_ends_at, current_period_end, auto_renew, cancel_at_period_end'
              )
              .eq('id', resolvedUid)
              .maybeSingle(),
          ]);

          if (!subRes.error && subRes.data) {
            subDetails = subRes.data;
          } else if (subRes.error?.code === '42703') {
            const legacySubRes = await supabase
              .from('subscriptions')
              .select('plan, status, premium_until, cancel_at_cycle_end')
              .eq('user_id', resolvedUid)
              .maybeSingle();
            if (!legacySubRes.error && legacySubRes.data) {
              subDetails = legacySubRes.data;
            }
          }

          if (!profRes.error && profRes.data) {
            profileDetails = profRes.data;
          }
        } catch {}
      }

      // Fallback or status enrichment from subscriptions row (covers trialing / halted / cancelled unexpired windows)
      if (subDetails && (resolvedError || !row?.is_premium)) {
        const subStatus = String(
          subDetails.subscription_status || subDetails.status || ''
        )
          .trim()
          .toLowerCase();
        const subUntil = subDetails.premium_until ? new Date(subDetails.premium_until) : null;
        const subUntilValid = subUntil instanceof Date && !isNaN(subUntil.getTime());
        const subUnexpired = subUntilValid ? subUntil.getTime() > Date.now() : false;
        const unexpiredGraceStatuses = new Set([
          'active',
          'authenticated',
          'trialing',
          'pending',
          'halted',
          'cancelled',
          'canceled',
          'completed',
        ]);
        const subIsPremium =
          unexpiredGraceStatuses.has(subStatus) &&
          (subUntilValid
            ? subUnexpired
            : subStatus === 'active' || subStatus === 'authenticated');

        if (subIsPremium) {
          row = {
            is_premium: true,
            plan: subDetails.plan ?? row?.plan ?? null,
            status: subDetails.subscription_status ?? subDetails.status ?? row?.status ?? 'active',
            premium_until: subDetails.premium_until ?? row?.premium_until ?? null,
            cancel_at_cycle_end: Boolean(
              subDetails.cancel_at_period_end ?? subDetails.cancel_at_cycle_end
            ),
          };
          resolvedError = null;
        } else if (resolvedError) {
          row = {
            is_premium: false,
            plan: subDetails.plan ?? null,
            status: subDetails.subscription_status ?? subDetails.status ?? 'none',
            premium_until: subDetails.premium_until ?? null,
            cancel_at_cycle_end: Boolean(
              subDetails.cancel_at_period_end ?? subDetails.cancel_at_cycle_end
            ),
          };
          resolvedError = null;
        }
      }

      if (resolvedError) {
        if (!hasLoggedErrorRef.current) {
          console.warn('[usePremium] get_my_entitlements error:', resolvedError);
          hasLoggedErrorRef.current = true;
        }
        // Preserve cached Pro entitlement on transient network/RPC errors instead of resetting to free
        const cached = getCachedUserState(resolvedUid);
        if (cached && typeof cached.isPro === 'boolean') {
          setRawIsPremium(cached.isPro);
        } else if (isInitial && (typeof navigator === 'undefined' || navigator.onLine)) {
          setRawIsPremium(false);
          setPremiumUntilDate(null);
          setPlan(null);
          setStatus('none');
          setCancelAtCycleEnd(false);
        }
      } else {
        hasLoggedErrorRef.current = false;
        console.log('[usePremium] Parsed entitlement row:', row);

        // Map snake_case columns to app's names:
        const serverIsPremium = Boolean(row?.is_premium);
        const parsedUntil = row?.premium_until ? new Date(row.premium_until) : null;
        const isValidDate = parsedUntil instanceof Date && !isNaN(parsedUntil.getTime());
        const mappedPlan = subDetails?.plan ?? row?.plan ?? null;
        const mappedStatus =
          subDetails?.subscription_status ??
          profileDetails?.subscription_status ??
          row?.status ??
          'none';
        const mappedCancelAtCycleEnd = Boolean(
          subDetails?.cancel_at_period_end ??
            subDetails?.cancel_at_cycle_end ??
            profileDetails?.cancel_at_period_end ??
            row?.cancel_at_cycle_end
        );
        const mappedTrialUsed = Boolean(
          profileDetails?.trial_used || subDetails?.trial_used
        );
        const mappedTrialEndsAt =
          subDetails?.trial_ends_at ?? profileDetails?.trial_ends_at ?? null;
        const mappedCurrentPeriodEnd =
          subDetails?.current_period_end ??
          profileDetails?.current_period_end ??
          (isValidDate ? parsedUntil.toISOString() : null);
        const mappedAutoRenew =
          typeof subDetails?.auto_renew === 'boolean'
            ? subDetails.auto_renew
            : typeof profileDetails?.auto_renew === 'boolean'
            ? profileDetails.auto_renew
            : Boolean(row?.is_premium && !mappedCancelAtCycleEnd);

        // Trust the server's is_premium value.
        // The only local check allowed is: if premiumUntil is a VALID date (not NaN)
        // and current time is past it, treat user as free.
        // An unparseable or missing date must never turn a premium user into a free one.
        let isPrem = serverIsPremium;
        if (serverIsPremium && isValidDate && parsedUntil.getTime() <= Date.now()) {
          isPrem = false;
        }

        console.log('[usePremium] Computed entitlement state:', {
          serverIsPremium,
          isPrem,
          parsedUntil,
          isValidDate,
          mappedPlan,
          mappedStatus,
          mappedCancelAtCycleEnd,
        });

        const wasLoaded = hasLoadedEntitlementsRef.current;
        const prevIsPrem = prevEntitlementRef.current;
        if (!wasLoaded) {
          notifyInitialServerEntitlement(isPrem);
        }
        hasLoadedEntitlementsRef.current = true;
        prevEntitlementRef.current = isPrem;

        setRawIsPremium(isPrem);
        saveCachedUserState({
          userId: resolvedUid || undefined,
          isPro: isPrem,
          premiumUntil: isValidDate ? parsedUntil.toISOString() : null,
          plan: mappedPlan,
          subscriptionStatus: mappedStatus,
          cancelAtCycleEnd: mappedCancelAtCycleEnd,
          trialUsed: mappedTrialUsed,
          trialEndsAt: mappedTrialEndsAt,
          currentPeriodEnd: mappedCurrentPeriodEnd,
          autoRenew: mappedAutoRenew,
        });
        if (!isPrem) {
          clearFlairCache(resolvedUid || undefined);
        }
        setPremiumUntilDate(isValidDate ? parsedUntil : null);
        setPlan(mappedPlan);
        setStatus(mappedStatus);
        setCancelAtCycleEnd(mappedCancelAtCycleEnd);
        setTrialUsed(mappedTrialUsed);
        setTrialEndsAt(mappedTrialEndsAt);
        setCurrentPeriodEnd(mappedCurrentPeriodEnd);
        setAutoRenew(mappedAutoRenew);

        // If Pro confirmed cleanly during an active session (transition from free -> Pro or while confirming), check Welcome eligibility
        if (
          isPrem &&
          resolvedUid &&
          ((wasLoaded && !prevIsPrem) || welcomePhaseRef.current === 'confirming')
        ) {
          fetchServerProConfirmationSnapshot(supabase, resolvedUid)
            .then((snap) => notifyServerProSnapshot(snap, false))
            .catch(() => {});
        } else if (
          !isPrem &&
          resolvedUid &&
          !hasAutoSyncedBillingRef.current &&
          (typeof navigator === 'undefined' || navigator.onLine)
        ) {
          // One-time silent check to recover any captured Razorpay payment that failed client verification
          hasAutoSyncedBillingRef.current = true;
          supabase.auth
            .getSession()
            .then(({ data: sess }) => {
              const headers: Record<string, string> = {};
              if (sess?.session?.access_token) {
                headers['Authorization'] = `Bearer ${sess.session.access_token}`;
              }
              return fetch('/api/billing/sync', { method: 'POST', headers });
            })
            .then((r) => (r.ok ? r.json() : null))
            .then((syncJson) => {
              if (syncJson?.isPremium && fetchEntitlementsRef.current) {
                void fetchEntitlementsRef.current(false, true);
              }
            })
            .catch(() => {});
        }
      }
    } catch (err) {
      if (!hasLoggedErrorRef.current) {
        console.warn('[usePremium] Exception fetching entitlements:', err);
        hasLoggedErrorRef.current = true;
      }
      } finally {
        // loading must always become false, even when the call fails
        setLoading(false);
      }
    })();

    inFlightEntitlementRef.current = runFetch;
    try {
      await runFetch;
    } finally {
      if (inFlightEntitlementRef.current === runFetch) {
        inFlightEntitlementRef.current = null;
      }
    }
  }, [user?.id, notifyInitialServerEntitlement, notifyServerProSnapshot]);

  fetchEntitlementsRef.current = fetchEntitlements;

  // Initial fetch on mount & auth state subscription
  useEffect(() => {
    const supabase = getSupabase();
    if (!supabase) {
      setLoading(false);
      return;
    }

    fetchEntitlements(true);

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event) => {
      console.log('[usePremium] onAuthStateChange event:', event);
      if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') {
        fetchEntitlements(false, true);
      } else if (event === 'INITIAL_SESSION') {
        fetchEntitlements(false, true);
      } else if (event === 'SIGNED_OUT') {
        setRawIsPremium(false);
        setPremiumUntilDate(null);
        setPlan(null);
        setStatus('none');
        setCancelAtCycleEnd(false);
        setTrialUsed(false);
        setTrialEndsAt(null);
        setCurrentPeriodEnd(null);
        setAutoRenew(false);
        setLoading(false);
        hasLoadedEntitlementsRef.current = false;
        prevEntitlementRef.current = false;
        saveCachedUserState({ userId: isRealUserAccount(user?.id) ? user.id : undefined, isPro: false });
        clearFlairCache();
      }
    });

    return () => {
      subscription.unsubscribe();
    };
  }, [fetchEntitlements]);

  // Refresh on user ID changes if present
  useEffect(() => {
    if (user?.id && isRealUserAccount(user.id)) {
      fetchEntitlements(false, true);
    }
  }, [user?.id, fetchEntitlements]);

  // Listen to custom auth events from AuthContext
  useEffect(() => {
    const handleAuthChanged = () => {
      fetchEntitlements(false, true);
    };
    window.addEventListener('studypulse:auth-changed', handleAuthChanged);
    return () => {
      window.removeEventListener('studypulse:auth-changed', handleAuthChanged);
    };
  }, [fetchEntitlements]);

  // Refresh on window focus and visibility change
  useEffect(() => {
    const onFocus = () => {
      fetchEntitlements(false);
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        fetchEntitlements(false);
      }
    };

    const onOnlineRefresh = () => {
      fetchEntitlements(false, true);
    };

    window.addEventListener('focus', onFocus);
    window.addEventListener('online', onOnlineRefresh);
    window.addEventListener('studyio:sync-pull-after-push', onOnlineRefresh);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('online', onOnlineRefresh);
      window.removeEventListener('studyio:sync-pull-after-push', onOnlineRefresh);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [fetchEntitlements]);

  // Self-expiration: turn isPremium false on its own when current time passes premiumUntil
  useEffect(() => {
    if (!rawIsPremium || !premiumUntilDate) return;

    const remainingMs = premiumUntilDate.getTime() - Date.now();
    if (remainingMs <= 0) {
      setRawIsPremium(false);
      return;
    }

    // setTimeout only supports up to 2^31 - 1 (~24.8 days) ms.
    // Values exceeding this cause integer overflow in browser, setting delay to 1ms and firing immediately.
    const MAX_TIMEOUT_MS = 2147483647;
    if (remainingMs > MAX_TIMEOUT_MS) {
      const timer = setTimeout(() => {
        if (premiumUntilDate.getTime() <= Date.now()) {
          setRawIsPremium(false);
        }
      }, 24 * 60 * 60 * 1000);
      return () => clearTimeout(timer);
    }

    const timer = setTimeout(() => {
      setRawIsPremium(false);
    }, remainingMs + 50);

    return () => clearTimeout(timer);
  }, [rawIsPremium, premiumUntilDate]);

  // The only local check allowed is: if premiumUntil is a VALID date (not NaN) and the current time is past it, treat user as free
  const isPastExpiry =
    premiumUntilDate instanceof Date &&
    !isNaN(premiumUntilDate.getTime()) &&
    premiumUntilDate.getTime() <= Date.now();

  const isPremium = rawIsPremium && !isPastExpiry;

  const refresh = useCallback(async () => {
    await fetchEntitlements(false, true);
  }, [fetchEntitlements]);

  const setImmediatePremium = useCallback(
    (newPlan: string, untilDateIso: string) => {
      const targetUid = isRealUserAccount(user?.id) ? user.id : undefined;
      setRawIsPremium(true);
      saveCachedUserState({ userId: targetUid, isPro: true });
      clearFlairCache(targetUid);
      setPremiumUntilDate(new Date(untilDateIso));
      setPlan(newPlan);
      setStatus('active');
      setCancelAtCycleEnd(false);
      setLoading(false);
      setIsModalOpen(false);
      beginCheckoutConfirmation();
    },
    [user?.id, beginCheckoutConfirmation]
  );

  const handleCloseWelcome = useCallback(() => {
    void dismissWelcome();
  }, [dismissWelcome]);

  const handleStartStudying = useCallback(() => {
    void dismissWelcome();
    if (typeof window !== 'undefined') {
      if (window.location.pathname !== '/dashboard' && window.location.pathname !== '/') {
        router.push('/dashboard');
      }
      window.dispatchEvent(new CustomEvent('studyio:navigate-tab', { detail: { tab: 'timer' } }));
    }
  }, [dismissWelcome, router]);

  const handlePickPremiumTheme = useCallback(() => {
    void dismissWelcome();
    if (typeof window !== 'undefined') {
      if (window.location.pathname !== '/dashboard' && window.location.pathname !== '/') {
        router.push('/dashboard?tab=settings&picker=themes');
      } else {
        try {
          const url = new URL(window.location.href);
          url.searchParams.set('tab', 'settings');
          url.searchParams.set('picker', 'themes');
          window.history.replaceState({ tab: 'settings' }, '', url.toString());
        } catch {}
        window.dispatchEvent(new CustomEvent('studyio:navigate-tab', { detail: { tab: 'settings' } }));
        setTimeout(() => {
          window.dispatchEvent(new CustomEvent('studyio:open-premium-themes'));
        }, 80);
      }
    }
  }, [dismissWelcome, router]);

  const openPremiumModal = useCallback(() => setIsModalOpen(true), []);
  const closePremiumModal = useCallback(() => setIsModalOpen(false), []);

  const value: PremiumContextType = {
    isPremium,
    premiumUntil: premiumUntilDate ? premiumUntilDate.toISOString() : null,
    plan,
    status,
    cancelAtCycleEnd,
    trialUsed,
    trialEndsAt,
    currentPeriodEnd,
    autoRenew,
    loading,
    refresh,
    openPremiumModal,
    closePremiumModal,
    isModalOpen,
    setImmediatePremium,
  };

  return (
    <PremiumContext.Provider value={value}>
      {children}
      {isModalOpen && <PremiumModal isOpen={isModalOpen} onClose={closePremiumModal} />}
      <PremiumWelcomeModal
        phase={welcomeFlow.phase}
        displayName={welcomeFlow.snapshot?.profileDisplayName || user?.displayName || user?.name}
        plan={welcomeFlow.snapshot?.plan || (plan === 'monthly' || plan === 'yearly' ? plan : null)}
        plansData={welcomeFlow.plansData}
        premiumUntil={welcomeFlow.snapshot?.premiumUntil || (premiumUntilDate ? premiumUntilDate.toISOString() : null)}
        provider={welcomeFlow.snapshot?.provider}
        providerSubscriptionId={welcomeFlow.snapshot?.providerSubscriptionId}
        cancelAtCycleEnd={welcomeFlow.snapshot?.cancelAtCycleEnd ?? cancelAtCycleEnd}
        isManualRefreshing={welcomeFlow.isManualRefreshing}
        onManualRefresh={welcomeFlow.manualRefresh}
        onClose={handleCloseWelcome}
        onStartStudying={handleStartStudying}
        onPickPremiumTheme={handlePickPremiumTheme}
      />
    </PremiumContext.Provider>
  );
}

export function usePremium(): PremiumContextType {
  const context = useContext(PremiumContext);
  if (!context) {
    return {
      isPremium: false,
      premiumUntil: null,
      plan: null,
      status: 'none',
      cancelAtCycleEnd: false,
      trialUsed: false,
      trialEndsAt: null,
      currentPeriodEnd: null,
      autoRenew: false,
      loading: false,
      refresh: async () => {},
      openPremiumModal: () => {},
      closePremiumModal: () => {},
      isModalOpen: false,
      setImmediatePremium: () => {},
    };
  }
  return context;
}
