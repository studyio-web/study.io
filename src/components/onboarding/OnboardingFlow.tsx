'use client';

import React from 'react';
import dynamic from 'next/dynamic';
import { useIntro } from '@/context/IntroContext';
import { StudyModeOnboarding } from './StudyModeOnboarding';

const DynamicWelcomeIntro = dynamic(
  () => import('../intro/WelcomeIntro').then((mod) => mod.WelcomeIntro),
  { ssr: false }
);

const DynamicFirstSubjectStep = dynamic(
  () => import('./FirstSubjectStep').then((mod) => mod.FirstSubjectStep),
  { ssr: false }
);

const DynamicMakeItYoursSheet = dynamic(
  () => import('./MakeItYoursSheet').then((mod) => mod.MakeItYoursSheet),
  { ssr: false }
);

export function OnboardingFlow() {
  const { activeStep, isReplayOpen, closeReplay } = useIntro();

  if (isReplayOpen || activeStep === 'intro') {
    return (
      <DynamicWelcomeIntro
        isOpen={true}
        isReplay={isReplayOpen}
        onClose={isReplayOpen ? closeReplay : undefined}
      />
    );
  }

  if (activeStep === 'study_mode') {
    return <StudyModeOnboarding />;
  }

  if (activeStep === 'first_subject') {
    return <DynamicFirstSubjectStep />;
  }

  if (activeStep === 'make_it_yours') {
    return <DynamicMakeItYoursSheet />;
  }

  return null;
}
