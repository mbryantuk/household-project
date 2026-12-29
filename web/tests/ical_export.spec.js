import { test, expect } from '@playwright/test';
import { generateIcalExport } from '../src/features/calendarEvents.js';

/**
 * Regression coverage for the iCal (.ics) export serializer (Item 25),
 * extracted into web/src/features/calendarEvents.js.
 *
 * The export turns raw calendar rows (physical `dates` + virtual cost
 * projections) into an RFC 5545 VCALENDAR. Recurring events are emitted as a
 * single VEVENT with an RRULE (not expanded instances) so the file round-trips
 * into Google/Apple Calendar. All-day events use VALUE=DATE with an exclusive
 * DTEND (end_date is stored inclusively, so DTEND = end_date + 1 day).
 *
 * These tests run the pure serializer directly (deterministic, no browser/DOM)
 * — frontend unit tests are otherwise disabled by policy, so the Playwright
 * runner is the sanctioned harness.
 */

const NOW = new Date('2026-06-15T12:00:00Z');

const event = (overrides = {}) => ({
  id: 1,
  title: 'Team Meeting',
  date: '2026-07-01',
  end_date: '2026-07-01',
  is_all_day: 1,
  type: 'event',
  recurrence: 'none',
  ...overrides,
});

test.describe('iCal export serializer', () => {
  test('produces a valid VCALENDAR envelope', () => {
    const ics = generateIcalExport([event()], NOW);
    expect(ics.startsWith('BEGIN:VCALENDAR')).toBe(true);
    expect(ics.trimEnd().endsWith('END:VCALENDAR')).toBe(true);
    expect(ics).toContain('VERSION:2.0');
    expect(ics).toContain('BEGIN:VEVENT');
    expect(ics).toContain('END:VEVENT');
    // CRLF line endings per RFC 5545
    expect(ics).toContain('\r\n');
  });

  test('all-day event uses VALUE=DATE with exclusive DTEND (+1 day)', () => {
    const ics = generateIcalExport([event()], NOW);
    expect(ics).toContain('DTSTART;VALUE=DATE:20260701');
    // end_date is inclusive -> DTEND is the day after
    expect(ics).toContain('DTEND;VALUE=DATE:20260702');
  });

  test('multi-day event spans end_date inclusively', () => {
    const ics = generateIcalExport([event({ date: '2026-07-01', end_date: '2026-07-03' })], NOW);
    expect(ics).toContain('DTSTART;VALUE=DATE:20260701');
    expect(ics).toContain('DTEND;VALUE=DATE:20260704');
  });

  test('recurrence maps to the correct RRULE', () => {
    expect(generateIcalExport([event({ recurrence: 'daily' })], NOW)).toContain('RRULE:FREQ=DAILY');
    expect(generateIcalExport([event({ recurrence: 'weekly' })], NOW)).toContain(
      'RRULE:FREQ=WEEKLY'
    );
    expect(generateIcalExport([event({ recurrence: 'monthly' })], NOW)).toContain(
      'RRULE:FREQ=MONTHLY'
    );
    expect(generateIcalExport([event({ recurrence: 'yearly' })], NOW)).toContain(
      'RRULE:FREQ=YEARLY'
    );
    // quarterly is a recurring-cost frequency -> MONTHLY every 3 months
    expect(generateIcalExport([event({ recurrence: 'quarterly' })], NOW)).toContain(
      'RRULE:FREQ=MONTHLY;INTERVAL=3'
    );
  });

  test('non-recurring events emit no RRULE', () => {
    const ics = generateIcalExport(
      [event({ recurrence: 'none' }), event({ recurrence: 'one_off', id: 2 })],
      NOW
    );
    expect(ics).not.toContain('RRULE:');
  });

  test('recurrence_end_date becomes an UNTIL clause', () => {
    const ics = generateIcalExport(
      [event({ recurrence: 'daily', recurrence_end_date: '2026-07-31' })],
      NOW
    );
    expect(ics).toMatch(/RRULE:FREQ=DAILY;UNTIL=20260731T235959Z/);
  });

  test('TEXT values are escaped (comma, semicolon, newline)', () => {
    const ics = generateIcalExport(
      [event({ title: 'Party, at 5pm; fun', description: 'Line1\nLine2' })],
      NOW
    );
    expect(ics).toContain('SUMMARY:Party\\, at 5pm\\; fun');
    expect(ics).toContain('DESCRIPTION:Line1\\nLine2');
  });

  test('emoji is prefixed to the SUMMARY to preserve identity', () => {
    const ics = generateIcalExport([event({ emoji: '🎂', title: 'Alice Birthday' })], NOW);
    expect(ics).toContain('SUMMARY:🎂 Alice Birthday');
  });

  test('each raw row becomes one VEVENT with a stable UID', () => {
    const ics = generateIcalExport([event({ id: 10 }), event({ id: 11, title: 'Other' })], NOW);
    expect((ics.match(/BEGIN:VEVENT/g) || []).length).toBe(2);
    expect(ics).toContain('UID:hearthstone-10@hearthstone.local');
    expect(ics).toContain('UID:hearthstone-11@hearthstone.local');
  });

  test('rows without a valid date are skipped without crashing', () => {
    const ics = generateIcalExport(
      [event({ date: null }), event({ date: 'not-a-date', id: 2 })],
      NOW
    );
    expect(ics.startsWith('BEGIN:VCALENDAR')).toBe(true);
    expect(ics).not.toContain('BEGIN:VEVENT');
  });

  test('empty input still yields a valid (empty) VCALENDAR', () => {
    const ics = generateIcalExport([], NOW);
    expect(ics.startsWith('BEGIN:VCALENDAR')).toBe(true);
    expect(ics).toContain('END:VCALENDAR');
    expect(ics).not.toContain('BEGIN:VEVENT');
  });

  test('long lines are folded to <=75 octets and unfold losslessly', () => {
    const longTitle = 'X'.repeat(100);
    const ics = generateIcalExport([event({ title: longTitle })], NOW);
    const lines = ics.split('\r\n');
    const encoder = new TextEncoder();
    for (const line of lines) {
      expect(encoder.encode(line).length).toBeLessThanOrEqual(75);
    }
    // Unfolding (remove CRLF + leading space) restores the full value.
    const unfolded = ics.replace(/\r\n /g, '');
    expect(unfolded).toContain(`SUMMARY:${longTitle}`);
  });
});
