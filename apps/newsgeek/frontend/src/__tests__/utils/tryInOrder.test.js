/**
 * "Try in order" routing: which stories go through /open, and what never does.
 */
import { resolveStoryOpen } from '../../utils/openUrl';
import { needsTryInOrder, removePaywallUrl, resetTryInOrderRegistry, setTryInOrderRegistry, tryInOrderPath } from '../../utils/tryInOrder';
import { article, opener, readerLink } from '../fixtures';

const WALLED = article('w1', { title: 'Budget & more', url: 'https://www.nytimes.com/2026/a?x=1', sourceId: 's1' });
const FREE = article('f1', { title: 'Council', url: 'https://arkadelphian.com/f1/', sourceId: 's2' });
const GN = article('g1', { title: 'Via Google', url: 'https://news.google.com/rss/articles/CBMi', sourceId: 'gnews', viaAggregator: true, publisherDomain: 'nytimes.com' });
const LINK = readerLink('aaa111', 'Reader', 'https://example.com/read?u={url}');

beforeEach(() => resetTryInOrderRegistry());

describe('needsTryInOrder', () => {
  test('nothing is routed until the list has loaded', () => {
    expect(needsTryInOrder(WALLED)).toBe(false);
  });
  test('a story on a listed domain (or a subdomain) is; an unlisted one is not', () => {
    setTryInOrderRegistry({ domains: ['nytimes.com'] });
    expect(needsTryInOrder(WALLED)).toBe(true);
    expect(needsTryInOrder({ ...WALLED, url: 'https://cooking.nytimes.com/r' })).toBe(true);
    expect(needsTryInOrder({ ...WALLED, url: 'https://notnytimes.com/r' })).toBe(false);
    expect(needsTryInOrder(FREE)).toBe(false);
  });
  test('a publisher the reader subscribes to is not (by domain or by source)', () => {
    setTryInOrderRegistry({ domains: ['nytimes.com'], subscribedDomains: ['nytimes.com'] });
    expect(needsTryInOrder(WALLED)).toBe(false);
    setTryInOrderRegistry({ subscribedDomains: [], subscribedSourceIds: ['s1'] });
    expect(needsTryInOrder(WALLED)).toBe(false);
  });
  test('a Google News link is never routed: the real address is unknown', () => {
    setTryInOrderRegistry({ domains: ['nytimes.com', 'google.com'] });
    expect(needsTryInOrder(GN)).toBe(false);
  });
  test('non-web links are never routed', () => {
    setTryInOrderRegistry({ domains: ['nytimes.com'] });
    expect(needsTryInOrder({ ...WALLED, url: 'javascript://www.nytimes.com/%0Aalert(1)' })).toBe(false);
  });
});

describe('resolveStoryOpen with try-in-order', () => {
  beforeEach(() => setTryInOrderRegistry({ domains: ['nytimes.com'] }));
  test('a walled story opens /open with its address and headline, flagged', () => {
    const r = resolveStoryOpen(WALLED, { openers: [], readerLinks: [LINK] });
    expect(r.tryInOrder).toBe(true);
    expect(r.link).toBeNull();
    const q = new URL(r.url, 'https://x.test').searchParams;
    expect(q.get('u')).toBe(WALLED.url);
    expect(q.get('t')).toBe('Budget & more');
  });
  test('an explicit per-publisher opener beats it', () => {
    const r = resolveStoryOpen(WALLED, { openers: [opener({ sourceId: 's1', linkId: 'aaa111' })], readerLinks: [LINK] });
    expect(r.tryInOrder).toBeUndefined();
    expect(r.url).toBe('https://example.com/read?u=' + encodeURIComponent(WALLED.url));
  });
  test('a free story is untouched', () => {
    expect(resolveStoryOpen(FREE, {})).toEqual({ url: FREE.url, link: null });
  });
});

test('the removepaywall address is the story, encoded, under /search?url=', () => {
  expect(removePaywallUrl('https://a.test/x?y=1&z=2')).toBe('https://www.removepaywall.com/search?url=https%3A%2F%2Fa.test%2Fx%3Fy%3D1%26z%3D2');
  expect(tryInOrderPath('https://a.test/x', { step: 'next' })).toBe('/open?u=https%3A%2F%2Fa.test%2Fx&s=next');
});
