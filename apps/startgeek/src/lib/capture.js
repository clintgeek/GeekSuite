// capture.js — one capture, written once (SUITE_REVIEW_2026-11, ranked item 8).
//
// Two ways the command box used to file the same line twice:
//   1. Double Enter (or the phone's Go key tapped twice) on a slow gateway —
//      nothing stopped a second `createTask` while the first was in flight.
//   2. A line with a follow-up step (a `$^note` for NoteGeek) whose
//      follow-up failed: the task existed, the text stayed in the box, and
//      Enter again created a second task.
//
// The fixes, kept pure so `node --test` can pin them (no component runner here):
//   - `createBusyGuard()`: one capture at a time; a second Enter is dropped.
//   - `captureAttemptFor()`: a capture carries a `clientId`; TodoGeek's
//     `createTask` is idempotent per (user, clientId), so a retry of the SAME
//     line reuses it and gets the first task back instead of a new one.
//   - `runTaskCapture()`: records which steps finished, so a retry resumes at
//     the step that failed and never repeats one that worked.
//
// Notes have no idempotency key on the gateway (createNote takes none), so
// a note capture is protected by the busy guard only.

import {
  parseTaskInput,
  reanchorRecurrenceRule,
  recurrenceParts,
  toCreateInput,
} from '@geeksuite/task-grammar'
import { formatTime } from './time.js'

