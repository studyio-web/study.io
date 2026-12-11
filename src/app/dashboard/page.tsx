'use client';

import React, { useEffect, useState } from 'react';
import nextDynamic from 'next/dynamic';
import { Capacitor } from '@capacitor/core';
import { useRouter } from 'next/navigation';
import { useAuth } from '../../context/AuthContext';
import { getSupabase } from '../../lib/supabase';
import { Logo } from '../../components/Logo';
import { hasValidCachedSession } from '../../lib/userCache';

export const dynamic = 'force-dynamic';

const DashboardSplash = () => (
  <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#050507]">
    <div className="flex flex-col items-center justify-center animate-pulse">
      <Logo className="w-20 h-20 drop-shadow-[0_0_28px_rgba(16,185,129,0.35)]" />
    </div>
  </div>
);

const StudyDashboard = nextDynamic(
  () => import('../../components/dashboard/StudyDashboard').then((mod) => mod.StudyDashboard),
  { ssr: false, loading: DashboardSplash }
);

export default function DashboardPage() {
  const { isAuthenticated, isLoading } = useAuth();
  const router = useRouter();
  const [isMounted, setIsMounted] = useState(false);

  useEffect(() => {
    setIsMounted(true);
    try {
      (window as any).AndroidFullscreenBridge?.onPageLoaded?.();
    } catch {}
  }, []);

  const hasCachedUser = isMounted && hasValidCachedSession();

  useEffect(() => {
    // Only redirect once auth loading has settled AND a direct getSession() check confirms no active session
    if (!isMounted || isLoading || isAuthenticated || hasCachedUser) return;
    let cancelled = false;
    const verifyAndRedirect = async () => {
      try {
        const supabase = getSupabase();
        if (supabase) {
          const { data: { session } } = await supabase.auth.getSession();
          if (session?.user || cancelled) return;
        }
      } catch {}
      if (cancelled) return;
      const isNative =
        Capacitor.isNativePlatform() ||
        Boolean((window as any).Capacitor?.isNativePlatform?.()) ||
        Boolean(
          navigator?.userAgent &&
            (navigator.userAgent.includes('StudyIoNativeApp') ||
              /StudyIoNativeApp/i.test(navigator.userAgent))
        );
      router.replace(isNative ? '/login' : '/');
    };
    const timer = setTimeout(() => {
      void verifyAndRedirect();
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isMounted, isAuthenticated, isLoading, hasCachedUser, router]);

  // Show app splash during SSR/hydration or while verifying session without cache
  if (!isMounted || (isLoading && !hasCachedUser)) {
    return <DashboardSplash />;
  }

  if (!isAuthenticated && !hasCachedUser) {
    return <DashboardSplash />;
  }

  return <StudyDashboard />;
}
