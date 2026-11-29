/**
 * editorForm.js — the inline editor's form model: a task in, form values out,
 * and back to only the fields that changed (see InlineEditor.jsx).
 */
import { format } from 'date-fns';
import { normalizeTags } from '@geeksuite/tags';
import { hasDueTime, dueDayKey } from '../../utils/dueDate';
import { isImportant } from '../../utils/penViews';
import { buildRecurrenceRule, frequencyFromRecurrenceRule } from '../../utils/parseTaskInput';


/**
 * The editor's Tags field → tags. Spaces and commas separate tags; each one
 * is spelled in the suite standard (`@geeksuite/tags`): `#GeekSuite` →
 * `geek-suite`, `#Home/Garage` → `home/garage`, duplicates after that once.
 */
export const parseTagText = (text) => normalizeTags(String(text ?? '').split(/[\s,]+/));

export const isRepeating = (task) => Boolean(task?.recurrenceRule || task?.seriesId || String(task?.id ?? '').startsWith('virtual_'));

/** The form's starting values for a task. */
export function initialForm(task) {
  const timed = hasDueTime(task?.dueDate);
  return {
    content: task?.content || '',
    date: dueDayKey(task?.dueDate),
    time: timed ? format(new Date(task.dueDate), 'HH:mm') : '',
    tags: (task?.tags || []).map((t) => `#${t}`).join(' '),
    // One flag (2026-11-29): priority 1, or the old `!` kind.
    important: isImportant(task),
    note: task?.note || '',
    repeat: frequencyFromRecurrenceRule(task?.recurrenceRule),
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

/** Only what changed, in updateTask's field names. */
export function changedFields(task, form) {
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
  if ('recurrenceRule' in (task || {}) && isRepeating(task) && form.repeat !== start.repeat) {
    // A date-only repeat is anchored on its day's UTC midnight (the
    // date-only convention), not 09:00 local: no phantom time (2026-11-28).
    const anchor = formDueDate(form);
    out.recurrenceRule = buildRecurrenceRule(form.repeat, anchor ? new Date(anchor.length === 10 ? `${anchor}T00:00:00.000Z` : anchor) : undefined);
  }
  return out;
}
