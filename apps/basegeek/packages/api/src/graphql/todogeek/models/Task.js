import mongoose from 'mongoose';
import { getAppConnection } from '../../shared/appConnections.js';

const todoConn = getAppConnection('todogeek');

const taskSchema = new mongoose.Schema({
  content: { type: String, required: true, trim: true },
  signifier: {
    type: String,
    enum: ['*', '@', 'x', '<', '>', '-', '!', '?', '#'],
    default: '*',
  },
  status: {
    type: String,
    enum: ['pending', 'completed', 'migrated_back', 'migrated_future', 'cancelled', 'blocked'],
    default: 'pending',
  },
  dueDate: { type: Date, default: null },
  // Does `dueDate` carry a time of day? (2026-11-15, contract C2.)
  //
  // "Date only" used to be encoded as `dueDate` at EXACTLY UTC midnight, and
  // 6 pm US-Central IS UTC midnight (7 pm in summer): "pick up kids today 6pm"
  // was stored as a date-only task for the next day, left Today and never
  // reminded. The flag says it out loud instead. NO default on purpose: a row
  // written before the field (or by a client that never sends it) has no key,
  // and every reader falls back to the legacy midnight rule through
  // `effectiveHasDueTime` (services/reminderService.js).
  hasDueTime: { type: Boolean },
  priority: { type: Number, min: 1, max: 3, default: null },
  note: { type: String, trim: true, default: null },
  tags: [{ type: String, trim: true }],
  originalDate: { type: Date, default: Date.now, required: true },
  originalDueDate: { type: Date, default: null },
  migratedFrom: { type: Date, default: null },
  migratedTo: { type: Date, default: null },
  isBacklog: { type: Boolean, default: false },
  recurrencePattern: {
    type: String,
    enum: ['none', 'daily', 'weekly', 'monthly'],
    default: 'none',
  },
  recurrenceRule: { type: String, default: null },
  exdates: [{ type: Date }],
  seriesId: { type: String, default: null },
  isSeriesMaster: { type: Boolean, default: false },
  // Filed into a collection (a named list outside the daily log). An entry
  // with a collectionId and no dueDate is deliberately kept out of the
  // daily/weekly/monthly log queries — see taskService.getTasksForDateRange.
  collectionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Collection', default: null },
  parentTask: { type: mongoose.Schema.Types.ObjectId, ref: 'Task', default: null },
  subtasks: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Task' }],
  completedAt: { type: Date, default: null },
  cancelledAt: { type: Date, default: null },
  // "Parked": the task is waiting on something outside itself. A blocked task
  // KEEPS its dueDate — it is simply not part of the log while blocked: every
  // dated view (daily/weekly/monthly) filters it out, so it is neither "due
  // today" nor "overdue". blockedAt is the mirror of completedAt/cancelledAt
  // and is cleared the moment the task leaves the blocked state.
  // See taskService.blockTask (reached through updateTaskStatus).
  blockedReason: { type: String, trim: true, maxlength: 280, default: null },
  blockedAt: { type: Date, default: null },
  // "Private": the owner does not want this task's words on a shared screen.
  // The desktop UI hides the text until clicked; the server's part is that a
  // private task's reminder push never carries its text (reminderService
  // .buildPayload). (The AI weekly review that also hid it was removed 2026-11-28.)
  // Rows written before the field existed have no key; `default` covers them
  // on read, and the Task.private resolver coerces anything else to a boolean.
  private: { type: Boolean, default: false },
  // When the web-push reminder for this task's dueDate was delivered. Non-null
  // means "already reminded" and is what keeps the 60s scheduler from firing
  // the same task twice; taskService.updateTask clears it whenever dueDate
  // moves, so a rescheduled task becomes eligible again. See reminderService.
  remindedAt: { type: Date, default: null },
  // On a repeating series MASTER: the occurrence its last reminder was for
  // (2026-11-28). Every occurrence of a timed repeat reminds, and this is
  // how the sweep knows which one it already has (reminderService
  // .dueSeriesOccurrences). NO default: absent on every row it has not been
  // written to, and a master reminded before it existed falls back to
  // `remindedAt`.
  remindedOccurrence: { type: Date },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  // The client's own id for the create that made this task (contract C1). A
  // retried create — a timeout whose request did land, a double Enter, a
  // NoteGeek "Send tasks" re-run — carries the same one, and createTask hands
  // back the task it already made instead of a duplicate. No default: absent
  // on every row that was not created with one.
  clientId: { type: String },
  // The IANA zone a repeating series was written in ("America/Chicago").
  // The RRULE's DTSTART is a UTC instant, so its occurrences repeat at a
  // fixed UTC time and drift an hour at every DST change; with a zone the
  // expansion keeps the wall-clock time instead (taskService.correctForZone).
  // Null on legacy masters, which expand exactly as before.
  timeZone: { type: String, default: null },
  // D3 (2026-11-15): one "late" row per repeating series. Completing (or
  // cancelling) an occurrence moves this floor to that occurrence, and the
  // expansion never produces an un-materialised occurrence before it — so
  // ticking the late row of a daily missed for five days does not reveal
  // the one before it. Real override rows are unaffected.
  skipMissedBefore: { type: Date, default: null },
});

