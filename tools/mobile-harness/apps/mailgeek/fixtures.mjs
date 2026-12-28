// MailGeek fixtures: a recording, not hand-written answers.
//
// recorded.json holds what MailGeek's own demo server (apps/mailgeek/inbox/
// dev/demo.js: the real routes, mirror, search, conversations and sanitizer
// over made-up mail under example.test) answered while these scenes were
// walked against it. Here each request is answered from that file, so the
// app is drawn from real answers and nothing has to run beside it.
//
// After a change to a scene, to the demo mail, or to what the inbox answers:
//   pnpm --filter mailgeek-web build && node tools/mobile-harness/apps/mailgeek/record.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { json, corsHeaders, sessionRoutes } from '../../lib/net.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FILE = path.join(HERE, 'recorded.json');

export const USER = { id: 'demo-owner', username: 'sam', email: 'sam@example.test', displayName: 'Sam Rivers', firstName: 'Sam', lastName: 'Rivers', role: 'user' };
// A write is told apart by what it sent: one road (bulk) carries every kind of change.
export const keyOf = (method, url, body) => `${method} ${url.pathname}${url.search}${body ? ` ${body}` : ''}`;

let recorded = null;
const load = () => {
  if (!recorded) recorded = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : { origin: '', answers: {} };
  return recorded;
};

/** The suite session, and nothing from the made-up senders' hosts. */
export async function outside(ctx) {
  await sessionRoutes(ctx, USER);
  await ctx.route(/^https?:\/\/[^/]*example\.test\//, (r) => r.abort());
}

export async function routes(ctx, { base }) {
  await outside(ctx);
  const { origin, answers } = load();
  const here = new URL(base).origin;
  const missed = new Set();
  // Registered after the session routes, so it is asked first: every call to
  // the app's own /api and /img.
  await ctx.route((url) => url.origin === here && /^\/(api|img)\//.test(url.pathname), (r) => {
    const req = r.request();
    const url = new URL(req.url());
    const hit = answers[keyOf(req.method(), url, req.postData())];
    if (!hit) {
      // A write is answered with what the demo answered it; one nobody
      // recorded changes nothing here and is told it worked. A read nobody
      // recorded is a hole in the recording: say so once, and answer 404.
      if (req.method() !== 'GET') return json(r, { ok: true });
      const key = keyOf('GET', url);
      if (!missed.has(key)) console.log(`  [mailgeek] not in the recording: ${key}`);
      missed.add(key);
      return json(r, { error: 'not_recorded' }, 404);
    }
    const text = hit.base64 === undefined;
    // A letter's picture links are absolute: they point at whoever serves now.
    const body = text ? hit.body.split(origin).join(here) : Buffer.from(hit.base64, 'base64');
    return r.fulfill({ status: hit.status, contentType: hit.type, headers: corsHeaders(r), body });
  });
}
