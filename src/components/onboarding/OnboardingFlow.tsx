'use client';

import React from 'react';
import dynamic from 'next/dynamic';
import { useIntro } from '@/context/IntroContext';
import { StudyModeOnboarding } from './StudyModeOnboarding';

const DynamicFirstSubjectStep = dynamic(
  () => import('./FirstSubjectStep').then((mod) => mod.FirstSubjectStep),
  { ssr: false }
);

const DynamicMakeItYoursSheet = dynamic(
  () => import('./MakeItYoursSheet').then((mod) => mod.MakeItYoursSheet),
  { ssr: false }
);

export function OnboardingFlow() {
  const { activeStep } = useIntro();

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
