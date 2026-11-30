/**
 * TodoGeek's saved copy: the list as the server last gave it, kept on this
 * device so the app opens to it when the server can't be reached
 * (DOCS/OFFLINE_PLAN.md A3, 2026-11-30).
 *
 * One store per signed-in user. `savedCopyFor` is called by TaskProvider,
 * which knows who is signed in; everything else reads `currentSavedCopy`,
 * which is null until then (and in tests that mount a hook by itself).
 */
import { createSavedCopy, forgetSavedCopy } from '@geeksuite/offline';

export const APP = 'todogeek';
/** `{ tasks, readAt }`: the raw `allTasks` answer and when it was read (ms). */
export const SAVED_LIST_KEY = 'allTasks';
/** `ids` for one local day; the key ends with the day (`dailyOrder:2026-11-30`). */
export const savedOrderKey = (dateKey) => `dailyOrder:${dateKey}`;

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
export function forgetTodoSavedCopy() {
  const copy = current.copy;
  current = { userId: null, copy: null };
  return Promise.resolve(copy?.close()).then(() => forgetSavedCopy({ app: APP }));
}
