'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { getSupabase } from '../../lib/supabase';
import { Loader2, AlertCircle } from 'lucide-react';
import { Logo } from '../Logo';

interface AuthCardProps {
  onSuccess?: () => void;
  initialTab?: string;
  isModal?: boolean;
  className?: string;
}

export function AuthCard({ onSuccess, isModal = false, className = '' }: AuthCardProps) {
  const router = useRouter();
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('error') === 'auth-failed') {
        return 'Google sign-in could not be completed. Please try again.';
      }
    }
    return '';
  });

  useEffect(() => {
    const supabase = getSupabase();
    if (!supabase) return;

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_IN') {
        if (onSuccess) {
          onSuccess();
        }
        // When already on '/', HomeClient transitions directly into preloaded StudyDashboard with zero route flash
        if (typeof window !== 'undefined' && window.location.pathname !== '/') {
          router.replace('/dashboard');
        }
      }
    });

    const handleOAuthError = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      setIsLoading(false);
      if (detail?.message) {
        setErrorMsg(String(detail.message));
      }
    };
    window.addEventListener('studyio:oauth-error', handleOAuthError);

    return () => {
      subscription.unsubscribe();
      window.removeEventListener('studyio:oauth-error', handleOAuthError);
    };
  }, [onSuccess, router]);

  const handleGoogleSignIn = async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setErrorMsg('Needs internet');
      return;
    }
    try {
      setIsLoading(true);
      setErrorMsg('');
      const supabase = getSupabase();
      if (!supabase) {
        throw new Error('Supabase client not initialized');
      }

      const bridge = (window as any).AndroidFullscreenBridge;
      const { data, error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo:
            typeof window !== 'undefined' &&
            (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')
              ? `${window.location.origin}/auth/callback`
              : 'https://studyio-web.vercel.app/auth/callback',
          queryParams: {
            prompt: 'select_account',
          },
          skipBrowserRedirect: Boolean(bridge?.flushCookies),
        },
      });

      if (error) {
        console.error('Google sign-in error:', error.message);
        setErrorMsg(error.message);
        setIsLoading(false);
        return;
      }

      // Flush WebView cookies to disk on Android BEFORE Chrome opens so PKCE code_verifier is never lost
      if (data?.url && bridge?.flushCookies) {
        try {
          bridge.flushCookies();
        } catch {}
        setTimeout(() => {
          window.location.assign(data.url);
        }, 80);
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Unexpected auth error occurred';
      console.error('Unexpected auth error:', err);
      setErrorMsg(message);
      setIsLoading(false);
    }
  };

  return (
    <div
      className={`w-full relative overflow-hidden ${
        isModal
          ? className
          : `bg-white/[0.03] border border-white/[0.08] rounded-3xl p-5 sm:p-6 backdrop-blur-xl shadow-2xl ${className}`
      }`}
    >
      {/* Header Info for modal views */}
      {isModal && (
        <div className="text-center mb-6 relative z-10">
          <div className="inline-flex items-center justify-center mb-3">
            <Logo className="w-10 h-10" />
          </div>
          <h2 className="text-2xl font-bold text-white tracking-tight">
            Welcome to study.io
          </h2>
          <p className="text-sm text-slate-400 mt-1.5 leading-relaxed">
            Sign in to sync your study sessions and tasks
          </p>
        </div>
      )}

      {/* Error Notice */}
      {errorMsg && (
        <div
          role="alert"
          className="mb-4 p-3 rounded-2xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-300 font-medium flex items-start gap-2.5 animate-in fade-in duration-150 relative z-10"
        >
          <AlertCircle className="w-4 h-4 text-rose-400 flex-shrink-0 mt-0.5" />
          <div className="leading-snug">{errorMsg}</div>
        </div>
      )}

      {/* High-Contrast Pill-Shaped Google Sign-in Button */}
      <div className="relative z-10">
        <button
          type="button"
          onClick={handleGoogleSignIn}
          disabled={isLoading}
          className="w-full h-[52px] flex items-center justify-center gap-3 px-6 rounded-full bg-white text-black font-semibold text-sm hover:bg-neutral-100 active:scale-[0.98] transition-all duration-150 shadow-lg cursor-pointer disabled:opacity-70 disabled:cursor-not-allowed select-none group"
        >
          {isLoading ? (
            <>
              <Loader2 className="w-5 h-5 animate-spin text-neutral-800 flex-shrink-0" />
              <span className="font-semibold text-neutral-900">Signing you in...</span>
            </>
          ) : (
            <>
              <svg className="w-5 h-5 flex-shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                />
                <path
                  fill="#34A853"
                  d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
                />
                <path
                  fill="#EA4335"
                  d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
                />
              </svg>
              <span className="font-semibold text-black">Continue with Google</span>
            </>
          )}
        </button>
      </div>

      {/* Compact Muted Terms & Privacy Note */}
      <p className="mt-3.5 text-[11px] text-slate-500 text-center leading-normal relative z-10">
        By continuing, you agree to our Terms and{' '}
        <Link
          href="/privacy"
          className="text-slate-400 hover:text-slate-200 underline underline-offset-2 transition-colors cursor-pointer"
        >
          Privacy Policy
        </Link>
        .
      </p>
    </div>
  );
}
