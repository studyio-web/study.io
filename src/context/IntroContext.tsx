'use client';

import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useMemo,
  ReactNode,
} from 'react';
import { useAuth } from './AuthContext';
import { getSupabase } from '../lib/supabase';
import { StudyMode } from '../types';
import {
  OnboardingStepId,
  resolveActiveOnboardingStep,
} from '../lib/onboardingSteps';

export interface IntroContextType {
  activeStep: OnboardingStepId | null;
  needsIntro: boolean;
  needsStudyMode: boolean;
  needsFirstSubject: boolean;
  needsMakeItYours: boolean;
  isOnboardingActive: boolean;
  isReplayOpen: boolean;
  openReplay: () => void;
  closeReplay: () => void;
  completeIntro: (isSkipped?: boolean) => Promise<void>;
  completeStudyModeStep: (chosen: StudyMode) => void;
  completeFirstSubjectStep: () => void;
  goBackOnboardingStep: (fromStep: OnboardingStepId) => void;
  completeOnboardingProfile: () => void;
  firstSessionHintVisible: boolean;
  dismissFirstSessionHint: () => void;
  hintsEnabled: boolean;
  isHintVisible: (hintKey: string) => boolean;
  dismissHint: (hintKey: string) => void;
}

const IntroContext = createContext<IntroContextType | undefined>(undefined);

