import {
  addDays,
  addWeeks,
  addMonths,
  addYears,
  parseISO,
  isBefore,
  isSameDay,
  isValid,
  format,
} from 'date-fns';

/**
 * Expand raw calendar rows (physical dates + virtual cost/renewal projections)
 * into the list of dated events the calendar renders.
 *
 * Recurring events (physical or virtual) are expanded into one event per
 * occurrence between their start date and min(recurrence_end_date, now + 2y),
 * capped at 1000 iterations to bound work for pathological inputs.
 *
 * `now` is injectable for deterministic tests; it defaults to the current time.
 *
 * @param {Array<object>} rawDates
 * @param {Date} [now]
 * @returns {Array<object>} expanded events with start/end Date objects
 */
export function expandCalendarEvents(rawDates, now = new Date()) {
  if (!rawDates) return [];
  const expandedEvents = [];
  const limitDate = addYears(now, 2);

  rawDates.forEach((d) => {
    if (!d.date || typeof d.date !== 'string') return;
    const startDate = parseISO(d.date);
    if (!isValid(startDate)) return;

    // Virtual cost / holiday projections get a distinct color, but still go
    // through the recurrence expansion below — a monthly bill or yearly
    // holiday must repeat, not appear once. (Previously these early-returned
    // as a single event, so recurring costs never repeated on the calendar.)
    const colorMap = {
      holiday: 'var(--joy-palette-warning-solidBg)',
      cost: 'var(--joy-palette-success-solidBg)',
      birthday: 'var(--joy-palette-success-500)',
      anniversary: 'var(--joy-palette-danger-500)',
      event: 'var(--joy-palette-primary-500)',
    };
    const color = colorMap[d.type] || undefined;

    const endDate =
      d.end_date && typeof d.end_date === 'string'
        ? parseISO(d.end_date)
        : d.is_all_day
          ? startDate
          : addDays(startDate, 0);
    if (!isValid(endDate)) return;

    const recurEnd =
      d.recurrence_end_date && typeof d.recurrence_end_date === 'string'
        ? parseISO(d.recurrence_end_date)
        : limitDate;
    const baseEvent = { id: d.id, title: d.title, allDay: true, resource: d, color };

    // 'one_off' costs are single events, not a recurrence.
    const isRecurring = d.recurrence && d.recurrence !== 'none' && d.recurrence !== 'one_off';
    if (!isRecurring) {
      expandedEvents.push({ ...baseEvent, start: startDate, end: endDate });
    } else {
      let currentStart = new Date(startDate);
      const duration = endDate.getTime() - startDate.getTime();
      let iterations = 0;
      while (
        isValid(currentStart) &&
        isBefore(currentStart, recurEnd) &&
        isBefore(currentStart, limitDate) &&
        iterations < 1000
      ) {
        iterations++;
        const instanceEnd = new Date(currentStart.getTime() + (isNaN(duration) ? 0 : duration));
        expandedEvents.push({
          ...baseEvent,
          id: `${d.id}_${currentStart.toISOString()}`,
          start: new Date(currentStart),
          end: instanceEnd,
          originalId: d.id,
        });
        switch (d.recurrence) {
          case 'daily':
            currentStart = addDays(currentStart, 1);
            break;
          case 'weekly':
            currentStart = addWeeks(currentStart, 1);
            break;
          case 'monthly':
            currentStart = addMonths(currentStart, 1);
            break;
          case 'quarterly':
            currentStart = addMonths(currentStart, 3);
            break;
          case 'yearly':
            currentStart = addYears(currentStart, 1);
            break;
          default:
            currentStart = addYears(currentStart, 100);
        }
      }
    }
  });
  return expandedEvents;
}

// ---------------------------------------------------------------------------
// Item 25: iCal (.ics) export
// ---------------------------------------------------------------------------

const ICAL_FREQ = { daily: 'DAILY', weekly: 'WEEKLY', monthly: 'MONTHLY', yearly: 'YEARLY' };

// TextEncoder is available in every modern browser and Node — used to count
// UTF-8 octets for RFC 5545 line folding (Buffer is Node-only).
const icalEncoder = new TextEncoder();
const icalByteLen = (s) => icalEncoder.encode(s).length;

/** Escape a TEXT value per RFC 5545 §3.3.11 (backslash, semicolon, comma, newline). */
function icalEscapeText(str) {
  return String(str)
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n/g, '\\n')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\n');
}

/** Format a Date as a UTC iCal DATE-TIME (YYYYMMDDTHHMMSSZ) for DTSTAMP/UNTIL. */
function icalUTCDateTime(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
  );
}

