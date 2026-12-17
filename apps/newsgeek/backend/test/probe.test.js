/**
 * "Try in order" step 1: probeArticle's verdicts and POST /api/probe.
 * No network, no Mongo: a fake fetch stands in for the guarded one.
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import createApp from '../src/app.js';
import { probeArticle, parseProbeUrl, ProbeInputError } from '../src/probe/probeArticle.js';
import { UnsafeUrlError } from '../src/lib/safeFetch.js';

const html = (body, status = 200, type = 'text/html; charset=utf-8') => () => new Response(body, { status, headers: { 'content-type': type } });
const PAGE = '<html><head><title>x</title></head><body><article>Plenty of free words.</article></body></html>';
const WALLED = '<html><head><script type="application/ld+json">{"isAccessibleForFree": false}</script></head><body>Subscribers only</body></html>';
const fetchOf = (handler) => async (url, init) => handler(url, init);

describe('probeArticle', () => {
  test('a clean page is open', async () => {
    const v = await probeArticle({ url: 'https://news.test/a', fetchImpl: fetchOf(html(PAGE)) });
    assert.deepEqual([v.verdict, v.reason], ['open', 'clean']);
  });
  test('a page that carries a paywall marker is blocked, hard or metered', async () => {
    const hard = await probeArticle({ url: 'https://news.test/a', fetchImpl: fetchOf(html(WALLED)) });
    assert.deepEqual([hard.verdict, hard.reason, hard.level], ['blocked', 'paywall', 'hard']);
    const metered = await probeArticle({ url: 'https://news.test/a', fetchImpl: fetchOf(html('<script src="https://x.zephr.com/a.js"></script>' + PAGE)) });
    assert.deepEqual([metered.verdict, metered.level], ['blocked', 'metered']);
  });
  test('401/402/403/429/451 are blocked; 5xx and network failures are blocked as unreachable', async () => {
    for (const code of [401, 402, 403, 429, 451]) {
      const v = await probeArticle({ url: 'https://news.test/a', fetchImpl: fetchOf(html('no', code)) });
      assert.deepEqual([v.verdict, v.reason, v.status], ['blocked', 'refused', code]);
    }
    const down = await probeArticle({ url: 'https://news.test/a', fetchImpl: fetchOf(html('oops', 503)) });
    assert.deepEqual([down.verdict, down.reason], ['blocked', 'unreachable']);
    const dead = await probeArticle({ url: 'https://news.test/a', fetchImpl: async () => { throw new TypeError('fetch failed'); } });
    assert.deepEqual([dead.verdict, dead.reason, dead.status], ['blocked', 'unreachable', null]);
  });
  test('a 404 is open (the publisher shows its own page); a PDF is open', async () => {
    const gone = await probeArticle({ url: 'https://news.test/a', fetchImpl: fetchOf(html('nope', 404)) });
    assert.deepEqual([gone.verdict, gone.reason], ['open', 'missing']);
    const pdf = await probeArticle({ url: 'https://news.test/a.pdf', fetchImpl: fetchOf(html('%PDF', 200, 'application/pdf')) });
    assert.deepEqual([pdf.verdict, pdf.reason], ['open', 'not-a-page']);
  });
  test('a hang gives up at the timeout and is blocked as unreachable', async () => {
    const hang = (url, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted'))));
    const v = await probeArticle({ url: 'https://news.test/a', fetchImpl: hang, timeoutMs: 20 });
    assert.deepEqual([v.verdict, v.reason], ['blocked', 'unreachable']);
  });
  test('the SSRF guard’s refusal is NOT a verdict: it throws', async () => {
    await assert.rejects(probeArticle({ url: 'http://10.0.0.1/', fetchImpl: async () => { throw new UnsafeUrlError('private'); } }), UnsafeUrlError);
  });
  test('only http(s) URLs are accepted', () => {
    for (const bad of ['', 'nope', 'ftp://x.test/a', 'javascript:alert(1)', null]) assert.throws(() => parseProbeUrl(bad), ProbeInputError);
    assert.equal(parseProbeUrl(' https://news.test/a?b=1 '), 'https://news.test/a?b=1');
  });
});

describe('/api/probe', () => {
  const validateSession = async (token) => {
    if (token !== 'alice') throw Object.assign(new Error('invalid'), { response: { status: 401 } });
    return { id: 'u-alice', username: 'alice' };
  };
  const auth = { Authorization: 'Bearer alice' };
  const mk = (fetchImpl) => createApp({ publicPath: '/tmp', validateSession, discoverFetch: fetchImpl, dbState: () => 1 });

  test('needs a signed-in user', async () => {
    const app = mk(fetchOf(html(PAGE)));
    assert.equal((await request(app).post('/api/probe').send({ url: 'https://news.test/a' })).status, 401);
    assert.equal((await request(app).get('/api/probe/domains')).status, 401);
  });
  test('answers the verdict', async () => {
    const app = mk(fetchOf(html(WALLED)));
    const res = await request(app).post('/api/probe').set(auth).send({ url: 'https://news.test/a' });
    assert.equal(res.status, 200);
    assert.deepEqual([res.body.verdict, res.body.reason], ['blocked', 'paywall']);
  });
  test('a bad URL is 400 BAD_URL; a refused one is 400 UNSAFE_URL', async () => {
    const app = mk(async () => { throw new UnsafeUrlError('private'); });
    const bad = await request(app).post('/api/probe').set(auth).send({ url: 'nope' });
    assert.deepEqual([bad.status, bad.body.code], [400, 'BAD_URL']);
    const unsafe = await request(app).post('/api/probe').set(auth).send({ url: 'http://10.0.0.1/' });
    assert.deepEqual([unsafe.status, unsafe.body.code], [400, 'UNSAFE_URL']);
  });
  test('/domains serves the one paywalled list', async () => {
    const res = await request(mk(fetchOf(html(PAGE)))).get('/api/probe/domains').set(auth);
    assert.equal(res.status, 200);
    assert.ok(res.body.domains.includes('nytimes.com'));
  });
});
