'use client';

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { ArrowRight, Sparkles } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { useAuth } from '@/context/AuthContext';
import { useIntro } from '@/context/IntroContext';
import { FREE_AVATAR_IMAGE_MAP, resolveAppAvatar, resolveAvatarImage } from '@/lib/avatars';
import { getSupabase } from '@/lib/supabase';
import { isAppropriateHandle, sanitizeHandleInput } from '@/lib/validation';
import { updateScholarProfile } from '@/app/actions/profile';
import { registerBackButtonHandler } from '@/lib/native-feel';

const ADJECTIVES = [
  'Silent',
  'Astral',
  'Quantum',
  'Nova',
  'Apex',
  'Lucid',
  'Chrono',
  'Arcane',
  'Kinetic',
  'Calm',
];

const NOUNS = [
  'Scholar',
  'Mind',
  'Archivist',
  'Monk',
  'Nomad',
  'Pioneer',
  'Seeker',
  'Scribe',
  'Alchemist',
  'Voyager',
];

const FREE_AVATAR_IDS = Object.keys(FREE_AVATAR_IMAGE_MAP).slice(0, 38);

function generateIdentityCandidate() {
  const adj = ADJECTIVES[Math.floor(Math.random() * ADJECTIVES.length)];
  const noun = NOUNS[Math.floor(Math.random() * NOUNS.length)];
  const num = Math.floor(1000 + Math.random() * 9000);
  const displayName = `${adj} ${noun}`;
  const handle = sanitizeHandleInput(`${adj.toLowerCase()}${noun.toLowerCase()}_${num}`);
  const avatarId = FREE_AVATAR_IDS[Math.floor(Math.random() * FREE_AVATAR_IDS.length)];
  return {
    displayName,
    handle: isAppropriateHandle(handle) ? handle : `scholar_${num}`,
    avatarId,
  };
}

async function persistProfileInBackground(payload: {
  name: string;
  username: string;
  avatar_url: string;
  daily_goal_minutes: number;
  onboarding_done: boolean;
  intro_completed_at?: string;
  study_mode: string;
}): Promise<boolean> {
  const supabase = getSupabase();

  const tryOnce = async (): Promise<boolean> => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return false;
    }

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (supabase) {
        const { data: sess } = await supabase.auth.getSession();
        let token = sess?.session?.access_token;
        if (!token) {
          const { data: refreshed } = await supabase.auth.refreshSession();
          token = refreshed?.session?.access_token;
        }
        if (token) {
          headers['Authorization'] = `Bearer ${token}`;
        }
      }

      const controller = new AbortController();
      const tid = setTimeout(() => controller.abort(), 5000);
      let res: Response;
      try {
        res = await fetch('/api/profile/update', {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
      } finally {
        clearTimeout(tid);
      }

      if (res.ok) {
        const json = await res.json().catch(() => null);
        if (json?.success) {
          if (supabase) {
            supabase.auth.updateUser({ data: { onboarding_done: true } }).catch(() => {});
          }
          return true;
        }
      }
    } catch {
      // Fallback to server action below
    }

    try {
      const fallback = await updateScholarProfile(payload);
      if (fallback?.success) {
        if (supabase) {
          supabase.auth.updateUser({ data: { onboarding_done: true } }).catch(() => {});
        }
        return true;
      }
    } catch {}

    return false;
  };

  if (await tryOnce()) return true;

  // Quiet background retries before notifying user
  const delays = [1500, 3000, 6000];
  for (const ms of delays) {
    await new Promise((r) => setTimeout(r, ms));
    if (await tryOnce()) return true;
  }

  return false;
}

