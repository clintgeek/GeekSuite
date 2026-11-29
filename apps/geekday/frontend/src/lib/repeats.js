/**
 * A repeat in plain words ("every Monday", "every 2 weeks"), never an RRULE.
 *
 * The same words TodoGeek's add box shows (apps/todogeek/frontend/src/utils/repeats.js,
 * `describeRepeat`, 2026-11-29), restated here because one app cannot import
 * another's source. The rule is read with the shared grammar's `recurrenceParts`.
 */
import { recurrenceParts, WEEKDAYS_BYDAY } from '@geeksuite/task-grammar';

const WEEKDAYS = WEEKDAYS_BYDAY.join(',');
const DAY_NAMES = { SU: 'Sunday', MO: 'Monday', TU: 'Tuesday', WE: 'Wednesday', TH: 'Thursday', FR: 'Friday', SA: 'Saturday' };

/** 1 → "1st", 22 → "22nd", 28 → "28th". */
export function ordinal(n) {
  const v = n % 100;
  if (v >= 11 && v <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;
}

const plural = (n, word) => (n === 1 ? `every ${word}` : `every ${n} ${word}s`);

/**
 * `rule` in plain words, lower case. `day` (a Date at local midnight of the
 * task's day) names the weekday or date a weekly or monthly repeat falls on.
 * '' when there is no rule; 'repeats' for a rule these words cannot say.
 */
export function describeRepeat(rule, day = null) {
  const parts = recurrenceParts(rule);
  if (!parts) return '';
  const { freq, interval, byDay } = parts;
  const valid = day instanceof Date && !Number.isNaN(day.getTime());
  const weekday = valid ? day.toLocaleDateString('en-US', { weekday: 'long' }) : '';
  if (freq === 'weekly' && byDay.join(',') === WEEKDAYS && interval === 1) return 'every weekday';
  if (byDay.length) {
    const names = byDay.map((d) => DAY_NAMES[d]);
    const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0];
    return interval === 1 ? `every ${list}` : `every ${interval} weeks on ${list}`;
  }
  if (freq === 'daily') return plural(interval, 'day');
  if (freq === 'weekly') {
    if (interval === 1) return valid ? `every ${weekday}` : 'every week';
    return plural(interval, 'week');
  }
  if (freq === 'monthly') {
    if (interval === 1) return valid ? `every month on the ${ordinal(day.getDate())}` : 'every month';
    return plural(interval, 'month');
  }
  if (freq === 'yearly') {
    if (interval !== 1) return plural(interval, 'year');
    return valid ? `every year on ${day.toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}` : 'every year';
  }
  return 'repeats';
}
