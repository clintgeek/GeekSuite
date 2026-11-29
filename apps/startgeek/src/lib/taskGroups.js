// taskGroups.js — the Tasks panel's three groups from glanceToday's lists.
//
// - Overdue: had a date, and it has passed. A task with no date is never
//   overdue (2026-11-29: TodoGeek no longer stamps "today" on a task typed
//   without a date; it sits on Today until it is done).
// - Today: today's events, then what is due today, then the tasks with no
//   date (the gateway sends those last in `due`).
// - Upcoming: dated after today.
//
// Each task shows once. The gateway's `events` are also in `due` (an event
// dated today is pending and due today), and the panel used to draw both,
// so an event appeared twice and was counted twice.

/** A task is important when it carries TodoGeek's one flag (priority 1), or the old leading `!`. */
export const isImportant = (task) => Number(task?.priority) === 1 || task?.signifier === '!'

export function taskGroups(tasks) {
  const seen = new Set()
  const once = (list) =>
    list.filter((t) => {
      if (!t || seen.has(t.id)) return false
      seen.add(t.id)
      return true
    })
  const overdueIn = tasks?.overdue || []
  const overdue = once(overdueIn.filter((t) => t?.dueDate))
  const today = once([
    ...(tasks?.events || []),
    ...(tasks?.due || []),
    ...overdueIn.filter((t) => t && !t.dueDate),
  ])
  const upcoming = once(tasks?.upcoming || [])
  return { overdue, today, upcoming, total: overdue.length + today.length + upcoming.length }
}
