import { cal, fmt } from '../../utils/plainWords.js';

/**
 * How a guessed number is said. Same words on the row, the strip and Edit, so
 * a guess never looks like a number read off a label.
 */

/** "about 450 cal" for a guess, "450 cal" otherwise. */
export const entryCal = (calories, estimated) => (estimated ? `about ${cal(calories)}` : cal(calories));

/** The background check changed a number that was already on the screen. */
export const changedWords = ({ from, to }) => `We checked this and changed it from ${fmt(from)} to ${fmt(to)}.`;

/**
 * What the background check did to a stored entry, read from the note it
 * leaves (`reviewLoggedEntries`: "Adjusted 1400 \u2192 700 cal on review"), or
 * null. Only while the entry still says that number: one a person has changed
 * since is theirs, and the old note is history.
 */
export function reviewOf(log) {
  const found = /Adjusted (\d+) \u2192 (\d+) cal on review/.exec(String(log?.notes || ''));
  if (!found) return null;
  const [from, to] = [Number(found[1]), Number(found[2])];
  const now = Math.round((Number(log?.nutrition?.calories_per_serving) || 0) * (Number(log?.servings) || 1));
  return now === to && from !== to ? { from, to, nutrition: log.nutrition } : null;
}
