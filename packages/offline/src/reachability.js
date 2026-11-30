/**
 * reachability — is the server answering? (DOCS/OFFLINE_PLAN.md §3.1)
 *
 * `navigator.onLine` cannot say: it stays true when the home server is off,
 * the fleet is restarting after a push, or the phone is on a network that
 * goes nowhere. The only honest signal is whether requests come back, so
 * whoever makes requests reports the outcome here (the shared Apollo client
 * does it for every GraphQL call) and whoever draws reads it.
 *
 *   reachability.report(true)            // a request was answered
 *   reachability.report(false)           // one could not be delivered
 *   reachability.get()                   // true, false, or null (not known yet)
 *   reachability.subscribe(listener)     // returns unsubscribe
 *
 * "Answered" includes a refusal: a 400 or a 401 proves the server is there.
 */

export function createReachability({ now = () => Date.now() } = {}) {
  let reachable = null;
  let changedAt = null;
  const listeners = new Set();

  return {
    /** true, false, or null when no request has finished yet. */
    get: () => reachable,
    /** When the state last changed (ms), or null. */
    changedAt: () => changedAt,
    report(ok) {
      const next = Boolean(ok);
      if (next === reachable) return;
      reachable = next;
      changedAt = now();
      for (const listener of [...listeners]) {
        try { listener(reachable); } catch { /* a listener must not break the reporter */ }
      }
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** The page's one shared signal. */
export const reachability = createReachability();

/**
 * Does this failure mean the request never reached a working server?
 *
 * true  – no response at all (fetch threw, DNS, refused, aborted by a
 *         timeout), or a proxy answering for a server that is not there
 *         (502, 503, 504: nginx while the container restarts, and the suite's
 *         AUTH_UNAVAILABLE contract).
 * false – the server answered, whatever it said.
 *
 * Accepts an Apollo `networkError` (`statusCode`), a fetch `Response`-like
 * (`status`), or an axios error (`response.status`).
 */
export function isUnreachable(error) {
  if (!error) return false;
  if (error.timeout === true || error.name === 'TimeoutError') return true;
  const status = error.statusCode ?? error.status ?? error.response?.status;
  if (typeof status === 'number' && status > 0) return status === 502 || status === 503 || status === 504;
  return true;
}
