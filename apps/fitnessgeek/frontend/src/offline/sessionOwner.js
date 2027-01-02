/**
 * Whose session is this, really?
 *
 * The suite's sign-in cookies are shared by every Geek app in the browser,
 * and each app also keeps a token of its own. FitnessGeek's backend reads the
 * token first, the gateway the cookie first. So when somebody else signs in
 * from another Geek app, `/api/me` still names the first person while every
 * GraphQL read and write is already the second one's. Only the gateway can
 * say who a write would belong to.
 */
import { useEffect } from 'react';
import { clearCachedUser, csrfHeaders, refreshSession } from '@geeksuite/auth';
import logger from '../utils/logger.js';
import { openDevice } from './device.js';

const ASK_MS = 8000;
/** `visibilitychange` and `focus` arrive together: one question for both. */
const ONCE_MS = 5000;
/** Starting over again this soon means it didn't help. */
const AGAIN_MS = 60 * 1000;
const STARTED_OVER_KEY = 'fitnessgeek:started-over-at';
// Where the shared auth keeps this app's own copy; it exports no way to clear it.
const TOKEN_KEYS = ['geek_token', 'geek_refresh_token'];

// The address the shared Apollo client writes to.
const GATEWAY = import.meta.env?.VITE_GRAPHQL_API_URL || '/graphql';
const QUERY = 'query GetFitnessSessionOwner { fitnessUserSettings { user_id } }';

const storedToken = () => {
  try { return localStorage.getItem(TOKEN_KEYS[0]); } catch { return null; }
};

/**
 * Not through the Apollo client: its error handling signs the person out and
 * leaves the page, and this is only a question.
 */
async function ask() {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), ASK_MS);
  try {
    const token = storedToken();
    const response = await fetch(GATEWAY, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', ...csrfHeaders(), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ operationName: 'GetFitnessSessionOwner', query: QUERY }),
      signal: stop.signal,
    });
    if (response.status === 401) return { nobody: true };
    const answer = await response.json();
    const id = answer?.data?.fitnessUserSettings?.user_id;
    if (id) return { id: String(id) };
    if ((answer?.errors || []).some((e) => e?.extensions?.code === 'UNAUTHENTICATED' || /^Unauthorized/.test(e?.message || ''))) return { nobody: true };
    throw new Error('The gateway did not say whose session this is');
  } finally {
    clearTimeout(timer);
  }
}

/** The id of whoever a write would belong to now, or null for nobody. Rejects when that couldn't be asked. */
export async function gatewayUser() {
  let answer = await ask();
  if (answer.nobody) {
    // Perhaps only the hour-long token has run out.
    try {
      await refreshSession();
    } catch (err) {
      if ([400, 401, 403].includes(err?.status)) return null;
      throw err;
    }
    answer = await ask();
  }
  return answer.id ?? null;
}

/**
 * Somebody else is signed in: put away the person on screen (what is kept for
 * them on this phone stays, for when they are back) and load everything again
 * as the one who is. Resolves false when that was just done, so a page that
 * can't settle it doesn't reload for ever.
 */
export function startOver({ reload = () => window.location.reload(), now = Date.now() } = {}) {
  try {
    const last = Number(sessionStorage.getItem(STARTED_OVER_KEY) || 0);
    if (last && now - last < AGAIN_MS) return false;
    sessionStorage.setItem(STARTED_OVER_KEY, String(now));
    TOKEN_KEYS.forEach((key) => localStorage.removeItem(key));
  } catch {
    return false; // No storage: nothing would stop a loop.
  }
  clearCachedUser();
  openDevice(null);
  reload();
  return true;
}

/** Asked when the app opens and each time it comes back to the front; never a prompt. */
export function useSessionOwnerCheck(userKey, { reload } = {}) {
  useEffect(() => {
    if (!userKey) return undefined;
    let gone = false;
    let askedAt = 0;
    const check = async () => {
      if (document.visibilityState === 'hidden' || Date.now() - askedAt < ONCE_MS) return;
      askedAt = Date.now();
      try {
        const owner = await gatewayUser();
        if (gone || !owner || owner === userKey) return;
        logger.warn('Somebody else is signed in now; starting over');
        startOver({ reload });
      } catch { /* couldn't ask: the next return to the app will */ }
    };
    check();
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    return () => {
      gone = true;
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
    };
  }, [userKey, reload]);
}
