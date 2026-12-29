import { createMachine } from 'xstate';

/**
 * Item 121: State Machines for UI
 * Manages the multi-step onboarding flow.
 */
export const onboardingMachine = createMachine({
  id: 'onboarding',
  initial: 'welcome',
  states: {
    welcome: {
      on: { NEXT: 'householdSetup', SKIP: 'complete' },
    },
    householdSetup: {
      on: {
        NEXT: 'memberSync',
        BACK: 'welcome',
        SKIP: 'complete',
      },
    },
    memberSync: {
      on: {
        NEXT: 'financeImport',
        BACK: 'householdSetup',
        SKIP: 'complete',
      },
    },
    financeImport: {
      on: {
        NEXT: 'complete',
        BACK: 'memberSync',
        SKIP: 'complete',
      },
    },
    complete: {
      type: 'final',
    },
  },
});
