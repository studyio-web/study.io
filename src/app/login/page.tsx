'use client';

import React, { useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useRouter } from 'next/navigation';
import { IntroductionAndLogin } from '../../components/common/IntroductionAndLogin';
import { Logo } from '../../components/Logo';
import { hasValidCachedSession } from '../../lib/userCache';

export default function LoginPage() {
  const { isAuthenticated, isLoading } = useAuth();
  const router = useRouter();
  const [isMounted, setIsMounted] = useState(false);

  useEffect(() => {
    setIsMounted(true);
  }, []);

  const hasCachedUser = hasValidCachedSession();
  const shouldRedirectToDashboard = isAuthenticated || (isLoading && hasCachedUser);

  useEffect(() => {
    router.prefetch('/dashboard');
  }, [router]);

  useEffect(() => {
    if (shouldRedirectToDashboard) {
      router.replace('/dashboard');
    }
  }, [shouldRedirectToDashboard, router]);

  if (!isMounted || shouldRedirectToDashboard) {
    return (
      <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#050507]">
        <div className="flex flex-col items-center justify-center animate-pulse">
          <Logo className="w-20 h-20 drop-shadow-[0_0_28px_rgba(16,185,129,0.35)]" />
        </div>
      </div>
    );
  }

  return <IntroductionAndLogin />;
}
