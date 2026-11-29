/**
 * repeats.js — repeating tasks in plain words (UX review 2026-11-29 §3,
 * SIMPLE_PLAN Phase 2: "I'd like to use them if they weren't so complicated
 * to figure out").
 *
 * A repeat is stored as an RRULE (`DTSTART:…\nRRULE:FREQ=…`), and no RRULE
 * text is ever shown. This file is the one place that turns a rule into
 * words ("every weekday", "every 2 weeks", "every month on the 28th"), into
 * the editor's Repeats choice, and a choice back into a rule.
 *
 * The choices (the editor's Repeats menu):
 *   none      Never
 *   daily     Every day
 *   weekdays  Weekdays (Mon–Fri)        FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR
 *   weekly    Every week on <the day>   FREQ=WEEKLY, anchored on that day
 *   monthly   Every month on the <nth>  FREQ=MONTHLY, anchored on that date
 *   days      Every N days              FREQ=DAILY;INTERVAL=N
 *   weeks     Every N weeks             FREQ=WEEKLY;INTERVAL=N
 *   custom    a rule written some other way (kept as it is unless changed)
 *
 * "The day" and "the date" come from the task's own date — a repeat is
 * anchored on it (its DTSTART), so "every week" on a Saturday task is every
 * Saturday.
 */
import { format } from 'date-fns';
import { buildRecurrenceRule, recurrenceParts, WEEKDAYS_BYDAY } from './parseTaskInput';

const WEEKDAYS = WEEKDAYS_BYDAY.join(',');
const DAY_NAMES = { SU: 'Sunday', MO: 'Monday', TU: 'Tuesday', WE: 'Wednesday', TH: 'Thursday', FR: 'Friday', SA: 'Saturday' };

/** 1 → "1st", 22 → "22nd", 28 → "28th". */
export function ordinal(n) {
  const v = n % 100;
  if (v >= 11 && v <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;
}

/** The editor's choice for a rule: { repeat, every } (every = the N of "every N days"). */
export function repeatChoiceOf(rule) {
  const parts = recurrenceParts(rule);
  if (!parts) return { repeat: 'none', every: '2' };
  const { freq, interval, byDay } = parts;
  const days = byDay.join(',');
  if (freq === 'weekly' && days === WEEKDAYS && interval === 1) return { repeat: 'weekdays', every: '2' };
  if (byDay.length) return { repeat: 'custom', every: '2' };
  if (freq === 'daily') return interval === 1 ? { repeat: 'daily', every: '2' } : { repeat: 'days', every: String(interval) };
  if (freq === 'weekly') return interval === 1 ? { repeat: 'weekly', every: '2' } : { repeat: 'weeks', every: String(interval) };
  if (freq === 'monthly' && interval === 1) return { repeat: 'monthly', every: '2' };
  return { repeat: 'custom', every: '2' };
}

/** The N of "every N days", clamped to something the gateway accepts. */
export function everyCount(every) {
  const n = parseInt(String(every ?? ''), 10);
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(n, 99);
}

/**
 * The rule for a choice, anchored on `anchor` (a Date: a date-only task's
 * UTC midnight, or a timed task's instant). Null for "Never"; undefined for
 * "custom" (leave the rule alone).
 */
export function ruleForChoice(repeat, every, anchor) {
  switch (repeat) {
    case 'none': return null;
    case 'daily': return buildRecurrenceRule('daily', anchor);
    case 'weekdays': return buildRecurrenceRule('weekly', anchor, { byDay: WEEKDAYS_BYDAY });
    case 'weekly': return buildRecurrenceRule('weekly', anchor);
    case 'monthly': return buildRecurrenceRule('monthly', anchor);
    case 'days': return buildRecurrenceRule('daily', anchor, { interval: everyCount(every) });
    case 'weeks': return buildRecurrenceRule('weekly', anchor, { interval: everyCount(every) });
    default: return undefined;
  }
}

const plural = (n, word) => (n === 1 ? `every ${word}` : `every ${n} ${word}s`);

/**
 * A rule in plain words, lower case: "every day", "every weekday",
 * "every Monday", "every 2 weeks", "every month on the 28th", "every 3 days".
 * `day` (a Date) names the weekday or the date a weekly or monthly repeat is
 * on — the task's own day. '' when there is no rule.
 */
export function describeRepeat(rule, day = null) {
  const parts = recurrenceParts(rule);
  if (!parts) return '';
  const { freq, interval, byDay } = parts;
  const valid = day instanceof Date && !Number.isNaN(day.getTime());
  if (freq === 'weekly' && byDay.join(',') === WEEKDAYS && interval === 1) return 'every weekday';
  if (byDay.length) {
    const names = byDay.map((d) => DAY_NAMES[d]);
    const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0];
    return interval === 1 ? `every ${list}` : `every ${interval} weeks on ${list}`;
  }
  if (freq === 'daily') return plural(interval, 'day');
  if (freq === 'weekly') {
    if (interval === 1) return valid ? `every ${format(day, 'EEEE')}` : 'every week';
    return plural(interval, 'week');
  }
  if (freq === 'monthly') {
    if (interval === 1) return valid ? `every month on the ${ordinal(day.getDate())}` : 'every month';
    return plural(interval, 'month');
  }
  if (freq === 'yearly') return interval === 1 ? (valid ? `every year on ${format(day, 'd MMMM')}` : 'every year') : plural(interval, 'year');
  return 'repeats';
}

/** The words for the editor's menu, from the day the repeat is anchored on. */
export function repeatOptions(day) {
  const valid = day instanceof Date && !Number.isNaN(day.getTime());
  return [
    { value: 'none', label: 'Never' },
    { value: 'daily', label: 'Every day' },
    { value: 'weekdays', label: 'Weekdays (Mon–Fri)' },
    { value: 'weekly', label: valid ? `Every week on ${format(day, 'EEEE')}` : 'Every week' },
    { value: 'monthly', label: valid ? `Every month on the ${ordinal(day.getDate())}` : 'Every month' },
    { value: 'days', label: 'Every few days…' },
    { value: 'weeks', label: 'Every few weeks…' },
  ];
}

/** "Mon 30 Nov" — the next occurrence, as the "Done. Next: …" toast says it. */
export const nextLabel = (date) => format(date, 'EEE d MMM');
