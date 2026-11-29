import { useEffect, useRef } from 'react'
import { motion } from 'framer-motion'
import { ANIMATION } from '../constants'

const FOCUSABLE =
  'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'

const HelpModal = ({ open, onClose }) => {
  const panelRef = useRef(null)

  useEffect(() => {
    if (!open) return

    const panel = panelRef.current
    if (!panel) return

    const focusable = Array.from(panel.querySelectorAll(FOCUSABLE))
    const first = focusable[0]
    if (first) {
      first.focus()
    }

    const handleKey = (e) => {
      if (e.key !== 'Tab' && e.key !== 'Escape') return

      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
        return
      }

      if (focusable.length === 0) return

      const current = document.activeElement
      const index = focusable.indexOf(current)
      if (e.shiftKey) {
        const prev = index <= 0 ? focusable[focusable.length - 1] : focusable[index - 1]
        e.preventDefault()
        prev.focus()
      } else {
        const next = index === focusable.length - 1 ? focusable[0] : focusable[index + 1]
        e.preventDefault()
        next.focus()
      }
    }

    const handleClick = (e) => {
      if (panel && !panel.contains(e.target)) {
        onClose()
      }
    }

    document.addEventListener('keydown', handleKey)
    document.addEventListener('mousedown', handleClick)

    return () => {
      document.removeEventListener('keydown', handleKey)
      document.removeEventListener('mousedown', handleClick)
    }
  }, [open, onClose])

  if (!open) return null

  return (
    // The overlay scrolls, so the whole card is reachable on a short phone
    // screen (until 2026-11-29 it started 22vh down with no scroll, and the
    // bottom of the old two-column card was cut off at 390x660).
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: ANIMATION.FAST }}
      className="fixed inset-0 z-50 overflow-y-auto"
      style={{ background: 'rgba(0, 0, 0, 0.55)' }}
    >
      <div className="min-h-full flex items-start justify-center px-4 py-6 sm:pt-[12vh]">
        <motion.div
          ref={panelRef}
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -10 }}
          transition={{ duration: ANIMATION.FAST, ease: ANIMATION.EASE }}
          className="w-full max-w-xl rounded-2xl border border-hair-strong px-5 py-4 sm:px-7 sm:py-6 text-ink"
          style={{
            background: 'rgba(12, 15, 21, 0.94)',
            backdropFilter: 'blur(24px)',
            WebkitBackdropFilter: 'blur(24px)',
          }}
          role="dialog"
          aria-modal="true"
          aria-label="Command box help"
        >
          <div className="flex items-center justify-between mb-3">
            <h2 className="label">Command box</h2>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] -mr-2 px-3 rounded-lg font-mono text-[12px] tracking-wide text-ink-2 hover:text-ink transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white/30"
            >
              Close
            </button>
          </div>

          <p className="text-[15px] leading-relaxed text-ink-2">
            Type to search the web. Start the line with a mark to do something else.
          </p>

          <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2.5 text-[15px] leading-snug">
            {PREFIX_ROWS.map(([mark, what]) => (
              <Row key={mark} mark={mark} what={what} />
            ))}
          </dl>

          <h3 className="label !text-[12px] !text-ink-3 mt-5 mb-2 font-normal">In a task</h3>
          <p className="text-[15px] leading-relaxed text-ink-2">
            <code className="font-mono text-ink">&gt; call Dana tomorrow 2pm #work</code>
          </p>
          <dl className="mt-2.5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-[14px] leading-snug">
            {TASK_ROWS.map(([mark, what]) => (
              <Row key={mark} mark={mark} what={what} />
            ))}
          </dl>

          <p className="mt-5 text-[13px] leading-relaxed text-ink-3">
            With Ask on, a line the shorthand can’t read is drafted first: Enter creates
            it, Esc puts it back in the box to edit.
          </p>
          <p className="mt-2 hidden sm:block font-mono text-[12px] tracking-wide text-ink-3">
            /  focus · Tab  engine · ↑ ↓ Enter  results · Esc  close · ,  settings
          </p>
        </motion.div>
      </div>
    </motion.div>
  )
}

// The four marks the box reads, and what each does.
const PREFIX_ROWS = [
  ['> task', 'a task in TodoGeek'],
  ['< note', 'a note in NoteGeek'],
  ['? milk', 'search your notes, tasks, books and birds'],
  ['?? question', 'ask the suite with AI (switch it on in Settings)'],
]

// TodoGeek's grammar, as its own help card says it (2026-11-29): one flag,
// plain-word repeats, a task with no date stays on Today.
const TASK_ROWS = [
  ['buy stamps', 'no date: it stays on Today until done'],
  ['tomorrow 2pm', 'a date and time; also friday, next week, /mar 15'],
  ['#work', 'a tag'],
  ['!high', 'important (or start the task with !)'],
  ['every monday', 'repeats; also every day, every weekday, every 2 weeks'],
  ['(private)', 'hidden until tapped in TodoGeek; reads “Private task” here'],
  ['^bring the form', 'a note on the task (last)'],
  ['@ standup', 'an event'],
]

const Row = ({ mark, what }) => (
  <>
    <dt className="font-mono text-ink whitespace-nowrap">{mark}</dt>
    <dd className="text-ink-2 min-w-0">{what}</dd>
  </>
)

export default HelpModal
