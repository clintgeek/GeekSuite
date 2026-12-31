/**
 * "Did that reach FitnessGeek?", in one place.
 *
 * The shared `isUnreachable` (packages/offline) judges by HTTP status, so a
 * shop's Wi-Fi sign-in page (200, HTML) counts as an answer, and so does a
 * plain programming error count as no answer. Food waiting to be sent must
 * get both right: a sign-in page is "no signal", a refusal is not.
 *
 * `reach` is this app's own signal, not the shared one, because the shared
 * one is told "reachable" by the client link for that same 200.
 */
import { createReachability } from '@geeksuite/offline';

export const reach = createReachability();

/** Every status a proxy gives for a server that is not there; 511 is a network asking for a sign-in. */
const NOT_THERE = new Set([502, 503, 504, 511]);

const looksLikeAPage = (data) => typeof data === 'string' && /^\s*<(!doctype|html|\?xml|head|body)/i.test(data);

/** The answer that came back was not FitnessGeek's. */
export function notOurAnswer(message = 'Something other than FitnessGeek answered') {
  const err = new Error(message);
  err.notGeekSuite = true;
  return err;
}

/** The caller stopped it (Cancel, leaving the page). Says nothing about the network. */
export function wasCancelled(err) {
  const inner = err?.networkError || err;
  return inner?.name === 'CanceledError' || inner?.name === 'AbortError' || inner?.code === 'ERR_CANCELED';
}

/** A web page answered where FitnessGeek answers with data. */
export function answeredByAPage(err) {
  const inner = err?.networkError || err;
  return Boolean(inner && (inner.notGeekSuite || inner.name === 'ServerParseError' || looksLikeAPage(inner.response?.data)));
}

/** true: no working server got the request. false: it was answered, or the fault is ours. */
export function isUnreachable(err) {
  if (!err || wasCancelled(err)) return false;
  if (Array.isArray(err.graphQLErrors) && err.graphQLErrors.length) return false;
  const inner = err.networkError || err;
  if (inner.timeout === true || inner.name === 'TimeoutError') return true;
  // The gateway answers JSON, whatever it has to say.
  if (answeredByAPage(err)) return true;
  const status = inner.statusCode ?? inner.status ?? inner.response?.status;
  // A 2xx that failed to parse as an answer is somebody else's.
  if (typeof status === 'number' && status > 0) return NOT_THERE.has(status) || status < 400;
  if (err.networkError) return true;
  if (['ERR_NETWORK', 'ECONNABORTED', 'ETIMEDOUT'].includes(inner.code)) return true;
  return /failed to fetch|load failed|networkerror|network error|network request failed|timed out/i.test(String(inner.message || ''));
}

/** Tell the app what a request that just ended says about the network. */
export function reportOutcome(err = null) {
  if (err && wasCancelled(err)) return;
  reach.report(!isUnreachable(err));
}

/** Hear when FitnessGeek can be reached again. */
export function onReach(listener) {
  let was = reach.get();
  return reach.subscribe(() => {
    const now = reach.get();
    if (now === true && was === false) listener();
    was = now;
  });
}

/** Is there no point asking the server right now? */
export const knownOffline = () => reach.get() === false || (typeof navigator !== 'undefined' && navigator.onLine === false);

/** A 2xx whose body is a web page where JSON was asked for. */
export const isPageInsteadOfData = (response) => looksLikeAPage(response?.data);
