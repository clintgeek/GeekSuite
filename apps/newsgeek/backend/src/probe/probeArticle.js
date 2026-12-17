/**
 * "Try in order", step 1: does the publisher's own page give a reader the
 * article? The browser can't tell (a paywalled page answers 200 and draws a
 * subscribe wall, and a cross-origin page can't be read), so the backend
 * fetches the page through the SSRF guard and judges it.
 *
 *   open      the page loaded and shows no paywall marker  → send the reader there
 *   blocked   the publisher refused us (401/402/403/429/451), the page carries a
 *             paywall marker (hard OR metered: our request has no cookies, so a
 *             meter always looks fresh here), or we couldn't reach it
 *
 * Never throws for a network or HTTP problem — those are verdicts. A refused
 * URL (UnsafeUrlError) and a bad URL (ProbeInputError) DO throw; the route
 * answers those as 400.
 *
 * The verdict is a best guess from markup (same limits as ingest/paywallMarkers):
 * the UI always keeps "Open the original anyway" next to it.
 */
import { detectPaywall } from '../ingest/paywallMarkers.js';
import { UnsafeUrlError } from '../lib/safeFetch.js';

export const PROBE_TIMEOUT_MS = 8000;
export const MAX_BODY_CHARS = 400_000;
const REFUSED = new Set([401, 402, 403, 429, 451]);
const BROWSER_UA = 'Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0';

export class ProbeInputError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ProbeInputError';
  }
}

export function parseProbeUrl(input) {
  let u;
  try {
    u = new URL(String(input ?? '').trim());
  } catch {
    throw new ProbeInputError('That doesn’t look like a web address.');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new ProbeInputError('Only http and https links can be checked.');
  return u.toString();
}

async function readCapped(res) {
  try {
    const text = await res.text();
    return text.length > MAX_BODY_CHARS ? text.slice(0, MAX_BODY_CHARS) : text;
  } catch {
    return '';
  }
}

/**
 * @param {{ url: string, fetchImpl: Function, timeoutMs?: number }} args
 * @returns {Promise<{ verdict: 'open'|'blocked', reason: string, status: number|null, level?: string }>}
 */
export async function probeArticle({ url, fetchImpl, timeoutMs = PROBE_TIMEOUT_MS }) {
  const target = parseProbeUrl(url);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(target, {
      method: 'GET',
      headers: { 'user-agent': BROWSER_UA, accept: 'text/html,application/xhtml+xml', 'accept-language': 'en-US,en;q=0.8' },
      signal: controller.signal,
    });
    if (REFUSED.has(res.status)) return { verdict: 'blocked', reason: 'refused', status: res.status };
    if (res.status >= 500) return { verdict: 'blocked', reason: 'unreachable', status: res.status };
    if (res.status >= 400) return { verdict: 'open', reason: 'missing', status: res.status }; // their 404 page is theirs to show
    const type = String(res.headers?.get?.('content-type') ?? '');
    if (type && !/html|xml/i.test(type)) return { verdict: 'open', reason: 'not-a-page', status: res.status };
    const { level, markers } = detectPaywall(await readCapped(res));
    if (level !== 'none') return { verdict: 'blocked', reason: 'paywall', status: res.status, level, markers };
    return { verdict: 'open', reason: 'clean', status: res.status };
  } catch (err) {
    if (err instanceof UnsafeUrlError) throw err;
    return { verdict: 'blocked', reason: 'unreachable', status: null };
  } finally {
    clearTimeout(timer);
  }
}

export default probeArticle;