/** A fresh id for one capture. */
export function newClientId() {
  const c = globalThis.crypto
  if (c && typeof c.randomUUID === 'function') return `startgeek-${c.randomUUID()}`
  return `startgeek-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
}

/**
 * The attempt for this line: the previous one when it was for the same line
 * (a retry), otherwise a new one with its own clientId. `key` is whatever
 * identifies the line — editing the text makes it a different capture.
 */
export function captureAttemptFor(previous, key, makeId = newClientId) {
  if (previous && previous.key === key) return previous
  return { key, clientId: makeId(), taskId: null, noteDone: false }
}

/**
 * TodoGeek's one flag (2026-11-29): a task is important (priority 1) or it
 * is not. The shared grammar still reads three levels and a leading `!`
 * kind, so the line is settled here the way TodoGeek's own wrapper
 * (apps/todogeek/frontend/src/utils/parseTaskInput.js) settles it:
 *
 * - `!high` is the flag; a leading `!` is the same flag, not a kind;
 * - `!medium` / `!low` (and a draft's 2 or 3) are read and set nothing.
 *
 * The `?` kind is left as the grammar reads it.
 */
export function settleFields(fields) {
  if (!fields) return fields
  let { signifier } = fields
  let important = Number(fields.priority) === 1
  if (signifier === '!') {
    signifier = '*'
    important = true
  }
  return { ...fields, signifier, priority: important ? 1 : undefined }
}

/** A typed `>` line, read by the shared grammar and settled to one flag. */
export function readTaskLine(line, options) {
  return settleFields(parseTaskInput(line, options))
}

/**
 * The `createTask` variables for parsed fields, through the shared grammar's
 * own mapping (`toCreateInput` in `@geeksuite/task-grammar`), so a line typed
 * here becomes exactly the task the same line typed into TodoGeek becomes:
 *
 * - no date → NO date (2026-11-29, `undated: true`, as TodoGeek's add box):
 *   the task sits on Today until it is done and never goes late. A note
 *   (`-`), an event (`@`) and a repeat still get today. A date without a
 *   time → date-only; a typed time → the instant, with `hasDueTime` said
 *   out loud (contract C2);
 * - one flag: priority 1 or nothing (`settleFields`);
 * - `(private)` → `private: true`;
 * - `~blocked` → a `#blocked` tag with the reason in the note, as TodoGeek
 *   files it (still parsed; no longer in the help);
 * - `$^note` is not part of the task: `runTaskCapture` sends it to NoteGeek.
 *
 * Null when no words are left once the tokens are read (`> #work /tomorrow`):
 * there is no task to add, and the gateway would refuse an empty one.
 */
export function taskVariables(fields, clientId, now = new Date()) {
  const { input } = toCreateInput(
    settleFields({ ...fields, content: fields.content || '' }),
    { today: now, explicit: true, undated: true },
  )
  return input ? { ...input, clientId } : null
}

/** What TodoGeek's add box says for a line with no words left. */
export const NOTHING_TO_ADD = 'Nothing to add: type some words for the task.'

/**
 * A model draft (`glanceDraft`) as the fields the grammar would have read.
 * Its `dueDate` is always a local date-time ("YYYY-MM-DDTHH:MM:SS"), so a
 * dated draft is a timed one, as it was before the shared mapping.
 *
 * The model only returns content, date, priority, tags and signifier. The
 * tokens the grammar reads with certainty — `(private)`, `~blocked` and its
 * reason, `^note`, `$^note`, a repeat (`every 2 weeks`, `(daily)`) — come
 * from the line the person typed (`line`), so a drafted task keeps them
 * exactly as the direct path would (until 2026-11-20 a drafted `(private)`
 * task arrived unmasked). A draft with no date is a task with no date, and a
 * draft priority other than 1 is no flag (`settleFields`).
 */
export function draftFields(draft, line = '') {
  if (!draft) return {}
  const typed = line ? parseTaskInput(line) : {}
  let dueDate = draft.dueDate ? new Date(draft.dueDate) : undefined
  let hasTime = Boolean(draft.dueDate)
  let recurrenceRule = typed.recurrenceRule
  if (recurrenceRule) {
    if (dueDate && !Number.isNaN(dueDate.getTime())) {
      // A repeat's RRULE anchors on its due date: move the typed rule onto
      // the model's date WITHOUT losing its INTERVAL or BYDAY ("every 2
      // weeks", "every weekday"). Until 2026-11-29 this rebuilt the rule
      // from its bare frequency, so "every 2 weeks" saved as weekly.
      recurrenceRule = reanchorRecurrenceRule(recurrenceRule, dueDate) || recurrenceRule
    } else if (typed.dueDate) {
      // No date from the model: the repeat starts where the typed line put
      // it ("every monday" is the next Monday).
      dueDate = new Date(typed.dueDate)
      hasTime = Boolean(typed.hasTime)
    }
  }
  return settleFields({
    content: draft.content || '',
    signifier: draft.signifier || '*',
    priority: draft.priority || undefined,
    tags: draft.tags?.length ? draft.tags : undefined,
    dueDate,
    hasTime,
    note: typed.note,
    noteGeekNote: typed.noteGeekNote,
    recurrenceRule,
    blocked: typed.blocked,
    blockedReason: typed.blockedReason,
    private: typed.private,
  })
}

const BYDAY_NAME = { MO: 'Monday', TU: 'Tuesday', WE: 'Wednesday', TH: 'Thursday', FR: 'Friday', SA: 'Saturday', SU: 'Sunday' }
const UNIT = { daily: 'day', weekly: 'week', monthly: 'month', yearly: 'year' }

/**
 * How a rule repeats, in the words it was typed in: "every day", "every 2
 * weeks", "every weekday", "every Monday". Null with no readable rule.
 */
export function repeatWords(rule) {
  const parts = recurrenceParts(rule)
  if (!parts) return null
  const { freq, interval, byDay } = parts
  const unit = UNIT[freq]
  if (!unit) return null
  const every = interval > 1 ? `every ${interval} ${unit}s` : `every ${unit}`
  if (freq === 'weekly' && byDay.length) {
    const weekdays = ['MO', 'TU', 'WE', 'TH', 'FR']
    if (interval === 1 && byDay.length === 5 && weekdays.every((d) => byDay.includes(d))) return 'every weekday'
    const names = byDay.map((d) => BYDAY_NAME[d]).join(', ')
    return interval > 1 ? `${every} on ${names}` : `every ${names}`
  }
  return every
}

/**
 * A due day in the fewest words that cannot be misread: today, tomorrow,
 * yesterday; the weekday and date within the coming week ("Fri 20"); with the
 * month beyond that or in the past ("Thu 5 Mar"), and the year when it is
 * not this one ("Mon 5 Jan 2027").
 */
function dayWords(d, diff, now) {
  if (diff === 0) return 'today'
  if (diff === 1) return 'tomorrow'
  if (diff === -1) return 'yesterday'
  const day = `${d.toLocaleDateString('en-US', { weekday: 'short' })} ${d.getDate()}`
  if (diff > 1 && diff < 7) return day
  const month = d.toLocaleDateString('en-US', { month: 'short' })
  return d.getFullYear() === now.getFullYear() ? `${day} ${month}` : `${day} ${month} ${d.getFullYear()}`
}

/**
 * The words the capture toast uses for what was understood:
 * "Added for Thu 19 · 2pm · important · #work · private". A task typed
 * without a date has none (2026-11-29): "Added, no date · #work". `hour12`
 * follows the clock setting.
 */
export function describeCapture(rawFields, { now = new Date(), hour12 = true } = {}) {
  const fields = settleFields(rawFields || {})
  const parts = []
  let head = 'Added, no date'
  const dated = fields.dueDate ? new Date(fields.dueDate) : null
  if (dated && !Number.isNaN(dated.getTime())) {
    const a = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    const b = new Date(dated.getFullYear(), dated.getMonth(), dated.getDate())
    const diff = Math.round((b - a) / 86400000)
    head = `Added for ${dayWords(dated, diff, now)}`
    if (fields.hasTime) parts.push(formatTime(dated, hour12))
  } else if (fields.signifier === '-' || fields.signifier === '@' || fields.recurrenceRule) {
    // A note, an event and a repeat still belong to today.
    head = 'Added for today'
  }
  const repeat = fields.recurrenceRule ? repeatWords(fields.recurrenceRule) : null
  if (repeat) parts.push(repeat)
  if (fields.priority === 1) parts.push('important')
  const tags = [...(fields.tags || [])]
  // `~blocked` files a #blocked tag; said once even when #blocked was typed too.
  if (fields.blocked && !tags.some((t) => String(t).toLowerCase() === 'blocked')) tags.push('blocked')
  for (const tag of tags) parts.push(`#${tag}`)
  if (fields.private) parts.push('private')
  return [head, ...parts].join(' · ')
}

/**
 * Run the steps of a task capture that have not run yet, recording each one
 * on `attempt` as it finishes. A failing step throws with `err.captureStep`
 * set to 'task' | 'note'; everything before it stays recorded.
 *
 * @param {object} fields  parsed fields (parseTaskInput or a confirmed draft)
 * @param {object} attempt from captureAttemptFor — mutated
 * @param {{ createTask: (vars) => Promise<{id: string}>,
 *   createNote: (text: string) => Promise<unknown> }} steps
 */
export async function runTaskCapture(fields, attempt, steps, now = new Date()) {
  const step = async (name, fn) => {
    try {
      return await fn()
    } catch (err) {
      const wrapped = err instanceof Error ? err : new Error(String(err))
      wrapped.captureStep = name
      throw wrapped
    }
  }

  if (!attempt.taskId) {
    const variables = taskVariables(fields, attempt.clientId, now)
    if (!variables) {
      // Refused here, with no request: nothing is filed, the line stays.
      const err = new Error(NOTHING_TO_ADD)
      err.captureStep = 'task'
      err.nothingToAdd = true
      throw err
    }
    const task = await step('task', () => steps.createTask(variables))
    attempt.taskId = task?.id || null
    if (!attempt.taskId) {
      const err = new Error("Couldn't add the task")
      err.captureStep = 'task'
      throw err
    }
  }

  if (fields.noteGeekNote && !attempt.noteDone) {
    await step('note', () => steps.createNote(fields.noteGeekNote))
    attempt.noteDone = true
  }

  return attempt
}

/**
 * What to say when a task capture failed. A failure AFTER the task exists
 * says so — the person must not think nothing was filed — and that Enter
 * finishes the rest (the retry resumes, it does not re-create).
 * Returns null when the failure was the task itself: the caller's ordinary
 * failure message applies.
 */
export function partialCaptureMessage(err, attempt) {
  if (!attempt?.taskId || err?.captureStep === 'task') return null
  if (err?.captureStep === 'note') return "Task added, but the NoteGeek note wasn't saved. Press Enter to try the note again."
  return null
}

/**
 * One capture at a time. `run(fn)` returns undefined without calling `fn`
 * while an earlier run is still in flight.
 */
export function createBusyGuard() {
  let busy = false
  return {
    get busy() {
      return busy
    },
    async run(fn) {
      if (busy) return undefined
      busy = true
      try {
        return await fn()
      } finally {
        busy = false
      }
    },
  }
}
