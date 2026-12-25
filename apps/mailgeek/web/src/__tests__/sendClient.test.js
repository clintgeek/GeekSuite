// The browser's send client: every answer of POST /api/send becomes one plain
// outcome, and a lost answer never becomes a second email. Fakes only.
import { createSendClient, newClientId, outcomeText, isFinal, checkAttachments, toAttachment, LIMITS } from '../sendClient.js';

const ID = '3f2b8c1e-9a4d-4e6f-8b7a-0c1d2e3f4a5b';
const payload = (over = {}) => ({ clientId: ID, identityId: 'main', to: [{ address: 'someone@example.test' }], subject: 'Hi', text: 'Hello', ...over });

const ok = (data, status = 200) => ({ status, data, headers: {} });
const httpError = (status, data, headers = {}) => Object.assign(new Error(`HTTP ${status}`), { response: { status, data, headers } });
const netError = () => Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' });

/**
 * Scripted http: `posts` and `gets` are queues of answers (a value resolves,
 * an Error rejects); the last entry repeats. Every call is recorded.
 */
function fakeHttp({ posts = [], gets = [] } = {}) {
  const calls = [];
  const next = (queue) => {
    const item = queue.length > 1 ? queue.shift() : queue[0];
    if (item === undefined) return Promise.reject(new Error('fake http: no scripted answer'));
    return item instanceof Error ? Promise.reject(item) : Promise.resolve(item);
  };
  return {
    calls,
    posted: () => calls.filter((c) => c[0] === 'POST'),
    got: () => calls.filter((c) => c[0] === 'GET'),
    post(url, body, config) { calls.push(['POST', url, body, config]); return next(posts); },
    get(url, config) { calls.push(['GET', url, config]); return next(gets); },
  };
}

/** A client whose clock only moves when it sleeps, so polls run instantly. */
function build(script, poll = { everyMs: 1000, forMs: 5000 }) {
  const http = fakeHttp(script);
  let t = 0;
  const slept = [];
  const client = createSendClient(http, { poll, now: () => t, sleep: async (ms) => { slept.push(ms); t += ms; } });
  return { http, client, slept };
}

const row = (state, over = {}) => ok({ clientId: ID, state, messageId: state === 'done' || state === 'copy_pending' ? '<m1@example.test>' : null, smtpCode: null, ...over });

