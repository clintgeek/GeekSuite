import { csrfHeaders } from '@geeksuite/auth';
import { forgetDevice } from './device.js';
import { waitingCount } from './foodQueue.js';

/** How long the server may take to sign somebody out. */
const SIGN_OUT_MS = 8000;

/** What signing out would lose, or '' for nothing. */
export const signOutQuestion = (waiting) => (waiting > 0
  ? `${waiting === 1 ? '1 food entry hasn’t' : `${waiting} food entries haven’t`} been sent yet. Signing out now loses ${waiting === 1 ? 'it' : 'them'}. Sign out anyway?`
  : '');

/** Did FitnessGeek itself say this browser is signed out? */
async function serverSignedOut() {
  const stop = new AbortController();
  let timer;
  const tooLong = new Promise((_, reject) => {
    timer = setTimeout(() => { stop.abort(); reject(new Error('No answer')); }, SIGN_OUT_MS);
  });
  const ask = async () => {
    const response = await fetch('/api/auth/logout', {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', ...csrfHeaders() }, signal: stop.signal,
    });
    // A shop's Wi-Fi answers 200 too, with a page: that is not JSON.
    await response.json();
    return response.ok;
  };
  try {
    return await Promise.race([ask(), tooLong]);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function signOutHere() {
  const question = signOutQuestion(waitingCount());
  if (question && !window.confirm(question)) return false;
  if (!(await serverSignedOut())) {
    window.alert('Couldn’t sign out: no connection. You’re still signed in.');
    return false;
  }
  await forgetDevice();
  return true;
}

let underway = null;

/**
 * Before a sign-out somebody chose: asks when food is still waiting, has the
 * server end the session, then takes this person's things off the phone. A
 * session that merely ended never comes through here, so its food waits for
 * the next sign-in.
 *
 * The server comes first because only it can take the sign-in cookies away.
 * The shared `logout()` that follows says "signed out" whether or not it was
 * reached, and then the next person online is in this person's account. (It
 * asks again; a second sign-out changes nothing.)
 * @returns {Promise<boolean>} go ahead
 */
export function maySignOut() {
  if (!underway) underway = signOutHere().finally(() => { underway = null; });
  return underway;
}
