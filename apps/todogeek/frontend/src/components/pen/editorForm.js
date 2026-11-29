/**
 * editorForm.js — the inline editor's form model: a task in, form values out,
 * and back to only the fields that changed (see InlineEditor.jsx).
 */
import { format } from 'date-fns';
import { normalizeTags } from '@geeksuite/tags';
import { localDateString } from '@geeksuite/utils';
import { hasDueTime, dueDayKey } from '../../utils/dueDate';
import { isImportant } from '../../utils/penViews';
import { everyCount, repeatChoiceOf, ruleForChoice } from '../../utils/repeats';


/**
 * The editor's Tags field → tags. Spaces and commas separate tags; each one
 * is spelled in the suite standard (`@geeksuite/tags`): `#GeekSuite` →
 * `geek-suite`, `#Home/Garage` → `home/garage`, duplicates after that once.
 */
export const parseTagText = (text) => normalizeTags(String(text ?? '').split(/[\s,]+/));

export const isRepeating = (task) => Boolean(task?.recurrenceRule || task?.seriesId || String(task?.id ?? '').startsWith('virtual_'));

/**
 * Can the editor offer the Repeats choice for this task? Every task can
 * (2026-11-29), except an occurrence that has its own row (moved or edited
 * on its own): it carries no rule of its own to show, so its series is
 * changed from one of its other occurrences.
 */
export const canChooseRepeat = (task) => !(task?.seriesId && !task?.recurrenceRule);

/** The form's starting values for a task. */
export function initialForm(task) {
  // The task, not its bare dueDate: its hasDueTime flag wins (contract C2).
  const subject = task && 'dueDate' in task ? task : null;
  const timed = hasDueTime(subject);
  const { repeat, every } = repeatChoiceOf(task?.recurrenceRule);
  return {
    content: task?.content || '',
    date: dueDayKey(subject),
    time: timed ? format(new Date(task.dueDate), 'HH:mm') : '',
    tags: (task?.tags || []).map((t) => `#${t}`).join(' '),
    // One flag (2026-11-29): priority 1, or the old `!` kind.
    important: isImportant(task),
    note: task?.note || '',
    repeat,
    every,
    private: task?.private === true,
  };
}

/** The due date the form describes: null, `yyyy-MM-dd`, or an ISO instant. */
export function formDueDate({ date, time }) {
  if (!date) return null;
  if (!time) return date;
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  return new Date(y, m - 1, d, hh, mm, 0, 0).toISOString();
}

const COUNTED = new Set(['days', 'weeks']);

/** Did the Repeats choice (or its "every N") change? */
export function repeatChanged(start, form) {
  if (form.repeat !== start.repeat) return true;
  return COUNTED.has(form.repeat) && everyCount(form.every) !== everyCount(start.every);
}

/** Only what changed, in updateTask's field names. */
export function changedFields(task, form, { today = new Date() } = {}) {
  const start = initialForm(task);
  const out = {};
  if (form.content.trim() !== start.content) out.content = form.content.trim();
  if (form.date !== start.date || form.time !== start.time) out.dueDate = formDueDate(form);
  const tags = parseTagText(form.tags);
  if (tags.join(' ') !== parseTagText(start.tags).join(' ')) out.tags = tags;
  if (Boolean(form.important) !== start.important) {
    out.priority = form.important ? 1 : null;
    // The old "important" kind is the same flag: taking the flag off takes it off too.
    if (!form.important && task?.signifier === '!') out.signifier = '*';
  }
  if (form.note.trim() !== start.note.trim()) out.note = form.note.trim() || null;
  if (Boolean(form.private) !== start.private) out.private = Boolean(form.private);
  if (canChooseRepeat(task) && repeatChanged(start, form)) {
    // A repeat starts on the task's date — today for a task with no date —
    // and the date goes with the rule, so a series that stops repeating is
    // left on the day shown, not on its first day months ago. A date-only
    // repeat is anchored on its day's UTC midnight (the date-only
    // convention), not 09:00 local: no phantom time (2026-11-28).
    const due = formDueDate(form) ?? (form.repeat === 'none' ? null : localDateString(today));
    const anchor = due ? new Date(due.length === 10 ? `${due}T00:00:00.000Z` : due) : undefined;
    const rule = ruleForChoice(form.repeat, form.every, anchor);
    if (rule !== undefined) {
      out.recurrenceRule = rule;
      out.dueDate = due;
    }
  }
  return out;
}