describe('send: the server answers', () => {
  it('200 done → sent, one POST, no polling', async () => {
    const { http, client } = build({ posts: [ok({ state: 'done', clientId: ID, messageId: '<m1@example.test>', copyPending: false })] });
    const out = await client.send(payload());
    expect(out).toEqual({ clientId: ID, outcome: 'sent', copyPending: false, messageId: '<m1@example.test>' });
    expect(http.posted()).toHaveLength(1);
    expect(http.posted()[0][1]).toBe('/send');
    expect(http.posted()[0][2].clientId).toBe(ID);
    expect(http.got()).toHaveLength(0);
    expect(isFinal(out)).toBe(true);
  });

  it('200 copy_pending → sent, with the Sent copy still pending', async () => {
    const { client } = build({ posts: [ok({ state: 'copy_pending', clientId: ID, messageId: '<m1@example.test>', copyPending: true })] });
    const out = await client.send(payload());
    expect(out.outcome).toBe('sent');
    expect(out.copyPending).toBe(true);
    expect(outcomeText(out)).toMatch(/copy in Sent/);
  });

  it('502 send_failed with the failed row → failed, nothing went out', async () => {
    const { http, client } = build({ posts: [httpError(502, { error: 'send_failed', state: 'failed', clientId: ID, smtpCode: 550 })] });
    const out = await client.send(payload());
    expect(out).toEqual({ clientId: ID, outcome: 'failed', smtpCode: 550 });
    expect(http.got()).toHaveLength(0);
    expect(isFinal(out)).toBe(false);
  });

  it('409 uncertain → uncertain, never reported as failed or sent', async () => {
    const { client } = build({ posts: [httpError(409, { error: 'uncertain', state: 'uncertain', clientId: ID })] });
    const out = await client.send(payload());
    expect(out).toEqual({ clientId: ID, outcome: 'uncertain' });
    expect(outcomeText(out)).toMatch(/may have been sent/);
    expect(isFinal(out)).toBe(false);
  });

  it('429 → rate_limited with the wait in seconds, from the body or the header', async () => {
    const a = await build({ posts: [httpError(429, { error: 'rate_limited', retryAfter: 600 })] }).client.send(payload());
    expect(a).toEqual({ clientId: ID, outcome: 'rate_limited', retryAfter: 600 });
    expect(outcomeText(a)).toMatch(/10 min/);
    const b = await build({ posts: [httpError(429, { error: 'rate_limited' }, { 'retry-after': '45' })] }).client.send(payload());
    expect(b.retryAfter).toBe(45);
    const c = await build({ posts: [httpError(429, {})] }).client.send(payload());
    expect(c.retryAfter).toBe(null);
    expect(outcomeText(c)).toMatch(/later/);
  });

  it('400 with a code → invalid with that code; nothing is polled', async () => {
    for (const code of ['no_recipients', 'bad_recipient', 'header_injection', 'attachments_too_large', 'unknown_identity']) {
      const { http, client } = build({ posts: [httpError(400, { error: code })] });
      const out = await client.send(payload());
      expect(out).toEqual({ clientId: ID, outcome: 'invalid', code });
      expect(http.got()).toHaveLength(0);
      expect(outcomeText(out)).not.toMatch(/cannot be sent as it is|went wrong/);
    }
    const gone = await build({ posts: [httpError(404, { error: 'original_not_found' })] }).client.send(payload());
    expect(gone).toEqual({ clientId: ID, outcome: 'invalid', code: 'original_not_found' });
    const big = await build({ posts: [httpError(413, 'Payload Too Large')] }).client.send(payload());
    expect(big).toEqual({ clientId: ID, outcome: 'invalid', code: 'attachments_too_large' });
    expect(outcomeText({ outcome: 'invalid', code: 'something_new' })).toMatch(/cannot be sent as it is/);
  });

  it('503 sending_off or misconfigured → off', async () => {
    for (const error of ['sending_off', 'sending_misconfigured']) {
      const out = await build({ posts: [httpError(503, { error })] }).client.send(payload());
      expect(out).toEqual({ clientId: ID, outcome: 'off' });
    }
  });

  it('401, or a 403 with a code → signed_out; the compose is not finished', async () => {
    const a = await build({ posts: [httpError(401, { message: 'Authentication token required' })] }).client.send(payload());
    expect(a.outcome).toBe('signed_out');
    const b = await build({ posts: [httpError(403, { error: 'second_factor_required' })] }).client.send(payload());
    expect(b).toEqual({ clientId: ID, outcome: 'signed_out', code: 'second_factor_required' });
    expect(isFinal(b)).toBe(false);
    expect(outcomeText(b)).toMatch(/still here/);
  });
});

describe('send: in progress', () => {
  it('409 in_progress → polls the same id until done; never posts again', async () => {
    const { http, client, slept } = build({
      posts: [httpError(409, { error: 'in_progress', state: 'sending', clientId: ID })],
      gets: [row('sending'), row('accepted'), row('done')],
    });
    const states = [];
    const out = await client.send(payload(), { onState: (s) => states.push(s) });
    expect(out).toEqual({ clientId: ID, outcome: 'sent', copyPending: false, messageId: '<m1@example.test>' });
    expect(states).toEqual(['sending', 'accepted', 'done']);
    expect(http.posted()).toHaveLength(1);
    expect(http.got().map((c) => c[1])).toEqual([`/send/${ID}`, `/send/${ID}`, `/send/${ID}`]);
    expect(slept).toEqual([1000, 1000]);
  });

  it('in progress that ends failed or uncertain is reported as that', async () => {
    const failed = await build({ posts: [httpError(409, { error: 'in_progress', state: 'claimed' })], gets: [row('sending'), row('failed', { smtpCode: 554 })] }).client.send(payload());
    expect(failed).toEqual({ clientId: ID, outcome: 'failed', smtpCode: 554 });
    const unc = await build({ posts: [httpError(409, { error: 'in_progress', state: 'sending' })], gets: [row('uncertain')] }).client.send(payload());
    expect(unc).toEqual({ clientId: ID, outcome: 'uncertain' });
  });

  it('still in progress at the deadline → unconfirmed and seen, and it stops asking', async () => {
    const { http, client } = build({ posts: [httpError(409, { error: 'in_progress', state: 'sending' })], gets: [row('sending')] });
    const out = await client.send(payload());
    expect(out).toEqual({ clientId: ID, outcome: 'unconfirmed', seen: true, reachable: true });
    expect(http.posted()).toHaveLength(1);
    expect(http.got().length).toBeGreaterThan(1);
    expect(http.got().length).toBeLessThanOrEqual(6);
    expect(outcomeText(out)).toMatch(/Still sending/);
    expect(isFinal(out)).toBe(false);
  });

  it('a 404 in the middle of polling a known id does not make it "not seen"', async () => {
    const { client } = build({ posts: [httpError(409, { error: 'in_progress', state: 'sending' })], gets: [httpError(404, { error: 'not_found' }), row('done')] });
    const out = await client.send(payload());
    expect(out.outcome).toBe('sent');
  });
});

