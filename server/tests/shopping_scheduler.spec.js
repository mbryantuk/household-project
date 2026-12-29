const { calculateNextRun } = require('../services/shopping_scheduler');

/**
 * Regression coverage for shopping-schedule next-run calculation.
 *
 * The bug: the UI lets the user pick a "Day" (day_of_week) for weekly/bi-weekly
 * schedules and a "Day of Month" (day_of_month) for monthly ones, but
 * calculateNextRun() IGNORED day_of_week entirely — it just added 7/14 days to
 * the previous run, so a "Weekly, Monday" schedule actually fired on whatever
 * weekday it first happened to run. Monthly also had a JS date-rollover bug:
 * setMonth(+1) on the 31st rolls into the following-next month, so a schedule
 * that last ran on Jan 31 jumped to Mar 15, silently skipping February.
 */
describe('🛒 Shopping scheduler calculateNextRun', () => {
  // 2026-01-07 is a Wednesday; 2026-01-12 / -19 are Mondays.
  test('weekly: advances to the NEXT occurrence of the selected day of week', () => {
    // Last ran Wed 2026-01-07, user wants Mondays → next Monday is 2026-01-12.
    const next = calculateNextRun('weekly', 1, null, '2026-01-07');
    expect(next).toBe('2026-01-12');
    expect(new Date(next).getDay()).toBe(1); // Monday
  });

  test('weekly: when already on the target day, moves a full week ahead', () => {
    // Last ran Mon 2026-01-12, user wants Mondays → next Monday is 2026-01-19.
    const next = calculateNextRun('weekly', 1, null, '2026-01-12');
    expect(next).toBe('2026-01-19');
    expect(new Date(next).getDay()).toBe(1);
  });

  test('bi-weekly: lands on the selected day of week at ~2-week spacing', () => {
    // Last ran Wed 2026-01-07, user wants Mondays bi-weekly → a Monday at
    // least ~2 weeks out (2026-01-19), not the 5-days-out 2026-01-12.
    const next = calculateNextRun('bi-weekly', 1, null, '2026-01-07');
    expect(new Date(next).getDay()).toBe(1); // must be a Monday
    const days = (new Date(next) - new Date('2026-01-07')) / 86400000;
    expect(days).toBeGreaterThanOrEqual(8); // roughly two weeks, not one
  });

  test('monthly: does not skip a month on date rollover (Jan 31 → Feb 15)', () => {
    // The rollover bug: setMonth(+1) on Jan 31 lands in March, then setDate(15)
    // gives Mar 15 — February is lost. Correct answer is Feb 15.
    const next = calculateNextRun('monthly', null, 15, '2026-01-31');
    expect(next).toBe('2026-02-15');
  });

  test('monthly: normal case still advances one month', () => {
    const next = calculateNextRun('monthly', null, 15, '2026-01-15');
    expect(next).toBe('2026-02-15');
  });

  test('monthly: clamps day-of-month to the target month length (no rollover)', () => {
    // Day 31 in a 30-day month must clamp to the 30th, not roll into the next.
    expect(calculateNextRun('monthly', null, 31, '2026-03-15')).toBe('2026-04-30');
    // Day 31 into February clamps to the 28th (2026 is not a leap year).
    expect(calculateNextRun('monthly', null, 31, '2026-01-31')).toBe('2026-02-28');
  });
});
