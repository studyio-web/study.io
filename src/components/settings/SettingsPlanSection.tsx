'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  CreditCard,
  RotateCw,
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
    autoRenew,
    trialEndsAt,
    currentPeriodEnd,
    openPremiumModal,
    refresh,
  } = usePremium();

  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);

  const normalizedStatus = String(status || '').toLowerCase();
  const isTrialing =
    normalizedStatus === 'trialing' ||
    (Boolean(trialEndsAt) &&
      new Date(trialEndsAt as string).getTime() > Date.now() &&
      normalizedStatus !== 'active' &&
      normalizedStatus !== 'cancelled');

  const rawDisplayDate = isTrialing
    ? trialEndsAt || premiumUntil
    : currentPeriodEnd || premiumUntil;

  const formattedDate = rawDisplayDate
    ? new Date(rawDisplayDate).toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      })
    : null;

  const buildAuthHeaders = async (forceRefresh = false): Promise<Record<string, string>> => {
    const headers: Record<string, string> = {};
    try {
      const supabase = getSupabase();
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

  // Handle "Refresh status" / "Restore purchase" action
  const handleRefreshStatus = async () => {
    setIsRefreshing(true);
    try {
      let res = await fetch('/api/billing/sync', {
        method: 'POST',
        headers: await buildAuthHeaders(false),
      });

      if (res.status === 401) {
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

  // Handle "Cancel autopay" action
  const handleCancelAutopay = async () => {
    if (isCancelling) return;
    setIsCancelling(true);
    try {
      let res = await fetch('/api/billing/cancel', {
        method: 'POST',
        headers: await buildAuthHeaders(false),
      });

      if (res.status === 401) {
        res = await fetch('/api/billing/cancel', {
          method: 'POST',
          headers: await buildAuthHeaders(true),
        });
      }
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to cancel autopay');
      }
      setConfirmCancel(false);
      await refresh();
      toast.success(
        data.message ||
          (isTrialing
            ? 'Free trial cancelled. You will not be charged.'
            : 'Autopay cancelled. You keep Pro until the end of your billing period.')
      );
    } catch (err: any) {
      console.error('Cancel autopay error:', err);
      toast.error(err.message || 'Error cancelling autopay');
    } finally {
      setIsCancelling(false);
    }
  };

  const canCancelAutopay =
    isPremium && !cancelAtCycleEnd && (autoRenew || isTrialing);

  return (
    <div className="space-y-4">
      {/* Plan Card */}
      <div className="p-4 sm:p-5 rounded-2xl bg-[var(--surface-2)] border border-[var(--border)] shadow-sm flex flex-col gap-4">
        {/* Top Info Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div
              className={`w-11 h-11 rounded-xl border flex items-center justify-center flex-shrink-0 shadow-sm ${
                isPremium
                  ? 'bg-[#E6C15A]/15 border-[#E6C15A]/30 text-[#E6C15A]'
                  : 'bg-[var(--surface)] border-[var(--border)] text-[var(--text-dim)]'
              }`}
            >
              {isPremium ? (
                <ProCrown size={20} variant="gold" />
              ) : (
                <CreditCard className="w-5 h-5" />
              )}
            </div>

            <div>
              <div className="flex items-center gap-2">
                <h4 className="text-xs font-hud font-bold text-[var(--text)] tracking-wider uppercase">
                  {isPremium
                    ? plan === 'yearly'
                      ? 'study.io Premium (Yearly)'
                      : 'study.io Premium (Monthly)'
                    : 'Free Scholar Plan'}
                </h4>
                {isPremium && (
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-hud font-bold tracking-widest uppercase border ${
                      cancelAtCycleEnd
                        ? 'bg-amber-500/15 text-amber-400 border-amber-500/30'
                        : 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                    }`}
                  >
                    {cancelAtCycleEnd
                      ? 'Cancels at end'
                      : isTrialing
                      ? 'Free Trial'
                      : 'Active'}
                  </span>
                )}
              </div>

              <div className="text-xs text-[var(--text-dim)] mt-1 font-sans flex items-center gap-1.5">
                {isPremium ? (
                  cancelAtCycleEnd ? (
                    <span>
                      Access active until{' '}
                      <strong className="text-[var(--text)]">{formattedDate || 'period end'}</strong>{' '}
                      (no further charge)
                    </span>
                  ) : isTrialing ? (
                    <span>
                      Free trial until{' '}
                      <strong className="text-[var(--text)]">{formattedDate || '7 days'}</strong>
                    </span>
                  ) : autoRenew ? (
                    <span>
                      Autopay is on, next charge{' '}
                      <strong className="text-[var(--text)]">{formattedDate || 'on renewal'}</strong>
                    </span>
                  ) : (
                    <span>
                      Active until{' '}
                      <strong className="text-[var(--text)]">{formattedDate || 'period end'}</strong>
                    </span>
                  )
                ) : (
                  <span>Standard access to timer, tasks &amp; community</span>
                )}
              </div>
            </div>
          </div>

          {/* Primary Action Button */}
          <div className="flex items-center gap-2 self-start sm:self-auto">
            {!isPremium ? (
              <button
                type="button"
                id="settings-see-premium-btn"
                onClick={openPremiumModal}
                className="px-4 py-2 rounded-xl text-xs font-hud font-bold tracking-wider uppercase bg-[#E6C15A] text-[#1A1405] hover:brightness-105 active:scale-95 transition-all shadow-md flex items-center gap-1.5 cursor-pointer"
              >
                <ProCrown size={15} variant="mono" />
                <span>Upgrade to Premium</span>
              </button>
            ) : (
              <Link
                href="/premium"
                className="px-3.5 py-1.5 rounded-xl text-xs font-hud font-semibold text-[#E6C15A] hover:bg-[#E6C15A]/10 border border-[#E6C15A]/30 transition-all flex items-center gap-1.5 cursor-pointer"
              >
                <ProCrown size={15} variant="gold" />
                <span>View Benefits</span>
              </Link>
            )}
          </div>
        </div>

        {/* Subscription Management Controls */}
        <div className="pt-3 border-t border-[var(--border)] flex flex-wrap items-center justify-between gap-3 text-xs">
          {/* Refresh / Restore Status Button */}
          <button
            type="button"
            id="refresh-subscription-status-btn"
            onClick={handleRefreshStatus}
            disabled={isRefreshing}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--surface)] hover:bg-[var(--surface-3)] text-[var(--text-dim)] hover:text-[var(--text)] border border-[var(--border)] transition-colors cursor-pointer disabled:opacity-60"
          >
            <RotateCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>
              {isRefreshing
                ? 'Checking...'
                : isPremium
                ? 'Refresh status'
                : 'Refresh / Restore purchase'}
            </span>
          </button>

          {/* Cancel Autopay Action */}
          {canCancelAutopay && !confirmCancel && (
            <button
              type="button"
              id="cancel-autopay-btn"
              onClick={() => setConfirmCancel(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-transparent hover:bg-rose-500/10 text-[var(--text-dim)] hover:text-rose-300 border border-[var(--border)] hover:border-rose-500/30 transition-colors cursor-pointer"
            >
              <XCircle className="w-3.5 h-3.5" />
              <span>Cancel autopay</span>
            </button>
          )}
        </div>

        {/* Cancel Autopay Confirmation Message */}
        {canCancelAutopay && confirmCancel && (
          <div className="p-4 rounded-xl bg-rose-500/[0.06] border border-rose-500/25 space-y-3 text-xs">
            <div className="font-hud font-bold text-rose-200 tracking-wide">
              {isTrialing ? 'Cancel your 7-day free trial?' : 'Cancel study.io Pro autopay?'}
            </div>
            <p className="text-[var(--text-dim)] leading-relaxed">
              {isTrialing
                ? `You won't be charged, and you'll keep Pro access until ${formattedDate || 'the end of your trial'}. After that, your account returns to the Free plan.`
                : `Autopay will stop and you won't be billed again. You'll keep Pro access until ${formattedDate || 'the end of your current billing period'}.`}
            </p>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirmCancel(false)}
                disabled={isCancelling}
                className="px-3.5 py-2 rounded-lg bg-[#E6C15A] text-[#1A1405] font-hud font-bold tracking-wider uppercase hover:brightness-105 transition-all cursor-pointer disabled:opacity-60"
              >
                Keep Pro
              </button>
              <button
                type="button"
                id="confirm-cancel-autopay-btn"
                onClick={handleCancelAutopay}
                disabled={isCancelling}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/35 font-semibold transition-colors cursor-pointer disabled:opacity-60"
              >
                <XCircle className="w-3.5 h-3.5" />
                <span>{isCancelling ? 'Cancelling...' : 'Yes, cancel autopay'}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
