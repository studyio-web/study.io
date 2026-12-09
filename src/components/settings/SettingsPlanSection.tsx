'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  CreditCard,
  RotateCw,
  Calendar,
  CheckCircle2,
  XCircle,
} from 'lucide-react';
import { ProCrown } from '../common/ProCrown';
import { usePremium } from '../../context/PremiumContext';
import { getSupabase } from '../../lib/supabase';
import { toast } from 'react-hot-toast';

export function SettingsPlanSection() {
  const {
    isPremium,
    premiumUntil,
    plan,
    status,
    cancelAtCycleEnd,
    openPremiumModal,
    refresh,
  } = usePremium();

  const [isRefreshing, setIsRefreshing] = useState(false);

  const formattedDate = premiumUntil
    ? new Date(premiumUntil).toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      })
    : null;

  // Handle "Refresh status" action
  const handleRefreshStatus = async () => {
    setIsRefreshing(true);
    try {
      const supabase = getSupabase();
      const buildAuthHeaders = async (forceRefresh = false): Promise<Record<string, string>> => {
        const headers: Record<string, string> = {};
        try {
          if (supabase) {
            const { data: sess } = forceRefresh
              ? await supabase.auth.refreshSession()
              : await supabase.auth.getSession();
            if (sess?.session?.access_token) {
              headers['Authorization'] = `Bearer ${sess.session.access_token}`;
            }
          }
        } catch {}
        return headers;
      };

      let res = await fetch('/api/billing/sync', {
        method: 'POST',
        headers: await buildAuthHeaders(false),
      });

      if (res.status === 401 && supabase) {
        res = await fetch('/api/billing/sync', {
          method: 'POST',
          headers: await buildAuthHeaders(true),
        });
      }
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to refresh subscription status');
      }
      await refresh();
      if (data.isPremium) {
        toast.success('study.io Premium is active!');
      } else {
        toast('No active payment found on your account yet.', { icon: 'ℹ️' });
      }
    } catch (err: any) {
      console.error('Refresh status error:', err);
      toast.error(err.message || 'Error refreshing status');
    } finally {
      setIsRefreshing(false);
    }
  };

  return (
    <div className="border-t border-white/[0.08] divide-y divide-white/[0.08]">
      {/* Plan Row */}
      <div className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 min-h-[56px]">
        <div className="flex items-start sm:items-center gap-3.5 min-w-0">
          <div className="w-5 h-5 flex items-center justify-center shrink-0 mt-0.5 sm:mt-0 text-white/65">
            {isPremium ? (
              <ProCrown size={18} variant="gold" />
            ) : (
              <CreditCard className="w-[18px] h-[18px] stroke-[1.75]" />
            )}
          </div>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-[16px] font-medium text-white font-sans tracking-normal">
                {isPremium
                  ? plan === 'yearly'
                    ? 'study.io Pro (Yearly)'
                    : 'study.io Pro (Monthly)'
                  : 'Free plan'}
              </h3>
              {isPremium && (
                <span
                  className={`px-2 py-0.5 rounded-full text-[12px] font-medium font-sans border ${
                    cancelAtCycleEnd
                      ? 'bg-[#E8C46A]/10 text-[#E8C46A] border-[#E8C46A]/30'
                      : 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25'
                  }`}
                >
                  {cancelAtCycleEnd ? 'Cancels at cycle end' : 'Active'}
                </span>
              )}
            </div>

            <p className="text-[14px] text-white/65 mt-0.5 font-sans leading-snug">
              {isPremium ? (
                cancelAtCycleEnd ? (
                  <>
                    Access active until <span className="text-white font-medium">{formattedDate}</span> (no further renewal)
                  </>
                ) : (
                  <>
                    Renews on <span className="text-white font-medium">{formattedDate}</span>
                  </>
                )
              ) : (
                'Standard access to timer, tasks and rooms'
              )}
            </p>
          </div>
        </div>

        {/* Actions */}
        <div className="flex flex-wrap items-center gap-3 shrink-0 pl-8 sm:pl-0">
          {!isPremium ? (
            <>
              <button
                type="button"
                id="settings-see-premium-btn"
                onClick={openPremiumModal}
                className="h-10 min-h-[44px] sm:min-h-[40px] px-5 rounded-[12px] bg-white/[0.04] border border-[#E8C46A]/55 text-[#E8C46A] text-[14px] font-medium font-sans tracking-normal inline-flex items-center justify-center gap-2 cursor-pointer hover:bg-[#E8C46A]/10 hover:border-[#E8C46A]/80 active:bg-[#E8C46A]/10 transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8C46A] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0A0A0B]"
              >
                <ProCrown size={15} variant="gold" />
                <span>Upgrade to Premium</span>
              </button>
              <button
                type="button"
                id="refresh-subscription-status-btn"
                onClick={handleRefreshStatus}
                disabled={isRefreshing}
                className="min-h-[44px] px-2 text-[14px] font-medium font-sans text-white/65 hover:text-white transition-colors duration-150 motion-reduce:transition-none inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8C46A] rounded-lg"
              >
                <RotateCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
                <span>{isRefreshing ? 'Checking...' : 'Restore purchase'}</span>
              </button>
            </>
          ) : (
            <>
              <Link
                href="/premium"
                className="h-10 min-h-[44px] sm:min-h-[40px] px-4 rounded-[12px] bg-white/[0.04] border border-[#E8C46A]/55 text-[#E8C46A] text-[14px] font-medium font-sans tracking-normal inline-flex items-center gap-1.5 hover:bg-[#E8C46A]/10 hover:border-[#E8C46A]/80 transition-colors duration-150 motion-reduce:transition-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8C46A]"
              >
                <ProCrown size={15} variant="gold" />
                <span>View benefits</span>
              </Link>
              <button
                type="button"
                id="refresh-subscription-status-btn"
                onClick={handleRefreshStatus}
                disabled={isRefreshing}
                className="min-h-[44px] px-2 text-[14px] font-medium font-sans text-white/65 hover:text-white transition-colors duration-150 motion-reduce:transition-none inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8C46A] rounded-lg"
              >
                <RotateCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
                <span>{isRefreshing ? 'Checking...' : 'Refresh status'}</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