export function IntroProvider({ children }: { children: ReactNode }) {
  const { user, isAuthenticated, isLoading, updateProfile } = useAuth();

  const [isReplayOpen, setIsReplayOpen] = useState(false);
  const [introDismissedThisSession, setIntroDismissedThisSession] = useState(false);
  const [studyModeChosenThisSession, setStudyModeChosenThisSession] = useState<StudyMode | null>(null);
  const [firstSubjectHandled, setFirstSubjectHandled] = useState(false);
  const [onboardingFinishedThisSession, setOnboardingFinishedThisSession] = useState(false);
  const [firstSessionHintVisible, setFirstSessionHintVisible] = useState(false);
  const [dismissedHints, setDismissedHints] = useState<Record<string, boolean>>({});

  // Reset transient onboarding state when switching users
  useEffect(() => {
    setIntroDismissedThisSession(false);
    setStudyModeChosenThisSession(null);
    setFirstSubjectHandled(false);
    setOnboardingFinishedThisSession(false);
    setFirstSessionHintVisible(false);

    if (typeof window === 'undefined' || !user?.id || user.id.startsWith('guest')) {
      return;
    }

    try {
      const rawHints = localStorage.getItem(`studyio_dismissed_hints_${user.id}`);
      if (rawHints) {
        setDismissedHints(JSON.parse(rawHints));
      }
    } catch {
      // Ignore parse failure
    }
  }, [user?.id]);

  const isRealUser = Boolean(
    !isLoading &&
      isAuthenticated &&
      user?.id &&
      !user.id.startsWith('user-scholar') &&
      !user.id.startsWith('guest')
  );

  const isOnboardingDone = Boolean(user?.onboarding_done) || onboardingFinishedThisSession;
  const introCompleted = Boolean(user?.intro_completed_at || user?.introCompletedAt) || introDismissedThisSession;
  const persistedStudyMode = (user?.study_mode as StudyMode | null) ?? (user?.studyMode as StudyMode | null) ?? null;
  const effectiveStudyMode = studyModeChosenThisSession ?? persistedStudyMode;

  const activeStep = useMemo(
    () =>
      resolveActiveOnboardingStep({
        isRealUser,
        onboardingDone: isOnboardingDone,
        introCompleted,
        studyModeChosen: effectiveStudyMode,
        firstSubjectHandled,
      }),
    [isRealUser, isOnboardingDone, introCompleted, effectiveStudyMode, firstSubjectHandled]
  );

  const needsIntro = activeStep === 'intro';
  const needsStudyMode = activeStep === 'study_mode';
  const needsFirstSubject = activeStep === 'first_subject';
  const needsMakeItYours = activeStep === 'make_it_yours';
  const isOnboardingActive = activeStep !== null;

  const completeIntro = useCallback(
    async (_isSkipped = false) => {
      const userId = user?.id;
      if (!userId || userId.startsWith('guest')) {
        setIsReplayOpen(false);
        return;
      }

      setIntroDismissedThisSession(true);
      setIsReplayOpen(false);

      const nowIso = new Date().toISOString();
      updateProfile(
        {
          intro_completed_at: nowIso,
          introCompletedAt: nowIso,
        },
        { skipRemoteWrite: true }
      );

      try {
        const supabase = getSupabase();
        if (supabase) {
          const { error: rpcErr } = await supabase.rpc('complete_my_intro');
          if (rpcErr) {
            await supabase
              .from('profiles')
              .update({ intro_completed_at: nowIso })
              .eq('id', userId);
          }
        }
      } catch (err) {
        console.warn('[IntroContext] Failed saving intro_completed_at:', err);
      }
    },
    [user?.id, updateProfile]
  );

  const completeStudyModeStep = useCallback((chosen: StudyMode) => {
    setStudyModeChosenThisSession(chosen);
    if (chosen === 'focus') {
      setFirstSubjectHandled(true);
    } else {
      setFirstSubjectHandled(false);
    }
  }, []);

  const completeFirstSubjectStep = useCallback(() => {
    setFirstSubjectHandled(true);
  }, []);

  const goBackOnboardingStep = useCallback(
    (fromStep: OnboardingStepId) => {
      if (fromStep === 'make_it_yours') {
        if (effectiveStudyMode === 'subject') {
          setFirstSubjectHandled(false);
        } else {
          setStudyModeChosenThisSession(null);
          updateProfile({ study_mode: null, studyMode: null }, { skipRemoteWrite: true });
        }
        return;
      }
      if (fromStep === 'first_subject') {
        setStudyModeChosenThisSession(null);
        updateProfile({ study_mode: null, studyMode: null }, { skipRemoteWrite: true });
        return;
      }
      if (fromStep === 'study_mode') {
        setIntroDismissedThisSession(false);
        updateProfile(
          { intro_completed_at: null, introCompletedAt: null },
          { skipRemoteWrite: true }
        );
      }
    },
    [effectiveStudyMode, updateProfile]
  );

  const completeOnboardingProfile = useCallback(() => {
    setOnboardingFinishedThisSession(true);
    if (typeof window !== 'undefined' && user?.id) {
      try {
        const alreadySeen = localStorage.getItem(`studyio_first_session_hint_seen_${user.id}`) === 'true';
        if (!alreadySeen) {
          setFirstSessionHintVisible(true);
        }
      } catch {
        setFirstSessionHintVisible(true);
      }
    } else {
      setFirstSessionHintVisible(true);
    }
  }, [user?.id]);

  const dismissFirstSessionHint = useCallback(() => {
    setFirstSessionHintVisible(false);
    if (typeof window !== 'undefined' && user?.id) {
      try {
        localStorage.setItem(`studyio_first_session_hint_seen_${user.id}`, 'true');
      } catch {}
    }
  }, [user?.id]);

  const openReplay = useCallback(() => {
    setIsReplayOpen(true);
  }, []);

  const closeReplay = useCallback(() => {
    setIsReplayOpen(false);
  }, []);

  const isHintVisible = useCallback(
    (hintKey: string) => {
      if (!isRealUser || isOnboardingActive) return false;
      return !dismissedHints[hintKey];
    },
    [isRealUser, isOnboardingActive, dismissedHints]
  );

  const dismissHint = useCallback(
    (hintKey: string) => {
      const userId = user?.id;
      if (!userId) return;
      setDismissedHints((prev) => {
        const next = { ...prev, [hintKey]: true };
        try {
          localStorage.setItem(`studyio_dismissed_hints_${userId}`, JSON.stringify(next));
        } catch {}
        return next;
      });
    },
    [user?.id]
  );

  return (
    <IntroContext.Provider
      value={{
        activeStep,
        needsIntro,
        needsStudyMode,
        needsFirstSubject,
        needsMakeItYours,
        isOnboardingActive,
        isReplayOpen,
        openReplay,
        closeReplay,
        completeIntro,
        completeStudyModeStep,
        completeFirstSubjectStep,
        goBackOnboardingStep,
        completeOnboardingProfile,
        firstSessionHintVisible,
        dismissFirstSessionHint,
        hintsEnabled: false,
        isHintVisible,
        dismissHint,
      }}
    >
      {children}
    </IntroContext.Provider>
  );
}

export function useIntro() {
  const context = useContext(IntroContext);
  if (context === undefined) {
    throw new Error('useIntro must be used within an IntroProvider');
  }
  return context;
}