taskSchema.pre('save', function (next) {
  this.updatedAt = new Date();
  next();
});

taskSchema.virtual('taskType').get(function () {
  const signifierMap = {
    '*': 'task', '@': 'event', 'x': 'completed', '<': 'backlog',
    '>': 'future', '-': 'note', '!': 'priority', '?': 'question', '#': 'tagged',
  };
  return signifierMap[this.signifier] || 'task';
});

taskSchema.index({ createdBy: 1, tags: 1 });
// The reminder scheduler's sweep: pending, not-yet-reminded, due in the window.
taskSchema.index({ status: 1, remindedAt: 1, dueDate: 1 });
taskSchema.index({ createdBy: 1, collectionId: 1 });
// The blocked list: owner's parked tasks, newest-blocked first.
taskSchema.index({ createdBy: 1, status: 1, blockedAt: -1 });

// THE LOG QUERY'S OWN INDEX.
//
// `getTasksForDateRange` backs dailyTasks / weeklyTasks / monthlyTasks /
// allTasks — every Today, Plan, Search, Review and Backlog load, and by some
// margin the most-executed query in the app. It filters on `createdBy` plus a
// four-branch `$or` over `dueDate`, and none of the indexes above pairs those
// two: Mongo could use `createdBy` as a prefix (via one of the unrelated
// compound indexes) and then had to filter and sort the rest in memory.
//
// Equality on `createdBy` first, then the field every branch ranges or
// enumerates. The trailing sort (`status, dueDate, priority, createdAt`) is
// not fully served by this and deliberately so — a four-field index to cover
// a sort over a small per-user result set costs more to maintain than it
// saves.
taskSchema.index({ createdBy: 1, dueDate: 1 });

// The series-master lookup, run on every one of those same loads.
taskSchema.index({ createdBy: 1, isSeriesMaster: 1 });

// ONE MATERIALISED OVERRIDE PER OCCURRENCE.
//
// Completing a `virtual_` occurrence writes an override row. The checkbox had
// no busy state and a virtual's id does not change until the first response
// merges, so a double tap sent the same synthetic id twice and
// `updateStatusInternal` did an unconditional `new Task(...).save()` — two
// permanent rows for one occurrence, with nothing to stop it. `HabitLog`
// already guards its equivalent this way.
//
// PARTIAL, AND THE FILTER IS `$type`, NOT `$exists`. Both fields declare
// `default: null`, so every ordinary task carries an explicit
// `seriesId: null` — `$exists: true` matches all of them, and a plain unique
// index would see one `(null, null)` pair per non-recurring task and refuse
// to build. Checked against the live collection: 363 tasks, 363 of them with
// a null seriesId. `$type` is what excludes those.
taskSchema.index(
  { seriesId: 1, originalDueDate: 1 },
  {
    unique: true,
    partialFilterExpression: {
      seriesId: { $type: 'string' },
      originalDueDate: { $type: 'date' },
    },
  }
);

// ONE TASK PER CLIENT CREATE (contract C1). Partial on `$type: 'string'`
// for the same reason as the override index above: rows without a clientId
// must not collide on a missing value.
taskSchema.index(
  { createdBy: 1, clientId: 1 },
  { unique: true, partialFilterExpression: { clientId: { $type: 'string' } } }
);

const Task = todoConn.models.Task || todoConn.model('Task', taskSchema);
export default Task;
