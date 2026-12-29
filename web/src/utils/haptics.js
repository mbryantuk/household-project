/**
 * Haptic Feedback Utilities
 * Provides tactile feedback for mobile devices using the Vibration API.
 */

// Shared, guarded vibrate call. Two guards matter:
//  - 'vibrate' in navigator: feature detection (desktop Safari/Firefox lack it).
//  - userActivation: Chromium logs a console warning (and blocks the call) when
//    vibrate() runs without prior user activation in the frame; skip haptics in
//    that case rather than spamming the console. try/catch covers engines that
//    throw instead of warning.
const vibrate = (pattern) => {
  if (!('vibrate' in navigator)) return;
  if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
  try {
    navigator.vibrate(pattern);
  } catch {
    /* vibration unsupported/blocked — haptics are best-effort */
  }
};

export const haptics = {
  /**
   * Light tap for standard button clicks or toggles.
   */
  light: () => vibrate(10),

  /**
   * Moderate feedback for successful operations.
   */
  success: () => vibrate([10, 30, 10]),

  /**
   * Strong feedback for errors or destructive actions.
   */
  error: () => vibrate([50, 50, 50]),

  /**
   * Cautionary feedback for undoable / reversible actions.
   */
  warning: () => vibrate([20, 40, 20]),

  /**
   * Selection feedback for list item interactions.
   */
  selection: () => vibrate(5),
};

export default haptics;
