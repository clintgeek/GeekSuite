/**
 * addPreview.js — the add box's one grey line under the field: what the line
 * was understood to mean, in a few words ("tomorrow at 2pm · #work · important",
 * "today · every weekday").
 * Empty until the line has words of its own.
 */
import { spokenDate } from '../../utils/quickAdd';
import { describeRepeat } from '../../utils/repeats';

const KIND_WORD = { '@': 'event', '-': 'note' };

/**
 * @param {object|null} parsed  parseTaskInputDetailed's result
 * @param {Date} now
 * @returns {string}
 */
export function previewLine(parsed, now = new Date()) {
  if (!parsed?.content) return '';
  const parts = [];
  const kind = KIND_WORD[parsed.signifier];
  if (kind) parts.push(kind);
  // No date typed: a task has none; a note, an event or a repeat is today's.
  if (parsed.dueDate) parts.push(spokenDate(parsed, now));
  else if (kind || parsed.recurrenceRule) parts.push('today');
  // The repeat in words: "every Monday", "every 2 weeks" (2026-11-29).
  if (parsed.recurrenceRule) parts.push(describeRepeat(parsed.recurrenceRule, parsed.dueDate ? new Date(parsed.dueDate) : now) || 'repeats');
  const tags = [...(parsed.tags || []).map((t) => `#${t}`), ...(parsed.blocked ? ['#blocked'] : [])];
  if (tags.length) parts.push(tags.join(' '));
  if (parsed.priority === 1) parts.push('important');
  if (parsed.private) parts.push('private');
  if (parsed.noteGeekNote) parts.push('+ NoteGeek note');
  else if (parsed.note) parts.push('with a note');
  return parts.join(' · ');
}