describe('send: the answer is lost', () => {
  it('network error, and the server did send it → sent, with no second POST', async () => {
    const { http, client } = build({ posts: [netError()], gets: [row('done')] });
    const out = await client.send(payload());
    expect(out.outcome).toBe('sent');
    expect(http.posted()).toHaveLength(1);
    expect(http.got()[0][1]).toBe(`/send/${ID}`);
  });

  it('network error, and the server is mid-send → waits for it to settle', async () => {
    const { http, client } = build({ posts: [netError()], gets: [row('sending'), row('copy_pending')] });
    const out = await client.send(payload());
    expect(out).toEqual({ clientId: ID, outcome: 'sent', copyPending: true, messageId: '<m1@example.test>' });
    expect(http.posted()).toHaveLength(1);
  });

  it('network error, and the server never saw the id → unconfirmed, not seen, no second POST', async () => {
    const { http, client } = build({ posts: [netError()], gets: [httpError(404, { error: 'not_found' })] });
    const out = await client.send(payload());
    expect(out).toEqual({ clientId: ID, outcome: 'unconfirmed', seen: false, reachable: true });
    expect(http.posted()).toHaveLength(1);
    expect(http.got()).toHaveLength(1);
    expect(outcomeText(out)).toMatch(/will not send twice/);
    expect(isFinal(out)).toBe(false);
  });

  it('network error and the server stays unreachable → unconfirmed after the deadline', async () => {
    const { http, client } = build({ posts: [netError()], gets: [netError()] });
    const out = await client.send(payload());
    expect(out).toEqual({ clientId: ID, outcome: 'unconfirmed', seen: false, reachable: false });
    expect(http.posted()).toHaveLength(1);
    expect(http.got().length).toBeLessThanOrEqual(6);
  });

  it('a bare gateway 502, 504 or 500 is never reported as failed: it asks what happened', async () => {
    for (const err of [httpError(502, '<html>Bad Gateway</html>'), httpError(502, { error: 'mail_server_error' }), httpError(504, ''), httpError(500, {}), httpError(502, { error: 'send_failed' })]) {
      const { http, client } = build({ posts: [err], gets: [row('done')] });
      const out = await client.send(payload());
      expect(out.outcome).toBe('sent');
      expect(http.posted()).toHaveLength(1);
      expect(http.got()).toHaveLength(1);
    }
  });

  it('pressing Send again posts the SAME clientId, and the server\'s stored answer is used', async () => {
    const { http, client } = build({
      posts: [netError(), ok({ state: 'done', clientId: ID, messageId: '<m1@example.test>', copyPending: false })],
      gets: [httpError(404, { error: 'not_found' })],
    });
    const body = payload();
    const first = await client.send(body);
    expect(first.outcome).toBe('unconfirmed');
    const second = await client.send(body);
    expect(second.outcome).toBe('sent');
    expect(http.posted().map((c) => c[2].clientId)).toEqual([ID, ID]);
  });
});

describe('send: the id', () => {
  it('refuses to post without a UUID clientId, and never invents one', async () => {
    for (const bad of [undefined, '', 'abc', 123, `${ID}x`, '../x']) {
      const { http, client } = build({ posts: [ok({ state: 'done' })] });
      await expect(client.send(payload({ clientId: bad }))).rejects.toThrow(TypeError);
      expect(http.calls).toHaveLength(0);
    }
  });

  it('newClientId gives a fresh UUID each time, in the form the server accepts', () => {
    const a = newClientId();
    const b = newClientId();
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(a).not.toBe(b);
  });

  it('the payload is posted as given: nothing added, nothing dropped', async () => {
    const { http, client } = build({ posts: [ok({ state: 'done', clientId: ID })] });
    const body = payload({ cc: [], bcc: [], noFooter: true, inReplyTo: { folder: 'INBOX', uid: 7 }, attachments: [] });
    await client.send(body);
    expect(http.posted()[0][2]).toEqual(body);
    expect(http.posted()[0][3].timeout).toBeGreaterThanOrEqual(60_000);
  });
});

