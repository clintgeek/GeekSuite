// The capture fallback's judgement layer: when the deterministic parser has
// plainly not understood a `>` or `<` line, and what to do with a draft once
// the model has sent one back.
//
// The parser stays first, always. `parseTaskInput` is TodoGeek's own, from
// the shared `@geeksuite/task-grammar` package, so the "did that work?"
// reading lives here instead of inside it.

import { parseTaskInput, parseTaskInputDetailed } from '@geeksuite/task-grammar'

/** Below this, a line is too slight to be worth a model call. */
export const MIN_DRAFT_WORDS = 3

// Words that mean "when" to a person and nothing at all to the parser, which
// only reads a `/token`. When one of these survives into the content and no
// due date came out, the parser has quietly dropped the user's intent.
const TEMPORAL =
  /\b(today|tonight|tomorrow|yesterday|weekend|morning|afternoon|evening|noon|midnight|later|tonite|eod|asap|next\s+(?:week|month|year)|this\s+(?:week|month)|in\s+(?:a|an|\d+)\s+(?:hour|hours|day|days|week|weeks|month|months)|mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thu(?:rs|rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?|jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|\d{1,2}\s*[ap]\.?m\.?|\d{1,2}:\d{2})\b/i

// The same, for urgency: the parser only reads `!high` / `!medium` / `!low`.
const URGENCY =
  /\b(urgent|urgently|asap|critical|important|high\s+priority|top\s+priority|low\s+priority|whenever|no\s+rush|someday|sometime)\b/i

// A `/something` the date regex could not read — the clearest failure there is,
// because the user reached for the syntax and missed.
const DATE_TOKEN = /(^|\s)\/\S/

// One flag since 2026-11-29 (TodoGeek): important, or nothing. A draft's 2
// or 3 (the model still knows three levels) is shown and sent as nothing.
const isImportant = (draft) => Number(draft?.priority) === 1 || draft?.signifier === '!'

export const wordCount = (text) =>
  String(text ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length

/**
 * Run the deterministic parser and say how well it did.
 *
 * `ok` is the gate: true means the parser produced an entry worth saving as-is
 * and nothing else should happen. `confidence` is the same judgement as a
 * number — 1 clean, 0.5 parsed but with intent left on the floor, 0 nothing
 * usable — and `reasons` says why, for anyone debugging a surprise draft.
 */
export function readTaskInput(text) {
  const raw = String(text ?? '').trim()
  const parsed = parseTaskInput(raw)
  const rest = parsed.content || raw
  const reasons = []

  if (!parsed.content) reasons.push('no-content')
  if (!parsed.dueDate && DATE_TOKEN.test(raw)) reasons.push('unparsed-date-token')
  if (!parsed.dueDate && TEMPORAL.test(rest)) reasons.push('date-in-words')
  if (!parsed.priority && URGENCY.test(rest)) reasons.push('priority-in-words')

  const confidence = !parsed.content ? 0 : reasons.length ? 0.5 : 1

  return { parsed, ok: reasons.length === 0, confidence, reasons }
}

/**
 * The same reading for `<`, which has no parser to fail — the note path just
 * splits a title off the first line and saves the rest verbatim.
 *
 * From a single-line command box that gives a note no title at all, and buries
 * any `#tag` the user typed in the body as literal text. Those are the two
 * cases worth a draft; a short plain line is saved as typed, as it always was.
 */
export function readNoteInput(text) {
  const raw = String(text ?? '').trim()
  const reasons = []

  if (!raw) reasons.push('no-content')
  if (raw && !raw.includes('\n')) {
    if (/#[a-zA-Z0-9_-]+/.test(raw)) reasons.push('tags-in-body')
    if (wordCount(raw) >= 12) reasons.push('untitled-and-long')
  }

  const confidence = !raw ? 0 : reasons.length ? 0.5 : 1

  return { ok: reasons.length === 0, confidence, reasons }
}

/**
 * Should this line go to the model at all?
 *
 * Three gates, in cost order: the setting is on, the line is long enough to
 * have a shape, and the deterministic path could not read it.
 */
export function shouldDraft({ mode, text, askEnabled }) {
  if (!askEnabled) return false
  if (mode !== 'task' && mode !== 'note') return false
  if (wordCount(text) < MIN_DRAFT_WORDS) return false
  return mode === 'task' ? !readTaskInput(text).ok : !readNoteInput(text).ok
}

/** `Fri 2:00 PM` — the same short form the chip row and TodoGeek both use. */
export function formatDraftDate(value) {
  if (!value) return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return null

  const day = date.toLocaleDateString(undefined, { weekday: 'short' })
  const time = date.toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  })
  return `${day} ${time}`
}

/**
 * The chips above the summary: what will be created, in the fewest words that
 * still say it. `Task · Fri 2:00 PM · important · #flock`.
 */
export function draftChips({ kind, draft }) {
  if (!draft) return []

  const chips = [{ key: 'kind', tone: 'accent', text: kind === 'note' ? 'Note' : 'Task' }]

  if (kind === 'task') {
    if (draft.signifier === '@') chips.push({ key: 'sig', text: 'event' })
    const when = formatDraftDate(draft.dueDate)
    if (when) chips.push({ key: 'due', text: when })
    if (isImportant(draft)) chips.push({ key: 'pri', text: 'important' })
  } else if (draft.title) {
    chips.push({ key: 'title', text: draft.title })
  }

  for (const tag of draft.tags || []) {
    chips.push({ key: `tag-${tag}`, text: `#${tag}` })
  }

  return chips
}

/** `2026-09-11T14:00:00` → `/2026-09-11 2:00pm`, which the parser reads back. */
function dateToSyntax(value) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return null

  const pad = (n) => String(n).padStart(2, '0')
  const ymd = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`

  const hours = date.getHours()
  const meridian = hours < 12 ? 'am' : 'pm'
  const hour12 = hours % 12 === 0 ? 12 : hours % 12

  return `/${ymd} ${hour12}:${pad(date.getMinutes())}${meridian}`
}

/**
 * The tokens of the typed line the model never returns — `(private)`, a
 * repeat, `~blocked` and its reason, `^note` / `$^note` — as the shorthand
 * that reads back to the same fields. The trailing ones go last, `~blocked`
 * before a note, which is the order the parser reads them in.
 *
 * The repeat goes back exactly as it was typed ("every 2 weeks", "every
 * weekday", "(daily)"), from the parser's own span for it. Until 2026-11-29
 * it was rebuilt as `(weekly)` from the rule's bare frequency, which dropped
 * the interval and the weekdays. A time typed after it ("every day 9pm") is
 * the date's, and the draft carries its own.
 */
export function typedTokens(line) {
  if (!line) return ''
  const { spans = [], ...p } = parseTaskInputDetailed(line)
  const parts = []
  if (p.private) parts.push('(private)')
  const repeat = spans.find((s) => s.kind === 'recurrence')
  if (p.recurrenceRule && repeat) parts.push(line.slice(repeat.start, repeat.end).trim())
  if (p.blocked) parts.push(p.blockedReason ? `~blocked ${p.blockedReason}` : '~blocked')
  if (p.noteGeekNote) parts.push(`$^${p.noteGeekNote}`)
  else if (p.note) parts.push(`^${p.note}`)
  return parts.join(' ')
}

/**
 * Put a draft back into the box as the shorthand the parser understands, so
 * "Edit" hands control back to the deterministic path rather than to the model.
 * Round-trips: feeding this to `parseTaskInput` returns the draft's fields,
 * plus the typed line's own tokens (`typedTokens`) when `line` is given.
 */
export function draftToSyntax({ kind, draft }, line = '') {
  if (!draft) return ''

  if (kind === 'note') {
    const tags = (draft.tags || []).map((t) => `#${t}`).join(' ')
    return [draft.content, tags].filter(Boolean).join(' ')
  }

  const parts = []
  // A leading `!` is the flag, written as `!high` below.
  if (draft.signifier && draft.signifier !== '*' && draft.signifier !== '!') parts.push(draft.signifier)
  parts.push(draft.content)
  for (const tag of draft.tags || []) parts.push(`#${tag}`)
  if (isImportant(draft)) parts.push('!high')

  const when = draft.dueDate ? dateToSyntax(draft.dueDate) : null
  if (when) parts.push(when)
  parts.push(typedTokens(line))

  return parts.filter(Boolean).join(' ')
}
