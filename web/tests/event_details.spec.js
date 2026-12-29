import { test, expect } from '@playwright/test';
import {
  formatEventDateRange,
  describeRecurrence,
  describeReminder,
} from '../src/features/calendarEvents.js';

/**
 * Regression coverage for the event details panel formatters (Item 30),
 * extracted into web/src/features/calendarEvents.js.
 *
 * The details panel shows a read-only view of a calendar event before the user
 * chooses to edit or delete it. These pure functions turn raw event fields into
 * the human-readable strings the panel renders:
 *  - formatEventDateRange: inclusive end_date -> single-day vs. range, with
 *    year-boundary handling;
 *  - describeRecurrence: recurrence value (+ optional end date) -> phrase;
 *  - describeReminder: days-before -> phrase (mirrors the event form options).
 *
 * These tests run the pure functions directly (deterministic, no browser/DOM) —
 * frontend unit tests are otherwise disabled by policy, so the Playwright
 * runner is the sanctioned harness.
 */

test.describe('formatEventDateRange', () => {
  test('single-day event (end_date === date) shows weekday + full date', () => {
    expect(formatEventDateRange('2026-12-29', '2026-12-29')).toBe('Tue, 29 Dec 2026');
  });

  test('missing end_date falls back to single-day form', () => {
    expect(formatEventDateRange('2026-07-04', null)).toBe('Sat, 4 Jul 2026');
  });

  test('multi-day event within one year shows a compact range', () => {
    expect(formatEventDateRange('2026-12-29', '2026-12-31')).toBe('29 Dec – 31 Dec 2026');
  });

  test('multi-day event crossing a year boundary shows both years', () => {
    expect(formatEventDateRange('2026-12-30', '2027-01-02')).toBe('30 Dec 2026 – 2 Jan 2027');
  });

  test('uses the date portion of an ISO date-time start', () => {
    expect(formatEventDateRange('2026-12-29T00:00:00.000Z', '2026-12-29')).toBe('Tue, 29 Dec 2026');
  });

  test('treats an end before the start as a single day (bad data)', () => {
    expect(formatEventDateRange('2026-12-31', '2026-12-29')).toBe('Thu, 31 Dec 2026');
  });

  test('returns empty string for unparseable input without throwing', () => {
    expect(formatEventDateRange('not-a-date', null)).toBe('');
    expect(formatEventDateRange(null, null)).toBe('');
  });
});

test.describe('describeRecurrence', () => {
  test('non-recurring values read "Does not repeat"', () => {
    expect(describeRecurrence('none')).toBe('Does not repeat');
    expect(describeRecurrence('one_off')).toBe('Does not repeat');
    expect(describeRecurrence(null)).toBe('Does not repeat');
    expect(describeRecurrence('bogus')).toBe('Does not repeat');
  });

  test('maps each recurrence value to a phrase', () => {
    expect(describeRecurrence('daily')).toBe('Repeats daily');
    expect(describeRecurrence('weekly')).toBe('Repeats weekly');
    expect(describeRecurrence('monthly')).toBe('Repeats monthly');
    expect(describeRecurrence('quarterly')).toBe('Repeats quarterly');
    expect(describeRecurrence('yearly')).toBe('Repeats yearly');
  });

  test('appends the end date when present', () => {
    expect(describeRecurrence('monthly', '2027-06-30')).toBe('Repeats monthly until 30 Jun 2027');
  });

  test('ignores the end date for non-recurring events and invalid dates', () => {
    expect(describeRecurrence('none', '2027-06-30')).toBe('Does not repeat');
    expect(describeRecurrence('yearly', 'garbage')).toBe('Repeats yearly');
  });
});

test.describe('describeReminder', () => {
  test('maps the form options to phrases', () => {
    expect(describeReminder(0)).toBe('Day of event');
    expect(describeReminder(1)).toBe('1 day before');
    expect(describeReminder(3)).toBe('3 days before');
    expect(describeReminder(7)).toBe('1 week before');
    expect(describeReminder(14)).toBe('2 weeks before');
  });

  test('treats null/zero as day-of and coerces numeric strings', () => {
    expect(describeReminder(null)).toBe('Day of event');
    expect(describeReminder('7')).toBe('1 week before');
  });

  test('falls back to "N days before" for unmapped positive values', () => {
    expect(describeReminder(5)).toBe('5 days before');
  });
});
