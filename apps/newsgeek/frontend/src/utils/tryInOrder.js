/**
 * "Try in order" (Chef, 2026-12-17): a story from a paywalled publisher doesn't
 * open the publisher directly. It goes through /open, which asks the backend
 * whether the publisher's own page works, and if not tries removepaywall.com,
 * then archivebuttons.com, then says so.
 *
 * Which stories? Those whose own link is on the paywalled-publisher list (the
 * one list, served by GET /api/probe/domains) and that the reader hasn't said
 * they subscribe to, and has no per-publisher opener of their own (an explicit
 * choice always wins — resolveStoryOpen checks that first). Stories that reach
 * us through Google News carry an opaque Google link, so there is nothing real
 * to check or unlock: they open as before.
 *
 * The registry is module state, filled once by <TryInOrderLoader />; until it
 * is, nothing is routed (so every existing screen behaves exactly as before).
 */
import { coveringDomain } from './publishers';

export const REMOVEPAYWALL = 'removepaywall';
export const ARCHIVEBUTTONS = 'archivebuttons';
export const archiveButtonsUrl = 'https://www.archivebuttons.com/';
/** removepaywall.com's search page takes the article address as `url`. */
export const removePaywallUrl = (url) => `https://www.removepaywall.com/search?url=${encodeURIComponent(url)}`;

let registry = { domains: [], subscribedDomains: [], subscribedSourceIds: [] };
let version = 0;
const listeners = new Set();

export function setTryInOrderRegistry(next = {}) {
  registry = {
    domains: next.domains ?? registry.domains,
    subscribedDomains: next.subscribedDomains ?? registry.subscribedDomains,
    subscribedSourceIds: next.subscribedSourceIds ?? registry.subscribedSourceIds,
  };
  version += 1;
  listeners.forEach((l) => l());
}
export const resetTryInOrderRegistry = () => setTryInOrderRegistry({ domains: [], subscribedDomains: [], subscribedSourceIds: [] });
/** For useSyncExternalStore: components re-render when the registry fills. */
export const subscribeTryInOrder = (l) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export const tryInOrderVersion = () => version;

export function hostOf(url) {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}
const isGoogleNews = (host) => host === 'news.google.com' || host.endsWith('.news.google.com');

/** True when this story should go through /open. */
export function needsTryInOrder(article) {
  const host = hostOf(article?.url);
  if (!host || isGoogleNews(host) || !/^https?:/i.test(article.url)) return false;
  if (!coveringDomain(registry.domains, host)) return false;
  if (article.sourceId && registry.subscribedSourceIds.includes(article.sourceId)) return false;
  if (coveringDomain(registry.subscribedDomains, host)) return false;
  if (article.publisherDomain && coveringDomain(registry.subscribedDomains, article.publisherDomain)) return false;
  return true;
}

/** `/open?u=…` (step `s` is the screen after a hop out: 'next' or 'failed'). */
export function tryInOrderPath(url, { title = '', step = '' } = {}) {
  const q = new URLSearchParams({ u: url });
  if (title) q.set('t', title);
  if (step) q.set('s', step);
  return `/open?${q.toString()}`;
}