export function MakeItYoursSheet() {
  const { user, updateProfile, refetchProfile } = useAuth();
  const { goBackOnboardingStep, completeOnboardingProfile } = useIntro();
  const shouldReduceMotion = useReducedMotion();

  const initial = useMemo(() => generateIdentityCandidate(), []);
  const [displayName, setDisplayName] = useState(initial.displayName);
  const [handle, setHandle] = useState(initial.handle);
  const [selectedAvatarId, setSelectedAvatarId] = useState(initial.avatarId);
  const [keyboardOffset, setKeyboardOffset] = useState(0);
  const submittedRef = useRef(false);
  const selectedAvatarBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    try {
      selectedAvatarBtnRef.current?.scrollIntoView({
        behavior: shouldReduceMotion ? 'auto' : 'smooth',
        inline: 'center',
        block: 'nearest',
      });
    } catch {}
  }, [selectedAvatarId, shouldReduceMotion]);

  // Pin Continue button cleanly above mobile soft keyboard via visualViewport
  useEffect(() => {
    if (typeof window === 'undefined' || !window.visualViewport) return;
    const vv = window.visualViewport;
    const updateOffset = () => {
      const hiddenBottom = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      setKeyboardOffset(hiddenBottom > 60 ? hiddenBottom : 0);
    };
    updateOffset();
    vv.addEventListener('resize', updateOffset);
    vv.addEventListener('scroll', updateOffset);
    return () => {
      vv.removeEventListener('resize', updateOffset);
      vv.removeEventListener('scroll', updateOffset);
    };
  }, []);

  // Android hardware back goes back to the previous onboarding step (never back to sign-in)
  useEffect(() => {
    return registerBackButtonHandler(() => {
      goBackOnboardingStep('make_it_yours');
      return true;
    });
  }, [goBackOnboardingStep]);

  const handleSurpriseMe = useCallback(() => {
    const next = generateIdentityCandidate();
    setDisplayName(next.displayName);
    setHandle(next.handle);
    setSelectedAvatarId(next.avatarId);
  }, []);

  const handleContinue = useCallback(
    (e?: React.FormEvent) => {
      if (e) e.preventDefault();
      if (submittedRef.current) return;
      submittedRef.current = true;

      const finalName = displayName.trim().length >= 2 ? displayName.trim() : initial.displayName;
      const finalHandle = handle || initial.handle;
      const finalAvatar = resolveAppAvatar(selectedAvatarId, finalHandle || finalName || user?.id);
      const introCompletedAt = user?.intro_completed_at || new Date().toISOString();

      // 1. Optimistic update: land immediately on timer screen
      updateProfile(
        {
          name: finalName,
          displayName: finalName,
          username: finalHandle,
          avatarUrl: finalAvatar,
          study_mode: user?.study_mode || 'subject',
          studyMode: user?.studyMode || 'subject',
          is_onboarded: true,
          onboarding_done: true,
          intro_completed_at: introCompletedAt,
          introCompletedAt,
        },
        { skipRemoteWrite: true }
      );
      completeOnboardingProfile();

      // 2. Finish save in background with quiet retries
      void persistProfileInBackground({
        name: finalName,
        username: finalHandle,
        avatar_url: finalAvatar,
        daily_goal_minutes: Math.round(Number(user?.dailyGoalHours || 4) * 60),
        onboarding_done: true,
        intro_completed_at: introCompletedAt,
        study_mode: user?.study_mode || 'subject',
      }).then((ok) => {
        if (ok) {
          void refetchProfile(true).catch(() => {});
        } else {
          toast.error('Could not sync profile right now. We will retry when online.');
          const retryOnline = () => {
            window.removeEventListener('online', retryOnline);
            void persistProfileInBackground({
              name: finalName,
              username: finalHandle,
              avatar_url: finalAvatar,
              daily_goal_minutes: Math.round(Number(user?.dailyGoalHours || 4) * 60),
              onboarding_done: true,
              intro_completed_at: introCompletedAt,
              study_mode: user?.study_mode || 'subject',
            });
          };
          window.addEventListener('online', retryOnline);
        }
      });
    },
    [
      displayName,
      handle,
      selectedAvatarId,
      initial.displayName,
      initial.handle,
      user?.id,
      user?.study_mode,
      user?.studyMode,
      user?.dailyGoalHours,
      user?.intro_completed_at,
      updateProfile,
      completeOnboardingProfile,
      refetchProfile,
    ]
  );

  const previewSrc = resolveAvatarImage(selectedAvatarId) || selectedAvatarId;

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-labelledby="make-it-yours-heading"
      data-no-swipe="true"
      initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, transform: 'translateY(10px)' }}
      animate={{ opacity: 1, transform: 'translateY(0px)' }}
      transition={shouldReduceMotion ? { duration: 0 } : { duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
      className="fixed inset-0 z-[120] bg-[#050507] text-white flex flex-col overflow-y-auto"
      style={{
        paddingTop: 'max(env(safe-area-inset-top, 20px), 20px)',
        paddingLeft: 'max(env(safe-area-inset-left, 20px), 20px)',
        paddingRight: 'max(env(safe-area-inset-right, 20px), 20px)',
        paddingBottom: keyboardOffset > 0 ? `${keyboardOffset + 16}px` : 'max(env(safe-area-inset-bottom, 20px), 20px)',
      }}
    >
      <form onSubmit={handleContinue} className="w-full max-w-md mx-auto flex-1 flex flex-col justify-between min-h-0">
        <div className="flex flex-col items-center text-center pt-2 pb-6">
          <h1
            id="make-it-yours-heading"
            className="text-[32px] sm:text-[36px] font-bold tracking-tight leading-tight text-white"
          >
            Make it yours
          </h1>
          <p className="mt-2 text-[16px] text-white/70">
            Pick an avatar and how you appear on leaderboards.
          </p>

          {/* Large Avatar Preview */}
          <div className="mt-7 mb-5 relative">
            <div className="w-28 h-28 sm:w-32 sm:h-32 rounded-full overflow-hidden border-2 border-white/20 bg-white/[0.04] shadow-2xl">
              <img
                src={previewSrc}
                alt="Selected avatar preview"
                className="w-full h-full object-cover"
              />
            </div>
          </div>

          {/* Horizontal Free Avatar Picker */}
          <div
            role="radiogroup"
            aria-label="Choose an avatar"
            className="w-full flex items-center gap-3 overflow-x-auto py-2 px-1 no-scrollbar"
          >
            {FREE_AVATAR_IDS.map((avatarId) => {
              const isSelected = avatarId === selectedAvatarId;
              const thumbSrc = resolveAvatarImage(avatarId) || avatarId;
              return (
                <button
                  key={avatarId}
                  ref={isSelected ? selectedAvatarBtnRef : undefined}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  onClick={() => setSelectedAvatarId(avatarId)}
                  className={`shrink-0 w-14 h-14 rounded-full overflow-hidden border-2 transition-transform duration-150 cursor-pointer ${
                    isSelected
                      ? 'border-white scale-110 shadow-[0_0_16px_rgba(255,255,255,0.25)]'
                      : 'border-white/10 opacity-65 hover:opacity-100'
                  }`}
                >
                  <img src={thumbSrc} alt="" className="w-full h-full object-cover" loading="lazy" />
                </button>
              );
            })}
          </div>

          {/* Display Name Field */}
          <div className="w-full mt-6 text-left">
            <label htmlFor="onboarding-display-name" className="block text-xs font-medium text-white/60 mb-2">
              Display name
            </label>
            <input
              id="onboarding-display-name"
              type="text"
              value={displayName}
              maxLength={32}
              autoComplete="name"
              onFocus={(e) => e.currentTarget.select()}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Your name"
              className="w-full min-h-[52px] px-4 rounded-2xl bg-white/[0.06] border border-white/15 focus:border-white/50 focus:outline-none text-base text-white placeholder:text-white/35 transition-colors"
            />
            <p className="mt-2.5 text-sm text-white/60 leading-relaxed">
              @{handle}, you can change this later in settings
            </p>
          </div>

          {/* Surprise Me */}
          <button
            type="button"
            onClick={handleSurpriseMe}
            className="mt-4 min-h-[44px] px-3 inline-flex items-center gap-1.5 text-sm font-medium text-white/70 hover:text-white transition-colors cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Surprise me</span>
          </button>
        </div>

        {/* Sticky Primary Action above Keyboard */}
        <div className="w-full pt-3 shrink-0 bg-[#050507]">
          <button
            type="submit"
            className="w-full min-h-[52px] rounded-full bg-white text-black font-semibold text-base flex items-center justify-center gap-2 active:scale-[0.98] transition-transform duration-150 cursor-pointer shadow-lg"
          >
            <span>Continue</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </form>
    </motion.div>
  );
}
