import { test, expect } from '@playwright/test';
import { parseIcalImport } from '../src/features/calendarEvents.js';

/**
 * Regression coverage for the iCal (.ics) import parser (Item 25), extracted
 * into web/src/features/calendarEvents.js.
 *
 * The parser turns a user-supplied .ics file into raw event rows ready to POST
 * to the calendar API. It is defensive by design: unparseable input is skipped
 * rather than throwing. Conventions handled: line folding, VALUE=DATE vs
 * date-time DTSTART/DTEND (exclusive end -> inclusive end_date), RRULE FREQ ->
 * recurrence (quarterly = MONTHLY;INTERVAL=3), UNTIL -> recurrence_end_date,
 * CATEGORIES -> type, and TEXT unescaping.
 *
 * These tests run the pure parser directly (deterministic, no browser/DOM) —
 * frontend unit tests are otherwise disabled by policy, so the Playwright
 * runner is the sanctioned harness.
 */

const wrap = (veventLines) =>
  [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'BEGIN:VEVENT',
    ...veventLines,
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');

test.describe('iCal import parser', () => {
  test('parses a simple all-day VEVENT', () => {
    const events = parseIcalImport(
      wrap([
        'UID:abc@x',
        'DTSTAMP:20260615T120000Z',
        'DTSTART;VALUE=DATE:20260701',
        'DTEND;VALUE=DATE:20260702',
        'SUMMARY:Team Meeting',
      ])
    );
    expect(events).toHaveLength(1);
    expect(events[0].title).toBe('Team Meeting');
    expect(events[0].date).toBe('2026-07-01');
    // DTEND exclusive -> inclusive end_date is the day before
    expect(events[0].end_date).toBe('2026-07-01');
    expect(events[0].is_all_day).toBe(1);
  });

  test('extracts the date portion from a timed event', () => {
    const events = parseIcalImport(
      wrap(['DTSTART:20260701T090000Z', 'DTEND:20260701T100000Z', 'SUMMARY:Standup'])
    );
    expect(events).toHaveLength(1);
    expect(events[0].date).toBe('2026-07-01');
  });

  test('maps RRULE FREQ to recurrence values', () => {
    const recur = (rrule) =>
      parseIcalImport(
        wrap([
          'DTSTART;VALUE=DATE:20260701',
          'DTEND;VALUE=DATE:20260702',
          `RRULE:${rrule}`,
          'SUMMARY:X',
        ])
      )[0].recurrence;
    expect(recur('FREQ=DAILY')).toBe('daily');
    expect(recur('FREQ=WEEKLY')).toBe('weekly');
    expect(recur('FREQ=MONTHLY')).toBe('monthly');
    expect(recur('FREQ=YEARLY')).toBe('yearly');
    expect(recur('FREQ=MONTHLY;INTERVAL=3')).toBe('quarterly');
  });

  test('maps RRULE UNTIL to recurrence_end_date', () => {
    const events = parseIcalImport(
      wrap([
        'DTSTART;VALUE=DATE:20260701',
        'DTEND;VALUE=DATE:20260702',
        'RRULE:FREQ=DAILY;UNTIL=20260731T235959Z',
        'SUMMARY:X',
      ])
    );
    expect(events[0].recurrence_end_date).toBe('2026-07-31');
  });

  test('unescapes TEXT values', () => {
    const events = parseIcalImport(
      wrap([
        'DTSTART;VALUE=DATE:20260701',
        'DTEND;VALUE=DATE:20260702',
        'SUMMARY:Party\\, at 5pm\\; fun',
        'DESCRIPTION:Line1\\nLine2',
      ])
    );
    expect(events[0].title).toBe('Party, at 5pm; fun');
    expect(events[0].description).toBe('Line1\nLine2');
  });

  test('maps CATEGORIES to a known event type', () => {
    const events = parseIcalImport(
      wrap([
        'DTSTART;VALUE=DATE:20260701',
        'DTEND;VALUE=DATE:20260702',
        'CATEGORIES:BIRTHDAY',
        'SUMMARY:Bday',
      ])
    );
    expect(events[0].type).toBe('birthday');
  });

  test('unfolds folded lines losslessly', () => {
    const longTitle = 'Y'.repeat(100);
    const folded = `SUMMARY:${longTitle}`.replace(/^(.{75})(.*)$/s, '$1\r\n $2');
    const events = parseIcalImport(
      [
        'BEGIN:VCALENDAR',
        'BEGIN:VEVENT',
        'DTSTART;VALUE=DATE:20260701',
        'DTEND;VALUE=DATE:20260702',
        folded,
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n')
    );
    expect(events[0].title).toBe(longTitle);
  });

  test('parses multiple VEVENTs', () => {
    const ics = [
      'BEGIN:VCALENDAR',
      'BEGIN:VEVENT',
      'DTSTART;VALUE=DATE:20260701',
      'DTEND;VALUE=DATE:20260702',
      'SUMMARY:A',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'DTSTART;VALUE=DATE:20260702',
      'DTEND;VALUE=DATE:20260703',
      'SUMMARY:B',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');
    expect(parseIcalImport(ics)).toHaveLength(2);
  });

  test('skips VEVENTs without a DTSTART', () => {
    const events = parseIcalImport(wrap(['SUMMARY:No Date']));
    expect(events).toHaveLength(0);
  });

  test('handles empty and garbage input without throwing', () => {
    expect(parseIcalImport('')).toEqual([]);
    expect(parseIcalImport('not a calendar at all')).toEqual([]);
    expect(parseIcalImport(null)).toEqual([]);
  });
});
