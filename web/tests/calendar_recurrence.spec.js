import { test, expect } from '@playwright/test';
import { expandCalendarEvents } from '../src/features/calendarEvents.js';

/**
 * Regression coverage for the calendar recurrence-expansion logic
 * (web/src/features/calendarEvents.js), extracted from CalendarView.jsx.
 *
 * The bug: the calendar backend (GET /households/:id/calendar) projects each
 * active recurring_cost as a virtual event carrying `recurrence: <frequency>`,
 * but the frontend expansion early-returned for type==='cost' events, so a
 * monthly bill appeared exactly once (on its start date) instead of repeating
 * every month. The expansion switch also didn't handle 'quarterly' (a valid
 * recurring-cost frequency) and treated 'one_off' as a 100-year recurrence.
 *
 * These tests run the pure expansion function directly (deterministic, no
 * browser/DOM flakiness) — frontend unit tests are otherwise disabled by
 * policy, so the Playwright runner is the sanctioned harness.
 */

// Fixed "now" so occurrence counts/dates are deterministic.
const NOW = new Date('2026-06-15T12:00:00');

// Format a Date as YYYY-MM-DD in the LOCAL timezone. parseISO('YYYY-MM-DD')
// yields local midnight, so reading the local date back is timezone-safe
// (toISOString would shift the day in zones ahead of UTC).
const localDate = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const virtualCost = (overrides = {}) => ({
  id: 'rc_1',
  household_id: 1,
  title: 'Rent (1200)',
  date: '2026-06-15',
  type: 'cost',
  emoji: '💸',
  recurrence: 'monthly',
  is_virtual: true,
  ...overrides,
});

test.describe('Calendar recurrence expansion', () => {
  test('a monthly virtual cost expands to one occurrence per month', () => {
    const events = expandCalendarEvents([virtualCost()], NOW);
    // 2-year projection window from 2026-06-15 → ~24 monthly occurrences.
    // The early-return bug produced exactly 1.
    expect(events.length).toBeGreaterThanOrEqual(12);
    // First occurrence is on the start date; the next is a month later.
    expect(localDate(events[0].start)).toBe('2026-06-15');
    expect(localDate(events[1].start)).toBe('2026-07-15');
    // Every occurrence keeps the cost color + resource.
    expect(events.every((e) => e.color === 'var(--joy-palette-success-solidBg)')).toBe(true);
    expect(events.every((e) => e.resource && e.resource.type === 'cost')).toBe(true);
  });

  test('a quarterly virtual cost expands every three months', () => {
    const events = expandCalendarEvents([virtualCost({ recurrence: 'quarterly' })], NOW);
    // 2-year window → ~8 quarterly occurrences. The missing switch case made
    // this fall through to the 100-year default (1 occurrence).
    expect(events.length).toBeGreaterThanOrEqual(6);
    expect(localDate(events[0].start)).toBe('2026-06-15');
    expect(localDate(events[1].start)).toBe('2026-09-15');
  });

  test('a one_off virtual cost is a single event (not a 100-year recurrence)', () => {
    const events = expandCalendarEvents([virtualCost({ recurrence: 'one_off' })], NOW);
    expect(events.length).toBe(1);
    expect(localDate(events[0].start)).toBe('2026-06-15');
  });

  test('a non-recurring physical event is a single event', () => {
    const events = expandCalendarEvents(
      [
        {
          id: 5,
          title: 'Dentist',
          date: '2026-07-01',
          type: 'event',
          is_all_day: 1,
          recurrence: 'none',
        },
      ],
      NOW
    );
    expect(events.length).toBe(1);
    expect(localDate(events[0].start)).toBe('2026-07-01');
  });

  test('a recurring physical event still expands (yearly birthday)', () => {
    const events = expandCalendarEvents(
      [
        {
          id: 6,
          title: 'Birthday',
          date: '2026-08-01',
          type: 'birthday',
          is_all_day: 1,
          recurrence: 'yearly',
        },
      ],
      NOW
    );
    // 2-year window from 2026-08-01 → 2026 + 2027 occurrences (2028-08-01 is
    // not before the 2028-06-15 limit).
    expect(events.length).toBeGreaterThanOrEqual(2);
    expect(localDate(events[0].start)).toBe('2026-08-01');
    expect(localDate(events[1].start)).toBe('2027-08-01');
  });

  test('recurrence_end_date caps the expansion', () => {
    const events = expandCalendarEvents(
      [virtualCost({ recurrence: 'monthly', recurrence_end_date: '2026-09-15' })],
      NOW
    );
    // Occurrences strictly before 2026-09-15: 06-15, 07-15, 08-15 → 3.
    expect(events.length).toBe(3);
    expect(localDate(events[events.length - 1].start)).toBe('2026-08-15');
  });
});
