'use client';

import React, { useEffect } from 'react';
import { DailyTodoList } from './DailyTodoList';
import { useIntro } from '../../context/IntroContext';
import { PageFrame } from '../common/PageShell';

export function TasksOverview() {
  const { isHintVisible, dismissHint } = useIntro();
  const showHint = isHintVisible('tasks');

  useEffect(() => {
    if (showHint) {
      dismissHint('tasks');
    }
  }, [showHint, dismissHint]);

  return (
    <PageFrame>
      <DailyTodoList />
    </PageFrame>
  );
}
