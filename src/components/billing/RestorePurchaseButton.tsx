'use client';

import React, { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { getSupabase } from '@/lib/supabase';
import { usePremium } from '@/context/PremiumContext';

export function RestorePurchaseButton({ className = '' }: { className?: string }) {
  const { refresh, setImmediatePremium } = usePremium();
  const [isChecking, setIsChecking] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const handleRestore = async () => {
    if (isChecking) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setStatusMessage('Needs an internet connection to verify payments.');
      toast.error('Needs internet');
      return;
    }

    setIsChecking(true);
    setStatusMessage(null);

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      const supabase = getSupabase();
      if (supabase) {
        const { data } = await supabase.auth.getSession();
        const token = data?.session?.access_token;
        if (token) {
          headers['Authorization'] = `Bearer ${token}`;
        }
      }

      const res = await fetch('/api/billing/sync', {
        method: 'POST',
        headers,
      });

      const json = await res.json().catch(() => null);
      if (!res.ok) {
        const err = json?.error || 'Could not check payment status right now.';
        setStatusMessage(err);
        toast.error(err);
        return;
      }

      if (json?.isPremium) {
        if (json.plan && json.premiumUntil) {
          setImmediatePremium(json.plan, json.premiumUntil);
        }
        await refresh();
        setStatusMessage('Pro is active! Your purchase has been restored.');
        toast.success('Pro activated!');
      } else {
        const msg = 'No active payment found for this account yet. If you were charged, contact support with your Razorpay payment ID.';
        setStatusMessage(msg);
        toast(msg);
      }
    } catch {
      const msg = 'Could not reach the billing server. Please try again.';
      setStatusMessage(msg);
      toast.error(msg);
    } finally {
      setIsChecking(false);
    }
  };

  return (
    <div className={`flex flex-col items-center text-center gap-2 ${className}`}>
      <button
        type="button"
        onClick={handleRestore}
        disabled={isChecking}
        className="min-h-[44px] px-4 py-2 rounded-xl border border-white/15 bg-white/[0.03] hover:bg-white/[0.07] text-xs font-medium text-white/80 hover:text-white inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
      >
        <RefreshCw className={`w-3.5 h-3.5 ${isChecking ? 'animate-spin' : ''}`} />
        <span>
          {isChecking ? 'Checking payments...' : "Restore purchase / I paid but Pro isn't active"}
        </span>
      </button>
      {statusMessage && (
        <p className="text-xs text-white/70 max-w-md leading-relaxed" role="status">
          {statusMessage}
        </p>
      )}
    </div>
  );
}