describe('draft, status and recent', () => {
  it('draft asks for the reply form; reply-all adds mode=all', async () => {
    const { http, client } = build({ gets: [ok({ identityId: 'main', viaGmail: false, footer: null, to: [], cc: [], identities: [] })] });
    await client.draft('Archive/2026 old', 7);
    expect(http.got()[0]).toEqual(['GET', '/send/draft', { params: { folder: 'Archive/2026 old', uid: 7 } }]);
    await client.draft('INBOX', 9, { all: true });
    expect(http.got()[1]).toEqual(['GET', '/send/draft', { params: { folder: 'INBOX', uid: 9, mode: 'all' } }]);
  });

  it('status: the row, null for an unknown id, and other errors are thrown', async () => {
    expect((await build({ gets: [row('sending')] }).client.status(ID)).state).toBe('sending');
    expect(await build({ gets: [httpError(404, { error: 'not_found' })] }).client.status(ID)).toBe(null);
    await expect(build({ gets: [httpError(503, { error: 'sending_off' })] }).client.status(ID)).rejects.toThrow();
  });

  it('recent returns the list', async () => {
    expect(await build({ gets: [ok({ sends: [{ clientId: ID, state: 'done' }] })] }).client.recent()).toHaveLength(1);
    expect(await build({ gets: [ok({})] }).client.recent()).toEqual([]);
  });
});

describe('text shown to the person', () => {
  it('every outcome has its own sentence, and none carries server text', () => {
    const outs = [
      { outcome: 'sent', copyPending: false }, { outcome: 'sent', copyPending: true }, { outcome: 'failed', smtpCode: 550 },
      { outcome: 'uncertain' }, { outcome: 'unconfirmed', seen: true }, { outcome: 'unconfirmed', seen: false },
      { outcome: 'rate_limited', retryAfter: 30 }, { outcome: 'off' }, { outcome: 'signed_out' }, { outcome: 'invalid', code: 'no_recipients' },
    ];
    const texts = outs.map(outcomeText);
    expect(new Set(texts).size).toBe(outs.length);
    for (const t of texts) expect(t).not.toMatch(/undefined|null|\[object|550/);
    expect(outcomeText({ outcome: 'rate_limited', retryAfter: 30 })).toMatch(/1 min/);
    expect(outcomeText(undefined)).toBe('Something went wrong.');
    expect(outs.filter(isFinal)).toHaveLength(2);
  });
});

describe('attachments', () => {
  const f = (name, size = 10) => ({ name, size });

  it('checkAttachments: count, total size and file names, with the server\'s codes', () => {
    expect(checkAttachments([])).toBe(null);
    expect(checkAttachments(undefined)).toBe(null);
    expect(checkAttachments([f('a.pdf'), f('photo 1.jpg')])).toBe(null);
    expect(checkAttachments(Array.from({ length: LIMITS.attachments }, (_, i) => f(`${i}.txt`)))).toBe(null);
    expect(checkAttachments(Array.from({ length: LIMITS.attachments + 1 }, (_, i) => f(`${i}.txt`)))).toBe('too_many_attachments');
    expect(checkAttachments([f('a.bin', LIMITS.attachmentBytes)])).toBe(null);
    expect(checkAttachments([f('a.bin', LIMITS.attachmentBytes), f('b.bin', 1)])).toBe('attachments_too_large');
    for (const bad of ['', '   ', '../x', 'a/b.txt', 'a\\b.txt', 'a..b']) expect(checkAttachments([f(bad)])).toBe('bad_filename');
    expect(checkAttachments([f('a\r\nBcc: x.txt')])).toBe('header_injection');
    expect(checkAttachments([f('a\u0000.txt')])).toBe('header_injection');
    expect(checkAttachments([f(`${'a'.repeat(201)}`)])).toBe('filename_too_long');
  });

  it('toAttachment: exact bytes as base64, a safe type, large files included', async () => {
    const bytes = new Uint8Array(100_000).map((_, i) => (i * 31) % 256);
    const file = { name: 'data.bin', type: 'application/pdf', size: bytes.length, arrayBuffer: async () => bytes.buffer };
    const att = await toAttachment(file);
    expect(att.filename).toBe('data.bin');
    expect(att.contentType).toBe('application/pdf');
    expect(Uint8Array.from(atob(att.base64), (c) => c.charCodeAt(0))).toEqual(bytes);
    for (const type of ['', 'pdf', 'text/plain\r\nX: y', 'a/b c']) {
      const out = await toAttachment({ ...file, type });
      expect(out.contentType).toBe('application/octet-stream');
    }
    const empty = await toAttachment({ name: 'e.txt', type: 'text/plain', size: 0, arrayBuffer: async () => new ArrayBuffer(0) });
    expect(empty.base64).toBe('');
  });
});
