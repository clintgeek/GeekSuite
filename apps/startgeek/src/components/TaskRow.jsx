import { useEffect, useState } from 'react'
import { useGlance } from '../hooks/useGlance'
import { useSession } from '../hooks/useSession'
import { useToast } from '../hooks/useToast'
import { useLinkTarget } from '../hooks/useLinkTarget'
import { gql } from '../lib/graphql'
import { isAuthFailure } from '../lib/commandFailure'
import { toggleTaskWithUndo } from '../lib/feedback'
import { UPDATE_TASK_STATUS } from '../lib/queries'
import { isImportant } from '../lib/taskGroups'

// How long a ticked row stays struck through before the list refetches and
// it leaves: long enough to see which task it was.
const LEAVE_MS = 700

// One flag since 2026-11-29 (TodoGeek): the dot is red when late, the
// accent when important, sky for an event, and plain otherwise. Until then
// every ordinary task (signifier `*`, the grammar's default) had the same
// red dot as a late one, and `?` / `#` / priority 2 had colours of their own.
const dotColor = (task, late) => {
  if (late) return 'text-critical'
  if (isImportant(task)) return 'text-accent'
  if (task.signifier === '@') return 'text-sky'
  return 'text-ink-2'
}

// Clock time for an event when its due date carries one. Midnight means
// "no time was set" and shows nothing.
const eventTime = (task) => {
  if (task.signifier !== '@' || !task.dueDate) return null
  const d = new Date(task.dueDate)
  if (Number.isNaN(d.getTime())) return null
  if (d.getHours() === 0 && d.getMinutes() === 0) return null
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

const daysLate = (task, today) => {
  if (!task.dueDate || !today) return null
  const due = new Date(task.dueDate)
  const day = new Date(`${today}T00:00:00`)
  if (Number.isNaN(due.getTime()) || Number.isNaN(day.getTime())) return null
  const n = Math.max(1, Math.round((day - due) / 86400000))
  return `${n}d late`
}

const TaskRow = ({ task, late = false, today, aside = null }) => {
  const { refetch } = useGlance()
  const { markOut } = useSession()
  const { notify } = useToast()
  const targetProps = useLinkTarget()
  // Shown at once on tap (dot filled, words struck); undone if the save fails.
  const [ticked, setTicked] = useState(null)

  // The server's word replaces the optimistic one whenever it changes. Undo
  // (below) covers the case where it does not: Undo inside the leave delay
  // brings the same status back, and the row would stay struck with a dead dot.
  useEffect(() => {
    setTicked(null)
  }, [task.status])

  const handleToggle = async () => {
    if (ticked !== null) return
    setTicked(task.status !== 'completed')
    const saved = await toggleTaskWithUndo(task, {
      setStatus: (id, status) => gql(UPDATE_TASK_STATUS, { id, status }),
      notify,
      refresh: () => setTimeout(refetch, LEAVE_MS),
      onAuthFailure: markOut,
      isAuthFailure,
      onUndone: () => setTicked(null),
    })
    if (!saved) setTicked(null)
  }

  const done = ticked ?? task.status === 'completed'

  const color = dotColor(task, late)
  const isEvent = task.signifier === '@'
  const time = eventTime(task)
  const lateTag = late ? daysLate(task, today) : null
  const important = isImportant(task)

  return (
    <div className="flex items-start gap-2.5 min-w-0">
      <button
        type="button"
        onClick={handleToggle}
        className={`dot ${color} ${isEvent ? 'event' : ''} ${done ? 'on' : ''}`}
        aria-label={`${done ? 'Mark pending' : 'Mark done'}: ${task.content}`}
      />
      <a
        href="https://todogeek.clintgeek.com/"
        {...targetProps}
        className={`task-link flex-1 min-w-0 text-sm leading-snug transition-colors no-underline ${
          late ? 'text-ink-2 hover:text-ink' : 'text-ink hover:text-white'
        }`}
      >
        <span className={`break-words ${ticked ? 'line-through text-ink-2' : ''}`}>{task.content}</span>
        {important && (
          <>
            <span className="ml-1.5 font-mono text-[13px] font-medium text-accent" aria-hidden="true">!</span>
            <span className="sr-only">, important</span>
          </>
        )}
        {task.tags?.length > 0 &&
          task.tags.map((tag) => (
            <span key={tag} className="ml-1.5 font-mono text-[12px] text-ink-3">
              #{tag}
            </span>
          ))}
        {lateTag && (
          <span className="ml-1.5 align-[1px] inline-block whitespace-nowrap font-mono text-[12px] tracking-[0.06em] uppercase px-1.5 py-px rounded border border-[rgba(240,113,120,0.4)] text-critical">
            {lateTag}
          </span>
        )}
      </a>
      {(time || aside) && (
        <span className="font-mono text-[12px] text-ink-3 tnum pt-0.5 shrink-0">{time || aside}</span>
      )}
    </div>
  )
}

export default TaskRow
