import { StudyMode } from '@/types';

export type OnboardingStepId = 'intro' | 'study_mode' | 'first_subject' | 'make_it_yours';

export const ONBOARDING_STEPS: readonly OnboardingStepId[] = [
  'intro',
  'study_mode',
  'first_subject',
  'make_it_yours',
] as const;

export interface OnboardingProgressState {
  isRealUser: boolean;
  onboardingDone: boolean;
  introCompleted: boolean;
  studyModeChosen: StudyMode | null;
  firstSubjectHandled: boolean;
}

/**
 * Single shared step resolver used across desktop web, mobile web, and Android app.
 * Guarantees all platforms render the exact same steps in the exact same order.
 */
export function resolveActiveOnboardingStep(
  state: OnboardingProgressState
): OnboardingStepId | null {
  if (!state.isRealUser || state.onboardingDone) {
    return null;
  }

  if (!state.introCompleted) {
    return 'intro';
  }

  if (!state.studyModeChosen) {
    return 'study_mode';
  }

  if (state.studyModeChosen === 'subject' && !state.firstSubjectHandled) {
    return 'first_subject';
  }

  return 'make_it_yours';
}