/** Build an RRULE value from a raw event's recurrence fields, or null if not recurring. */
function icalBuildRRule(d) {
  const recur = d.recurrence;
  if (!recur || recur === 'none' || recur === 'one_off') return null;
  let freq;
  let interval = '';
  if (recur === 'quarterly') {
    freq = 'MONTHLY';
    interval = ';INTERVAL=3';
  } else {
    freq = ICAL_FREQ[recur];
  }
  if (!freq) return null;
  let rule = `FREQ=${freq}${interval}`;
  if (
    typeof d.recurrence_end_date === 'string' &&
    /^\d{4}-\d{2}-\d{2}/.test(d.recurrence_end_date)
  ) {
    rule += `;UNTIL=${format(parseISO(d.recurrence_end_date), 'yyyyMMdd')}T235959Z`;
  }
  return rule;
}

/**
 * Fold a content line to RFC 5545's 75-octet limit. Continuation lines are
 * prefixed with a single space; unfolding is `text.replace(/\r\n /g, '')`.
 * Returns an array of physical lines (joined later with CRLF).
 */
function icalFoldLine(line) {
  const MAX = 75;
  if (icalByteLen(line) <= MAX) return [line];
  const parts = [];
  let remaining = line;
  let first = true;
  while (icalByteLen(remaining) > 0) {
    // First physical line may use all 75 octets; a continuation line spends
    // 1 octet on the leading fold space, leaving 74 for content.
    const cap = first ? MAX : MAX - 1;
    const chars = [...remaining];
    let bytes = 0;
    let i = 0;
    let prefix = '';
    for (; i < chars.length; i++) {
      const b = icalByteLen(chars[i]);
      if (bytes + b > cap) break;
      bytes += b;
      prefix += chars[i];
    }
    if (i === 0) {
      // Single character wider than the cap — emit it alone to guarantee progress.
      prefix = chars[0];
      i = 1;
    }
    parts.push(first ? prefix : ` ${prefix}`);
    remaining = chars.slice(i).join('');
    first = false;
  }
  return parts;
}

/**
 * Item 25: serialize raw calendar rows (physical `dates` + virtual cost
 * projections) into an RFC 5545 VCALENDAR string for iCal export.
 *
 * Recurring events are emitted as a single VEVENT carrying an RRULE (rather
 * than expanded into instances), so the file round-trips cleanly into Google
 * Calendar / Apple Calendar and stays editable there.
 *
 * All-day events use VALUE=DATE. `end_date` is stored inclusively by the app,
 * so DTEND is emitted as end_date + 1 day (the exclusive end iCal requires);
 * a single-day event therefore spans exactly one calendar day.
 *
 * @param {Array<object>} rawDates
 * @param {Date} [now] injectable for deterministic DTSTAMP in tests
 * @returns {string} .ics file content (CRLF line endings)
 */
export function generateIcalExport(rawDates, now = new Date()) {
  const lines = [];
  const push = (line) => icalFoldLine(line).forEach((l) => lines.push(l));

  push('BEGIN:VCALENDAR');
  push('VERSION:2.0');
  push('PRODID:-//Hearthstone//Household Calendar//EN');
  push('CALSCALE:GREGORIAN');
  push('METHOD:PUBLISH');

  const dtStamp = icalUTCDateTime(now);
  const list = Array.isArray(rawDates) ? rawDates : [];

  list.forEach((d) => {
    if (!d || typeof d.date !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(d.date)) return;
    const startDate = parseISO(d.date);
    if (!isValid(startDate)) return;

    const endDateStr =
      typeof d.end_date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(d.end_date) ? d.end_date : d.date;
    // end_date is inclusive -> DTEND is the exclusive day after it.
    const dtEnd = format(addDays(parseISO(endDateStr), 1), 'yyyyMMdd');
    const dtStart = format(startDate, 'yyyyMMdd');

    push('BEGIN:VEVENT');
    push(`UID:hearthstone-${d.id}@hearthstone.local`);
    push(`DTSTAMP:${dtStamp}`);
    push(`DTSTART;VALUE=DATE:${dtStart}`);
    push(`DTEND;VALUE=DATE:${dtEnd}`);

    const title = d.emoji ? `${d.emoji} ${d.title || ''}`.trim() : d.title || '(untitled)';
    push(`SUMMARY:${icalEscapeText(title)}`);

    if (d.description) push(`DESCRIPTION:${icalEscapeText(d.description)}`);
    if (d.type) push(`CATEGORIES:${String(d.type).toUpperCase()}`);

    const rrule = icalBuildRRule(d);
    if (rrule) push(`RRULE:${rrule}`);

    push('END:VEVENT');
  });

  push('END:VCALENDAR');
  return lines.join('\r\n');
}

