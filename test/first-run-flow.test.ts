import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { applyScholarProfileUpdate } from '../src/lib/server/profileUpdate';
import { resolveUserSeasonReset } from '../src/lib/rankedSystem';
import { ONBOARDING_STEPS, resolveActiveOnboardingStep } from '../src/lib/onboardingSteps';

describe('First-Run Onboarding & Profile Save Optimization', () => {
  it('completes applyScholarProfileUpdate in well under 800ms with parallelized checks and single upsert', async () => {
    const queryCalls: string[] = [];
    const mockClient: any = {
      from: (table: string) => {
        queryCalls.push(table);
        const chain: any = {
          select: () => chain,
          eq: () => chain,
          neq: () => chain,
          maybeSingle: async () => {
            await new Promise((r) => setTimeout(r, 15));
            return { data: null, error: null };
          },
          upsert: (payload: any) => ({
            select: () => ({
              maybeSingle: async () => {
                await new Promise((r) => setTimeout(r, 15));
                return { data: { ...payload }, error: null };
              },
            }),
          }),
        };
        return chain;
      },
    };

    const t0 = performance.now();
    const res = await applyScholarProfileUpdate(
      mockClient,
      { id: '11111111-1111-1111-1111-111111111111', email: 'new@example.com' },
      {
        name: 'Chrono Mind',
        username: 'chronomind_8431',
        avatar_url: 'https://api.dicebear.com/9.x/micah/svg?seed=Sage1',
        daily_goal_minutes: 240,
        onboarding_done: true,
        study_mode: 'subject',
      }
    );
    const elapsed = performance.now() - t0;

    assert.equal(res.success, true);
    assert.equal(res.profile?.onboarding_done, true);
    assert.equal(res.profile?.is_onboarded, true);
    assert.ok(elapsed < 800, `Expected save < 800ms, took ${elapsed.toFixed(1)}ms`);
    assert.ok(res.timings && res.timings.totalMs < 800);
  });

  it('never produces non-zero previousRP for brand-new accounts with zero sessions', () => {
    const reset = resolveUserSeasonReset(
      { id: '22222222-2222-2222-2222-222222222222', username: 'scholar' },
      []
    );
    assert.equal(reset.previousRP, 0);
    assert.equal(reset.startingRP, 0);
  });

  it('guarantees shared ONBOARDING_STEPS are present in OnboardingFlow without platform gating', () => {
    assert.deepEqual([...ONBOARDING_STEPS], ['intro', 'study_mode', 'first_subject', 'make_it_yours']);

    const flowSource = fs.readFileSync(
      path.join(process.cwd(), 'src/components/onboarding/OnboardingFlow.tsx'),
      'utf8'
    );
    for (const step of ONBOARDING_STEPS) {
      assert.ok(flowSource.includes(`'${step}'`), `OnboardingFlow missing shared step '${step}'`);
    }
    assert.ok(!flowSource.includes('isNativePlatform'), 'OnboardingFlow must not branch by native platform');

    // Subject mode sequence: intro -> study_mode -> first_subject -> make_it_yours -> null
    assert.equal(
      resolveActiveOnboardingStep({
        isRealUser: true,
        onboardingDone: false,
        introCompleted: false,
        studyModeChosen: null,
        firstSubjectHandled: false,
      }),
      'intro'
    );
    assert.equal(
      resolveActiveOnboardingStep({
        isRealUser: true,
        onboardingDone: false,
        introCompleted: true,
        studyModeChosen: null,
        firstSubjectHandled: false,
      }),
      'study_mode'
    );
    assert.equal(
      resolveActiveOnboardingStep({
        isRealUser: true,
        onboardingDone: false,
        introCompleted: true,
        studyModeChosen: 'subject',
        firstSubjectHandled: false,
      }),
      'first_subject'
    );
    assert.equal(
      resolveActiveOnboardingStep({
        isRealUser: true,
        onboardingDone: false,
        introCompleted: true,
        studyModeChosen: 'subject',
        firstSubjectHandled: true,
      }),
      'make_it_yours'
    );
    // Focus mode skips first_subject straight to make_it_yours
    assert.equal(
      resolveActiveOnboardingStep({
        isRealUser: true,
        onboardingDone: false,
        introCompleted: true,
        studyModeChosen: 'focus',
        firstSubjectHandled: false,
      }),
      'make_it_yours'
    );
    // Existing users never see onboarding
    assert.equal(
      resolveActiveOnboardingStep({
        isRealUser: true,
        onboardingDone: true,
        introCompleted: false,
        studyModeChosen: null,
        firstSubjectHandled: false,
      }),
      null
    );
  });
});
