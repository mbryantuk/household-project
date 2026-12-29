import { test, expect } from '@playwright/test';
import { createActor } from 'xstate';
import { onboardingMachine } from '../src/pages/onboarding/onboardingMachine.js';

/**
 * Regression coverage for the onboarding "Skip for now" affordance (Item 46).
 *
 * The wizard is a 5-step xstate machine (welcome -> householdSetup ->
 * memberSync -> financeImport -> complete). Item 46 lets users bail out at any
 * step: every non-final state accepts a SKIP event that jumps straight to the
 * final 'complete' state, where the existing "Go to Dashboard" button takes
 * over. These tests drive the machine with the xstate actor API (pure logic, no
 * browser/DOM) — frontend unit tests are otherwise disabled by policy, so the
 * Playwright runner is the sanctioned harness.
 */

const STEP_STATES = ['welcome', 'householdSetup', 'memberSync', 'financeImport'];

test.describe('onboardingMachine SKIP transitions', () => {
  for (let i = 0; i < STEP_STATES.length; i++) {
    test(`SKIP from ${STEP_STATES[i]} lands on complete`, () => {
      const actor = createActor(onboardingMachine);
      actor.start();
      // Drive forward to the step under test using only NEXT events.
      for (let j = 0; j < i; j++) actor.send({ type: 'NEXT' });
      expect(actor.getSnapshot().matches(STEP_STATES[i])).toBe(true);

      actor.send({ type: 'SKIP' });
      expect(actor.getSnapshot().matches('complete')).toBe(true);
      actor.stop();
    });
  }

  test('NEXT chain still reaches complete without skipping', () => {
    const actor = createActor(onboardingMachine);
    actor.start();
    for (const s of STEP_STATES) {
      expect(actor.getSnapshot().matches(s)).toBe(true);
      actor.send({ type: 'NEXT' });
    }
    expect(actor.getSnapshot().matches('complete')).toBe(true);
    actor.stop();
  });

  test('SKIP on the final state is a no-op', () => {
    const actor = createActor(onboardingMachine);
    actor.start();
    for (let j = 0; j < STEP_STATES.length; j++) actor.send({ type: 'NEXT' });
    expect(actor.getSnapshot().matches('complete')).toBe(true);
    actor.send({ type: 'SKIP' });
    expect(actor.getSnapshot().matches('complete')).toBe(true);
    actor.stop();
  });

  test('BACK still walks backwards', () => {
    const actor = createActor(onboardingMachine);
    actor.start();
    actor.send({ type: 'NEXT' }); // welcome -> householdSetup
    actor.send({ type: 'NEXT' }); // householdSetup -> memberSync
    expect(actor.getSnapshot().matches('memberSync')).toBe(true);
    actor.send({ type: 'BACK' });
    expect(actor.getSnapshot().matches('householdSetup')).toBe(true);
    actor.stop();
  });
});
