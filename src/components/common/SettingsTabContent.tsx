'use client';

import React, { useState, useEffect } from 'react';
import {
  ShieldCheck,
  AlertTriangle,
  Loader2,
  Trash2,
  Vibrate,
  ArrowUpRight,
  Laptop,
  Smartphone,
  Copy,
  Share2,
  Check,
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import { ProCrown } from './ProCrown';
import { isHapticsEnabled, setHapticsEnabled, hapticMedium } from '@/lib/haptics';
import { isNativeApp } from '@/lib/native-feel';
import { useAuth } from '../../context/AuthContext';
import { usePremium } from '../../context/PremiumContext';
import { useRankTheme } from '../../hooks/useRankTheme';
import { RankCrestBadge } from './RankCrestBadge';
import { PageHeader } from './PageShell';
import { ThemePicker } from '../settings/ThemePicker';
import { SettingsPlanSection } from '../settings/SettingsPlanSection';
import { SettingsStudyModeSection } from '../settings/SettingsStudyModeSection';

const APP_WEB_URL = process.env.NEXT_PUBLIC_APP_URL || 'https://studyio-web.vercel.app';
const PLAY_STORE_URL = process.env.NEXT_PUBLIC_PLAY_STORE_URL || '';

export function SettingsTabContent() {
  const { user, deleteAccount } = useAuth();
  const { isPremium, refresh } = usePremium();
  const { userRank, totalRP } = useRankTheme();

  // Refresh entitlements whenever settings tab is mounted
  useEffect(() => {
    refresh();
  }, [refresh]);

  const [showDeleteConfirmation, setShowDeleteConfirmation] = useState(false);
  const [typedEmail, setTypedEmail] = useState('');
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  const [hapticsActive, setHapticsActive] = useState<boolean>(() => isHapticsEnabled());
  const [isNative, setIsNative] = useState(false);
  const [canNativeShare, setCanNativeShare] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  useEffect(() => {
    setIsNative(isNativeApp());
    setCanNativeShare(typeof navigator !== 'undefined' && typeof navigator.share === 'function');
  }, []);

  useEffect(() => {
    setHapticsActive(isHapticsEnabled());
    const handleHapticsChange = (e: Event) => {
      const custom = e as CustomEvent<boolean>;
      setHapticsActive(Boolean(custom.detail));
    };
    window.addEventListener('studyio_haptics_changed', handleHapticsChange);
    return () => {
      window.removeEventListener('studyio_haptics_changed', handleHapticsChange);
    };
  }, []);

  const handleToggleHaptics = () => {
    const nextVal = !hapticsActive;
    setHapticsActive(nextVal);
    setHapticsEnabled(nextVal);
    if (nextVal) {
      hapticMedium();
    }
  };

  const resolvedWebUrl =
    typeof window !== 'undefined' && !isNative && window.location.origin
      ? window.location.origin
      : APP_WEB_URL;

  const handleCopyWebLink = async () => {
    try {
      await navigator.clipboard.writeText(resolvedWebUrl);
      setCopiedLink(true);
      toast.success('Link copied');
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      toast.error('Could not copy link');
    }
  };

  const handleShareWebLink = async () => {
    if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') return;
    try {
      await navigator.share({
        title: 'study.io',
        text: 'Open study.io on your computer and sign in with the same account.',
        url: resolvedWebUrl,
      });
    } catch {
      // User cancelled native share sheet
    }
  };

  const targetEmail = (user.email || '').trim().toLowerCase();
  const hasEmail = targetEmail.length > 0;
  const targetString = hasEmail ? targetEmail : 'delete';
  const canDelete = typedEmail.trim().toLowerCase() === targetString;

  const handleDeleteAccount = async () => {
    if (!canDelete) return;
    setIsDeleting(true);
    setDeleteError('');
    try {
      await deleteAccount();
    } catch {
      setDeleteError('Account deletion encountered an issue. Please try again.');
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="w-full h-full flex-1 min-h-0 overflow-y-auto bg-[#0A0A0B] px-6 md:px-8 pt-8 md:pt-10 pb-[calc(5.5rem+env(safe-area-inset-bottom,0px)+24px)] md:pb-12 text-white relative">
      {/* Soft gold radial glow behind page header */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-0 left-1/2 -translate-x-1/2 w-[min(720px,100%)] h-[220px] opacity-60"
        style={{
          background:
            'radial-gradient(ellipse 65% 60% at 50% 0%, rgba(230, 193, 90, 0.14), transparent 72%)',
        }}
      />

      <div className="w-full max-w-[720px] mx-auto flex flex-col gap-8 relative z-10 animate-in fade-in slide-in-from-bottom-2 duration-200 motion-reduce:animate-none">
        <PageHeader
          title="Settings"
          subtitle="Plan, appearance, study preferences and device sync."
        />

        {/* Profile Row */}
        <div className="border-t border-b border-white/[0.08] py-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <RankCrestBadge
              tier={userRank.tier as any}
              division={userRank.division}
              size={44}
              className="shrink-0"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-[16px] font-semibold text-white font-sans truncate">
                  {user.displayName || 'Scholar'}
                </span>
                {isPremium && (
                  <ProCrown size={15} variant="gold" aria-label="Pro member" />
                )}
              </div>
              <p className="text-[14px] text-white/65 font-sans mt-0.5 leading-snug">
                <span>{userRank.name}</span>
                <span className="mx-1.5 text-white/30">·</span>
                <span className="font-mono tabular-nums text-[#E8C46A]">
                  {totalRP.toLocaleString()} RP
                </span>
              </p>
              {user.email && (
                <p className="text-[13px] text-white/45 font-sans mt-0.5 truncate">
                  {user.email}
                </p>
              )}
            </div>
          </div>
        </div>

        {/* Plan */}
        <section aria-labelledby="settings-plan-label" className="flex flex-col gap-2">
          <h2
            id="settings-plan-label"
            className="text-[13px] font-medium text-white/55 font-sans tracking-normal"
          >
            Plan
          </h2>
          <SettingsPlanSection />
        </section>

        {/* Cross-device sync */}
        <section aria-labelledby="settings-devices-label" className="flex flex-col gap-2">
          <h2
            id="settings-devices-label"
            className="text-[13px] font-medium text-white/55 font-sans tracking-normal"
          >
            Other devices
          </h2>
          <div className="border-t border-white/[0.08] divide-y divide-white/[0.08]">
            {/* Phone & Android app: Study on your computer */}
            <div
              className={`py-4 flex-col sm:flex-row sm:items-center justify-between gap-3.5 min-h-[56px] ${
                isNative ? 'flex' : 'flex md:hidden'
              }`}
            >
              <div className="flex items-start sm:items-center gap-3.5 min-w-0">
                <Laptop className="w-[18px] h-[18px] stroke-[1.75] text-white/65 shrink-0 mt-0.5 sm:mt-0" />
                <div className="min-w-0">
                  <h3 className="text-[16px] font-medium text-white font-sans tracking-normal">
                    Study on your computer
                  </h3>
                  <p className="text-[14px] text-white/65 mt-0.5 font-sans leading-snug">
                    Open study.io in a browser and sign in with the same account. Your timer and sessions sync.
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0 pl-8 sm:pl-0">
                <button
                  type="button"
                  onClick={handleCopyWebLink}
                  className="h-10 min-h-[44px] sm:min-h-[40px] px-4 rounded-[12px] bg-white/[0.04] border border-white/[0.12] hover:bg-white/[0.08] text-[14px] font-medium font-sans text-white inline-flex items-center gap-1.5 transition-colors duration-150 motion-reduce:transition-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8C46A]"
                >
                  {copiedLink ? (
                    <Check className="w-3.5 h-3.5 text-[#E8C46A]" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 text-white/70" />
                  )}
                  <span>{copiedLink ? 'Copied' : 'Copy link'}</span>
                </button>
                {canNativeShare && (
                  <button
                    type="button"
                    onClick={handleShareWebLink}
                    className="h-10 min-h-[44px] sm:min-h-[40px] px-4 rounded-[12px] bg-white/[0.04] border border-[#E8C46A]/55 hover:bg-[#E8C46A]/10 text-[14px] font-medium font-sans text-[#E8C46A] inline-flex items-center gap-1.5 transition-colors duration-150 motion-reduce:transition-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8C46A]"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <span>Share</span>
                  </button>
                )}
              </div>
            </div>

            {/* Desktop only: Study on your phone */}
            {!isNative && (
              <div className="hidden md:flex py-4 items-center justify-between gap-4 min-h-[56px]">
                <div className="flex items-center gap-3.5 min-w-0">
                  <Smartphone className="w-[18px] h-[18px] stroke-[1.75] text-white/65 shrink-0" />
                  <div className="min-w-0">
                    <h3 className="text-[16px] font-medium text-white font-sans tracking-normal">
                      Study on your phone
                    </h3>
                    <p className="text-[14px] text-white/65 mt-0.5 font-sans leading-snug">
                      Get study.io on Android for strict mode, the alarm and the lockscreen timer. Sign in with the same account.
                    </p>
                  </div>
                </div>

                {PLAY_STORE_URL ? (
                  <a
                    href={PLAY_STORE_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="h-10 px-4 rounded-[12px] bg-white/[0.04] border border-[#E8C46A]/55 hover:bg-[#E8C46A]/10 text-[14px] font-medium font-sans text-[#E8C46A] inline-flex items-center gap-1.5 transition-colors duration-150 motion-reduce:transition-none shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8C46A]"
                  >
                    <span>Google Play</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </a>
                ) : (
                  <button
                    type="button"
                    disabled
                    className="h-10 px-4 rounded-[12px] bg-white/[0.03] border border-white/[0.08] text-[14px] font-medium font-sans text-white/40 cursor-not-allowed shrink-0"
                  >
                    Coming soon
                  </button>
                )}
              </div>
            )}
          </div>
        </section>

        {/* Appearance */}
        <section aria-labelledby="settings-appearance-label" className="flex flex-col gap-2">
          <h2
            id="settings-appearance-label"
            className="text-[13px] font-medium text-white/55 font-sans tracking-normal"
          >
            Appearance
          </h2>
          <ThemePicker />
        </section>

        {/* Study */}
        <section aria-labelledby="settings-study-label" className="flex flex-col gap-2">
          <h2
            id="settings-study-label"
            className="text-[13px] font-medium text-white/55 font-sans tracking-normal"
          >
            Study
          </h2>
          <SettingsStudyModeSection />
        </section>

        {/* Sounds, notifications and focus */}
        <section aria-labelledby="settings-feedback-label" className="flex flex-col gap-2">
          <h2
            id="settings-feedback-label"
            className="text-[13px] font-medium text-white/55 font-sans tracking-normal"
          >
            Sounds, notifications and focus
          </h2>
          <div className="border-t border-white/[0.08] divide-y divide-white/[0.08]">
            <div className="py-4 min-h-[56px] flex items-center justify-between gap-4">
              <div className="flex items-start sm:items-center gap-3.5 min-w-0">
                <Vibrate className="w-[18px] h-[18px] stroke-[1.75] text-white/65 shrink-0 mt-0.5 sm:mt-0" />
                <div className="min-w-0">
                  <h3 className="text-[16px] font-medium text-white font-sans tracking-normal">
                    Touch vibrations
                  </h3>
                  <p className="text-[14px] text-white/65 mt-0.5 font-sans leading-snug">
                    Tactile feedback on taps, timer controls and task actions.
                  </p>
                </div>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={hapticsActive}
                aria-label="Touch vibrations"
                onClick={handleToggleHaptics}
                className={`relative inline-flex h-[30px] w-[52px] shrink-0 cursor-pointer items-center rounded-full transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8C46A] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0A0A0B] ${
                  hapticsActive ? 'bg-[#E8C46A]' : 'bg-white/[0.14]'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-[22px] w-[22px] rounded-full shadow-sm transition-transform duration-150 motion-reduce:transition-none ${
                    hapticsActive ? 'translate-x-[26px] bg-[#0A0A0B]' : 'translate-x-[4px] bg-white'
                  }`}
                />
              </button>
            </div>
          </div>
        </section>

        {/* Account and privacy */}
        <section aria-labelledby="settings-account-label" className="flex flex-col gap-2">
          <h2
            id="settings-account-label"
            className="text-[13px] font-medium text-white/55 font-sans tracking-normal"
          >
            Account and privacy
          </h2>
          <div className="border-t border-white/[0.08] divide-y divide-white/[0.08]">
            {/* Privacy Policy */}
            <div className="py-4 min-h-[56px] flex items-center justify-between gap-4">
              <div className="flex items-start sm:items-center gap-3.5 min-w-0">
                <ShieldCheck className="w-[18px] h-[18px] stroke-[1.75] text-white/65 shrink-0 mt-0.5 sm:mt-0" />
                <div className="min-w-0">
                  <h3 className="text-[16px] font-medium text-white font-sans tracking-normal">
                    Privacy and security
                  </h3>
                  <p className="text-[14px] text-white/65 mt-0.5 font-sans leading-snug">
                    Runs on your device with no tracking.
                  </p>
                </div>
              </div>

              <a
                href="/privacy"
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[44px] px-2 inline-flex items-center gap-1.5 text-[14px] font-medium font-sans text-white/70 hover:text-white transition-colors duration-150 motion-reduce:transition-none shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8C46A] rounded-lg"
              >
                <span>View policy</span>
                <ArrowUpRight className="w-4 h-4 opacity-70" />
              </a>
            </div>

            {/* Delete Account */}
            <div className="py-4 space-y-4">
              <div className="min-h-[44px] flex items-center justify-between gap-4">
                <div className="flex items-start sm:items-center gap-3.5 min-w-0">
                  <AlertTriangle className="w-[18px] h-[18px] stroke-[1.75] text-rose-400/85 shrink-0 mt-0.5 sm:mt-0" />
                  <div className="min-w-0">
                    <h3 className="text-[16px] font-medium text-white font-sans tracking-normal">
                      Delete account
                    </h3>
                    <p className="text-[14px] text-white/65 mt-0.5 font-sans leading-snug">
                      Permanently delete your account and profile data.
                    </p>
                  </div>
                </div>

                {!showDeleteConfirmation && (
                  <button
                    type="button"
                    onClick={() => setShowDeleteConfirmation(true)}
                    className="min-h-[44px] px-2 text-[14px] font-medium font-sans text-rose-400 hover:text-rose-300 transition-colors duration-150 motion-reduce:transition-none cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 rounded-lg"
                  >
                    Delete
                  </button>
                )}
              </div>

              {showDeleteConfirmation && (
                <div className="pt-3 border-t border-white/[0.08] space-y-3 pl-8">
                  <p className="text-[14px] text-rose-200 font-sans">
                    {hasEmail ? (
                      <>
                        Confirm by typing your email address{' '}
                        <span className="font-mono text-white font-semibold">{user.email}</span>:
                      </>
                    ) : (
                      <>
                        Confirm by typing <span className="font-mono text-white font-semibold">DELETE</span>:
                      </>
                    )}
                  </p>
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                    <input
                      type={hasEmail ? 'email' : 'text'}
                      value={typedEmail}
                      onChange={(e) => setTypedEmail(e.target.value)}
                      placeholder={hasEmail ? user.email || '' : 'DELETE'}
                      className="flex-1 min-h-[44px] px-3.5 rounded-xl bg-white/[0.04] border border-rose-500/35 text-white text-[14px] font-sans focus:outline-none focus:border-rose-400"
                    />
                    <button
                      type="button"
                      onClick={handleDeleteAccount}
                      disabled={!canDelete || isDeleting}
                      className="min-h-[44px] px-4 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-[14px] font-medium font-sans transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer flex items-center justify-center gap-2"
                    >
                      {isDeleting ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Trash2 className="w-4 h-4" />
                      )}
                      <span>Confirm delete</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowDeleteConfirmation(false);
                        setTypedEmail('');
                      }}
                      className="min-h-[44px] px-4 rounded-xl bg-white/[0.05] hover:bg-white/[0.08] text-white/75 text-[14px] font-medium font-sans cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                  {deleteError && (
                    <div className="text-[13px] text-rose-400 font-sans">{deleteError}</div>
                  )}
                </div>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