/** Unescape an iCal TEXT value (inverse of icalEscapeText), single-pass so
 *  escaped backslashes (\\) don't corrupt later escapes. */
function icalUnescapeText(str) {
  return String(str).replace(/\\(.)/g, (m, ch) => {
    if (ch === 'n' || ch === 'N') return '\n';
    if (ch === ',') return ',';
    if (ch === ';') return ';';
    if (ch === '\\') return '\\';
    return ch; // unknown escape: drop the backslash
  });
}

/** Extract a YYYY-MM-DD date from an iCal date or date-time value. */
function icalParseDate(value) {
  if (typeof value !== 'string') return null;
  const m = value.match(/^(\d{4})(\d{2})(\d{2})/);
  if (!m) return null;
  return `${m[1]}-${m[2]}-${m[3]}`;
}

/** Map an RRULE string to { recurrence, recurrence_end_date }, or null. */
function icalParseRRule(rruleStr) {
  if (typeof rruleStr !== 'string') return null;
  const parts = {};
  rruleStr.split(';').forEach((p) => {
    const idx = p.indexOf('=');
    if (idx > 0) parts[p.slice(0, idx).toUpperCase()] = p.slice(idx + 1);
  });
  let recurrence = null;
  if (parts.FREQ === 'DAILY') recurrence = 'daily';
  else if (parts.FREQ === 'WEEKLY') recurrence = 'weekly';
  else if (parts.FREQ === 'MONTHLY') recurrence = parts.INTERVAL === '3' ? 'quarterly' : 'monthly';
  else if (parts.FREQ === 'YEARLY') recurrence = 'yearly';
  if (!recurrence) return null;
  return {
    recurrence,
    recurrence_end_date: parts.UNTIL ? icalParseDate(parts.UNTIL) : null,
  };
}

const ICAL_IMPORTABLE_TYPES = ['event', 'birthday', 'anniversary', 'holiday', 'cost'];

/**
 * Item 25: parse an iCal (.ics) file into raw event rows ready to POST to the
 * calendar API. Defensive by design — the input is a user-supplied file, so
 * anything unparseable is skipped rather than throwing.
 *
 * Conventions handled:
 *  - line folding (CRLF/LF + space/tab continuations) is unfolded first;
 *  - DTSTART/DTEND may be VALUE=DATE or date-time; only the date portion is
 *    kept (the app's calendar is all-day oriented);
 *  - DTEND is exclusive, so end_date is emitted as DTEND - 1 day (inclusive),
 *    clamped so it never precedes the start date;
 *  - RRULE FREQ maps back to the app's recurrence values (quarterly is
 *    MONTHLY;INTERVAL=3), and UNTIL becomes recurrence_end_date;
 *  - CATEGORIES maps to the event type when it matches a known type.
 *
 * @param {string} text raw .ics file content
 * @returns {Array<object>} event rows {title, date, end_date, description,
 *   type, emoji, recurrence, recurrence_end_date, is_all_day}
 */
export function parseIcalImport(text) {
  if (typeof text !== 'string' || !text.trim()) return [];
  // Unfold: normalize to \n, then drop a newline that is followed by a space/tab
  // (the RFC 5545 fold marker), rejoining the continuation.
  const unfolded = text.replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '');
  const lines = unfolded.split('\n');

  const events = [];
  let current = null;

  const flush = () => {
    if (current && current.date) events.push(current);
    current = null;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const upper = line.toUpperCase();
    if (upper === 'BEGIN:VEVENT') {
      current = {
        title: '',
        date: null,
        end_date: null,
        description: '',
        type: 'event',
        emoji: '📅',
        recurrence: 'none',
        recurrence_end_date: null,
        is_all_day: 1,
      };
      continue;
    }
    if (upper === 'END:VEVENT') {
      flush();
      continue;
    }
    if (!current) continue; // property outside any VEVENT

    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) continue;
    const propName = line.slice(0, colonIdx).split(';')[0].toUpperCase();
    const value = line.slice(colonIdx + 1);

    switch (propName) {
      case 'SUMMARY':
        current.title = icalUnescapeText(value);
        break;
      case 'DESCRIPTION':
        current.description = icalUnescapeText(value);
        break;
      case 'DTSTART':
        current.date = icalParseDate(value);
        break;
      case 'DTEND': {
        const endStr = icalParseDate(value);
        if (endStr) {
          // DTEND is exclusive -> inclusive end_date is the day before.
          let inclusive = format(addDays(parseISO(endStr), -1), 'yyyy-MM-dd');
          if (current.date && inclusive < current.date) inclusive = current.date;
          current.end_date = inclusive;
        }
        break;
      }
      case 'RRULE': {
        const r = icalParseRRule(value);
        if (r) {
          current.recurrence = r.recurrence;
          if (r.recurrence_end_date) current.recurrence_end_date = r.recurrence_end_date;
        }
        break;
      }
      case 'CATEGORIES': {
        const cat = value.split(',')[0].trim().toLowerCase();
        if (ICAL_IMPORTABLE_TYPES.includes(cat)) current.type = cat;
        break;
      }
      default:
        break;
    }
  }
  flush(); // tolerate a file that ends without END:VEVENT

  return events;
}

