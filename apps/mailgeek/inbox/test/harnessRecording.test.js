// The mobile harness draws MailGeek from a recording of the demo server
// (tools/mobile-harness/apps/mailgeek/recorded.json). A recording goes stale
// without a sound: the screens keep passing over answers the inbox no longer
// gives. This replays the recorded calls, in their order, against a fresh
// demo, and fails when an answer differs.
//
// When it fails, and the change to the inbox or the demo mail was meant:
//   pnpm --filter mailgeek-web build && node tools/mobile-harness/apps/mailgeek/record.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildDemo } from '../dev/demo.js';

const FILE = new URL('../../../../tools/mobile-harness/apps/mailgeek/recorded.json', import.meta.url);
const HOW = 'the harness recording is stale: pnpm --filter mailgeek-web build && node tools/mobile-harness/apps/mailgeek/record.mjs';

// A picture's address carries a token signed with a key made at start, so it
// differs on every run. Which picture it stands for is in its first part.
const tokenless = (text) => text.replace(/\/img\/([\w-]+)\.[\w-]+/g, (m, claims) => {
  try {
    const what = JSON.parse(Buffer.from(claims, 'base64url').toString('utf8'));
    delete what.e; // when it runs out
    return `/img/${JSON.stringify(what)}`;
  } catch { return '/img/?'; }
});

/** Replays a recording's calls against a demo; returns what differs, as lines. */
export async function staleAnswers(recorded, base) {
  const differs = [];
  const seen = new Set();
  for (const [method, pathAndQuery, body] of recorded.log) {
    const res = await fetch(base + pathAndQuery, {
      method,
      ...(body ? { body, headers: { 'Content-Type': 'application/json' } } : null),
    });
    const text = await res.text();
    const key = `${method} ${pathAndQuery}${body ? ` ${body}` : ''}`;
    const was = recorded.answers[key];
    if (seen.has(key) || !was || was.body === undefined) continue;
    seen.add(key);
    if (res.status !== was.status) differs.push(`${key}: status ${was.status} recorded, ${res.status} now`);
    else if (tokenless(text) !== tokenless(was.body)) differs.push(`${key}: the answer has changed`);
  }
  return differs;
}

test('the mobile harness recording is what the demo answers today', async () => {
  const recorded = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  assert.ok(recorded.log?.length > 0, HOW);
  const quiet = { info() {}, warn() {}, error() {}, debug() {}, fatal() {} };
  const demo = await buildDemo({ now: new Date(recorded.now), logger: quiet, origin: recorded.origin });
  const server = await new Promise((resolve) => { const s = demo.app.listen(0, '127.0.0.1', () => resolve(s)); });
  try {
    const differs = await staleAnswers(recorded, `http://127.0.0.1:${server.address().port}`);
    assert.deepEqual(differs, [], HOW);
  } finally {
    server.closeAllConnections();
    server.close();
    demo.close();
  }
});
