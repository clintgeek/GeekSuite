/**
 * GeekDay's saved copy: each day's tasks, each week's tasks and each day's ink
 * page as the server last gave them, kept on this device so the planner opens
 * when the server can't be reached (DOCS/OFFLINE_PLAN.md A4, 2026-11-30).
 *
 * One store per signed-in user. App.jsx calls `savedCopyFor` when it knows who
 * that is; the hooks and the day-note store read `currentSavedCopy`, which is
 * null until then (and in tests that mount them alone).
 *
 * Every value carries `readAt`: when it was read from the server (ms).
 */
import { createSavedCopy, forgetSavedCopy } from '@geeksuite/offline';

export const APP = 'geekday';
/** `{ tasks, readAt }` — the `dailyTasks` answer for that day. */
export const dayTasksKey = (dayKey) => `tasks:day:${dayKey}`;
/** `{ tasks, readAt }` — the merged week list, as the week page holds it. */
export const weekTasksKey = (monday) => `tasks:week:${monday}`;
/** `{ noteId, content, updatedAt, readAt }` — the day's ink page; `noteId` null when the day has none. */
export const dayNoteKey = (dayKey) => `note:day:${dayKey}`;
/** Ink the server has not accepted yet, so it survives a reload (OFFLINE_PLAN B4). */
export const INK_WAITING_PREFIX = 'ink:waiting:';
export const dayInkWaitingKey = (dayKey) => `${INK_WAITING_PREFIX}${dayKey}`;

let current = { userId: null, copy: null };

export function savedCopyFor(userId) {
  const id = userId ? String(userId) : null;
  if (current.userId !== id || !current.copy) {
    current = { userId: id, copy: id ? createSavedCopy({ app: APP, userId: id }) : null };
  }
  return current.copy;
}

export const currentSavedCopy = () => current.copy;

/** A deliberate sign-out: nothing of this person's stays on the device. */
export function forgetDaySavedCopy() {
  const copy = current.copy;
  current = { userId: null, copy: null };
  return Promise.resolve(copy?.close()).then(() => forgetSavedCopy({ app: APP }));
}
