/**
 * NoteGeek's saved copy: the device store behind the library kept for when
 * the server can't be reached (DOCS/OFFLINE_PLAN.md A5, 2026-11-30).
 *
 * One store per signed-in user. authStore calls `savedCopyFor` when it knows
 * who that is; everything else reads `currentSavedCopy`, which is null until
 * then (and in tests). What is kept in it is described in noteLibrary.js.
 */
import { createSavedCopy, forgetSavedCopy } from '@geeksuite/offline';

export const APP = 'notegeek';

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
export function forgetNoteSavedCopy() {
  const copy = current.copy;
  current = { userId: null, copy: null };
  return Promise.resolve(copy?.close()).then(() => forgetSavedCopy({ app: APP }));
}
