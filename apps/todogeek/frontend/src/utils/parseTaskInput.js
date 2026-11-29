/**
 * The task-line parser lives in `@geeksuite/task-grammar` since 2026-11-14
 * (packages/task-grammar/src/parseTaskInput.js), shared with NoteGeek's
 * handwritten journal lines, StartGeek and GeekDay.
 *
 * ## One flag (2026-11-29)
 * TodoGeek has one priority: important or not. The shared grammar still
 * reads three levels and an "important" kind (StartGeek's drafts round-trip
 * them), so the line is read there and settled here:
 *
 * - `!high` is the flag (priority 1);
 * - a leading `!` is the same flag, not a separate kind of task;
 * - `!medium` and `!low` are read (so they do not end up in the words) and
 *   set nothing, and are not underlined as understood;
 * - a leading `?` ("question") is not a kind: it stays in the words.
 */
import {
  parseTaskInputDetailed as readDetailed,
  buildRecurrenceRule,
  frequencyFromRecurrenceRule,
  recurrenceParts,
  reanchorRecurrenceRule,
  WEEKDAYS_BYDAY,
} from '@geeksuite/task-grammar';

export { buildRecurrenceRule, frequencyFromRecurrenceRule, recurrenceParts, reanchorRecurrenceRule, WEEKDAYS_BYDAY };

export function parseTaskInputDetailed(text, options) {
  const parsed = readDetailed(text, options);
  let { priority, signifier, spans = [] } = parsed;
  if (priority && priority !== 1) {
    priority = undefined;
    spans = spans.filter((s) => s.kind !== 'priority');
  }
  if (signifier === '!') {
    signifier = '*';
    priority = 1;
    spans = spans.map((s) => (s.kind === 'signifier' ? { ...s, kind: 'priority' } : s));
  }
  let { content } = parsed;
  if (signifier === '?') {
    // "Question" is not a kind here any more: the mark stays in the words.
    const mark = spans.find((sp) => sp.kind === 'signifier');
    const gap = mark && /\s/.test(String(text ?? '')[mark.end] || '') ? ' ' : '';
    signifier = '*';
    spans = spans.filter((sp) => sp.kind !== 'signifier');
    if (content) content = `?${gap}${content}`;
  }
  return { ...parsed, content, priority, signifier, spans };
}

export default function parseTaskInput(text, options) {
  // eslint-disable-next-line no-unused-vars
  const { spans, ...fields } = parseTaskInputDetailed(text, options);
  return fields;
}