// ---------------------------------------------------------------------------
// Item 30: event details panel formatters
// ---------------------------------------------------------------------------

/** Parse a date-ish string ('yyyy-MM-dd' or ISO date-time) to a Date, or null. */
function icalToDateSafe(value) {
  if (typeof value !== 'string') return null;
  const d = parseISO(value);
  return isValid(d) ? d : null;
}

/**
 * Item 30: human-readable date range for the event details panel.
 *
 * `end_date` is stored inclusively, so a single-day event has end_date === date.
 *  - single day        -> "Tue, 29 Dec 2026"
 *  - multi-day, same yr -> "29 Dec – 31 Dec 2026"
 *  - multi-day, cross-yr -> "30 Dec 2026 – 2 Jan 2027"
 * Invalid/missing input degrades gracefully (empty string or single-day form).
 *
 * @param {string} dateStr start date ('yyyy-MM-dd' or ISO date-time)
 * @param {string} [endDateStr] inclusive end date
 * @returns {string} formatted range, or '' if the start date is unparseable
 */
export function formatEventDateRange(dateStr, endDateStr) {
  const start = icalToDateSafe(dateStr);
  if (!start) return '';
  const end = icalToDateSafe(endDateStr);
  if (!end || isSameDay(start, end) || isBefore(end, start)) {
    return format(start, 'EEE, d MMM yyyy');
  }
  if (start.getFullYear() === end.getFullYear()) {
    return `${format(start, 'd MMM')} – ${format(end, 'd MMM yyyy')}`;
  }
  return `${format(start, 'd MMM yyyy')} – ${format(end, 'd MMM yyyy')}`;
}

const RECURRENCE_LABELS = {
  daily: 'Repeats daily',
  weekly: 'Repeats weekly',
  monthly: 'Repeats monthly',
  quarterly: 'Repeats quarterly',
  yearly: 'Repeats yearly',
};

/**
 * Item 30: human-readable recurrence for the details panel. Non-recurring
 * values ('none'/'one_off'/null/unknown) all read "Does not repeat"; a valid
 * recurrence_end_date appends "until <date>".
 *
 * @param {string} recurrence one of the app's recurrence values
 * @param {string} [recurrenceEndDateStr] optional inclusive end date
 * @returns {string} e.g. "Repeats monthly until 30 Jun 2027"
 */
export function describeRecurrence(recurrence, recurrenceEndDateStr) {
  const base = RECURRENCE_LABELS[recurrence];
  if (!base) return 'Does not repeat';
  if (typeof recurrenceEndDateStr === 'string' && /^\d{4}-\d{2}-\d{2}/.test(recurrenceEndDateStr)) {
    const end = icalToDateSafe(recurrenceEndDateStr);
    if (end) return `${base} until ${format(end, 'd MMM yyyy')}`;
  }
  return base;
}

const REMINDER_LABELS = {
  0: 'Day of event',
  1: '1 day before',
  3: '3 days before',
  7: '1 week before',
  14: '2 weeks before',
};

/**
 * Item 30: human-readable reminder for the details panel. Mirrors the options
 * in the event form; unmapped positive values fall back to "N days before".
 *
 * @param {number|string} remindDays days before the event (0 = day of)
 * @returns {string} e.g. "1 week before"
 */
export function describeReminder(remindDays) {
  const n = Number(remindDays);
  if (!Number.isFinite(n) || n <= 0) return 'Day of event';
  return REMINDER_LABELS[n] || `${n} days before`;
}
