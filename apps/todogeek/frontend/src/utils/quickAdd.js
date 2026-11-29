/**
 * quickAdd.js — from one typed line to a createTask call, and to the words a
 * screen reader hears about what the line was understood to mean.
 *
 * The parser (`parseTaskInput.js`) reads the grammar; this file decides what
 * the add box sends:
 *
 * - **No date typed → no date** (2026-11-29; `toCreateInput`'s `undated`
 *   option). The task sits on Today until it is done and never goes late.
 *   Until then it was sent as today, date-only, so every task left over was
 *   "1 day late" the next morning. A note (`-`), an event (`@`) and a repeat
 *   still belong to today.
 * - **A date without a time → date-only** (`yyyy-MM-dd`, stored as UTC
 *   midnight), for the same reason. A typed time (`/friday 2pm`,
 *   `tomorrow 2pm`) is sent as the instant.
 * - **Repeating entries follow the same rule** (2026-11-28): a repeat typed
 *   with a time is anchored on that instant; one typed without a time is
 *   date-only, its RRULE's DTSTART on the day's UTC midnight, so it no
 *   longer shows a phantom "9am" or qualifies for a 9am push.
 * - **`~blocked` is a `#blocked` tag.** The parked state has no screen any
 *   more (SIMPLE_PLAN "Out of the UI"), so the token still parses but files
 *   the entry as an ordinary task tagged `blocked`, with any reason kept in
 *   its note as "Blocked: …".
 * - `$^note` goes to NoteGeek and is NOT part of the task input.
 * - `(private)` sends `private: true`. It is only ever sent when true, so a
 *   gateway that predates the field never sees it from an ordinary entry.
 */
import { format } from 'date-fns';
import { describeRepeat } from './repeats';

const KIND_WORD = { '@': 'event', '-': 'note' };

// The line → createTask mapping lives in the shared grammar package, so
// NoteGeek's handwritten journal lines become the same task (2026-11-14).
export { toCreateInput } from '@geeksuite/task-grammar';

/** "today", "tomorrow", "Friday 3 October", with ", at 2pm" when timed. */
export function spokenDate(parsed, now = new Date()) {
  if (!parsed?.dueDate) return '';
  const d = new Date(parsed.dueDate);
  const a = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const b = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const diff = Math.round((b - a) / 86400000);
  const day = diff === 0 ? 'today' : diff === 1 ? 'tomorrow' : format(d, 'EEEE d MMMM');
  if (!parsed.hasTime) return day;
  const time = format(d, d.getMinutes() ? 'h:mm a' : 'h a').toLowerCase();
  return `${day} at ${time}`;
}

/**
 * What the add box understood, as one sentence for `aria-describedby`.
 * Empty input says how to use the box instead.
 */
export function describeParse(parsed, now = new Date()) {
  if (!parsed) return 'Type a task and press Enter.';
  if (!parsed.content) {
    return parsed.spans?.length ? 'Add some words for the task itself.' : 'Type a task and press Enter.';
  }
  const parts = [`Task: ${parsed.content}.`];
  const kind = KIND_WORD[parsed.signifier];
  if (kind) parts.push(`Marked as a${kind === 'event' ? 'n' : ''} ${kind}.`);
  // A task typed without a date has none (2026-11-29); a note, an event or a
  // repeat still belongs to today.
  if (parsed.dueDate) parts.push(`Due ${spokenDate(parsed, now)}.`);
  else if (kind || parsed.recurrenceRule) parts.push('Due today.');
  else parts.push('No date.');
  if (parsed.priority === 1) parts.push('Important.');
  const tags = [...(parsed.tags || []), ...(parsed.blocked ? ['blocked'] : [])];
  if (tags.length) parts.push(`Tagged ${tags.join(', ')}.`);
  if (parsed.recurrenceRule) {
    const words = describeRepeat(parsed.recurrenceRule, parsed.dueDate ? new Date(parsed.dueDate) : now);
    parts.push(words ? `Repeats ${words}.` : 'Repeats.');
  }
  if (parsed.private) parts.push('Private: hidden until you tap it.');
  if (parsed.note) parts.push('With a note.');
  if (parsed.noteGeekNote) parts.push('Note saved to NoteGeek.');
  return parts.join(' ');
}

/**
 * The line with the `(private)` token added (at the end) or every copy of it
 * taken out — what the add box's Private tick box does, so the box and the
 * token are one thing: the line is the only state.
 */
export function setPrivateToken(text, on) {
  const line = String(text ?? '');
  const has = /\(private\)/i.test(line);
  if (on) {
    if (has) return line;
    const trimmed = line.replace(/\s+$/, '');
    return trimmed ? `${trimmed} (private)` : '(private) ';
  }
  if (!has) return line;
  return line.replace(/\s*\(private\)/gi, '').replace(/^\s+/, '').replace(/\s{2,}/g, ' ');
}

/** Split a line into plain and understood segments, in order. */
export function segmentLine(text, spans = []) {
  const out = [];
  let at = 0;
  for (const span of [...spans].sort((a, b) => a.start - b.start)) {
    if (span.start < at) continue;
    if (span.start > at) out.push({ text: text.slice(at, span.start), kind: null });
    out.push({ text: text.slice(span.start, span.end), kind: span.kind });
    at = span.end;
  }
  if (at < text.length) out.push({ text: text.slice(at), kind: null });
  return out;
}
