'use client';

import React, { useState, useEffect } from 'react';
import dynamic from 'next/dynamic';
import { Capacitor } from '@capacitor/core';
import { useAuth } from '../context/AuthContext';
import { IntroductionAndLogin } from './common/IntroductionAndLogin';
import { LandingPage } from './landing/LandingPage';
import { ErrorBoundary } from './common/ErrorBoundary';
import { Logo } from './Logo';
import { hasValidCachedSession } from '../lib/userCache';

const loadStudyDashboard = () =>
  import('./dashboard/StudyDashboard').then((mod) => mod.StudyDashboard);

// Start fetching the dashboard chunk right away in native/cached launches to avoid a post-mount waterfall
if (
  typeof window !== 'undefined' &&
  (hasValidCachedSession() ||
    (typeof navigator !== 'undefined' && /StudyIoNativeApp/i.test(navigator.userAgent)))
) {
  void loadStudyDashboard();
}

const StudyDashboard = dynamic(loadStudyDashboard, {
  ssr: false,
  loading: () => (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#050507]">
      <div className="flex flex-col items-center justify-center animate-pulse">
        <Logo className="w-20 h-20 drop-shadow-[0_0_28px_rgba(16,185,129,0.35)]" />
      </div>
    </div>
  ),
});

const AuthModal = dynamic(
  () => import('./common/AuthModal').then((mod) => mod.AuthModal),
  { ssr: false }
);

export function HomeClient({ initialIsNativeApp = false }: { initialIsNativeApp?: boolean }) {
  const { isAuthenticated, isLoading } = useAuth();
  const [isMounted, setIsMounted] = useState(false);
  const [isAuthOpen, setIsAuthOpen] = useState(false);

  useEffect(() => {
    setIsMounted(true);
    try {
      (window as any).AndroidFullscreenBridge?.onPageLoaded?.();
      const params = new URLSearchParams(window.location.search);
      if (params.get('auth') === '1') {
        setIsAuthOpen(true);
        params.delete('auth');
        const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}${window.location.hash}`;
        window.history.replaceState(window.history.state, '', nextUrl);
      }
      if (!initialIsNativeApp && params.get('download') === '1') {
        params.delete('download');
        const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}${window.location.hash}`;
        window.history.replaceState(window.history.state, '', nextUrl);
        const a = document.createElement('a');
        a.href = '/studyio.apk';
        a.download = 'studyio.apk';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      }
    } catch {}
  }, []);

  const [isNativeApp, setIsNativeApp] = useState(() => {
    if (initialIsNativeApp) return true;
    if (typeof window !== 'undefined') {
      return (
        Capacitor.isNativePlatform() ||
        Boolean((window as any).Capacitor?.isNativePlatform?.()) ||
        Boolean(
          navigator?.userAgent &&
            (navigator.userAgent.includes('StudyIoNativeApp') ||
              /StudyIoNativeApp/i.test(navigator.userAgent))
        )
      );
    }
    return false;
  });

  useEffect(() => {
    if (typeof window !== 'undefined') {
      setIsNativeApp(
        initialIsNativeApp ||
          Capacitor.isNativePlatform() ||
          Boolean((window as any).Capacitor?.isNativePlatform?.()) ||
          Boolean(
            navigator?.userAgent &&
              (navigator.userAgent.includes('StudyIoNativeApp') ||
                /StudyIoNativeApp/i.test(navigator.userAgent))
          )
      );
    }
  }, [initialIsNativeApp]);

  // Preload dashboard chunk as soon as native login screen mounts so sign-in transitions instantaneously
  useEffect(() => {
    if (isNativeApp) {
      void loadStudyDashboard();
    }
  }, [isNativeApp]);

  // Seamlessly keep the URL aligned with /dashboard without triggering a router navigation delay on startup
  useEffect(() => {
    if (isAuthenticated && typeof window !== 'undefined' && window.location.pathname === '/') {
      try {
        window.history.replaceState({}, '', '/dashboard');
      } catch {}
    }
  }, [isAuthenticated]);

  const hasCachedUser = isMounted && hasValidCachedSession();

  // During SSR or initial mount before hydration:
  // Native app ALWAYS renders splash (never LandingPage!), web visitors get SSR LandingPage for LCP/SEO.
  if (!isMounted) {
    if (isNativeApp) {
      return (
        <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#050507]">
          <div className="flex flex-col items-center justify-center animate-pulse">
            <Logo className="w-20 h-20 drop-shadow-[0_0_28px_rgba(16,185,129,0.35)]" />
          </div>
        </div>
      );
    }
    return <LandingPage onOpenAuth={() => setIsAuthOpen(true)} />;
  }

  // Loading state while verifying stored session (skip when cached state exists)
  const hasSbCookie = typeof document !== 'undefined' && document.cookie.includes('sb-');
  if (isLoading && !hasCachedUser) {
    if (isNativeApp || hasSbCookie) {
      return (
        <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#050507]">
          <div className="flex flex-col items-center justify-center animate-pulse">
            <Logo className="w-20 h-20 drop-shadow-[0_0_28px_rgba(16,185,129,0.35)]" />
          </div>
        </div>
      );
    }
    return (
      <>
        <LandingPage onOpenAuth={() => setIsAuthOpen(true)} />
        <ErrorBoundary fallbackTitle="Authentication">
          <AuthModal isOpen={isAuthOpen} onClose={() => setIsAuthOpen(false)} />
        </ErrorBoundary>
      </>
    );
  }

  if (isNativeApp && !isAuthenticated && !hasCachedUser) {
    return <IntroductionAndLogin />;
  }

  if (!isAuthenticated && !hasCachedUser) {
    return (
      <>
        <LandingPage onOpenAuth={() => setIsAuthOpen(true)} />
        <ErrorBoundary fallbackTitle="Authentication">
          <AuthModal isOpen={isAuthOpen} onClose={() => setIsAuthOpen(false)} />
        </ErrorBoundary>
      </>
    );
  }

  return <StudyDashboard />;
}
