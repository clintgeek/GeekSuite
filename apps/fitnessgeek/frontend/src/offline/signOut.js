import { forgetDevice } from './device.js';
import { waitingCount } from './foodQueue.js';

/** What signing out would lose, or '' for nothing. */
export const signOutQuestion = (waiting) => (waiting > 0
  ? `${waiting === 1 ? '1 food entry hasn’t' : `${waiting} food entries haven’t`} been sent yet. Signing out now loses ${waiting === 1 ? 'it' : 'them'}. Sign out anyway?`
  : '');

/**
 * Before a sign-out somebody chose: asks when food is still waiting, then
 * takes this person's things off the phone. A session that merely ended never
 * comes through here, so its food waits for the next sign-in.
 * @returns {Promise<boolean>} go ahead
 */
export async function maySignOut() {
  const question = signOutQuestion(waitingCount());
  if (question && !window.confirm(question)) return false;
  await forgetDevice();
  return true;
}
