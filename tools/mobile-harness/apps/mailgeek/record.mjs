#!/usr/bin/env node
// Makes recorded.json: starts MailGeek's demo server (made-up mail, the real
// inbox routes), walks scenes.mjs against it at phone, tablet and desktop
// size, and keeps the first answer to every call the app made, with the
// order the calls were made in (`log`). The inbox's own tests replay that log
// against a fresh demo (apps/mailgeek/inbox/test/harnessRecording.test.js):
// when the answers no longer match, the recording is stale and CI says so.
//
//   pnpm --filter mailgeek-web build     # the demo serves the built app
//   node tools/mobile-harness/apps/mailgeek/record.mjs
//
// The demo needs Node 22.5 or later (node:sqlite). Nothing is kept by the
// demo itself: its mailbox is made in a temp folder and removed at the end.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, newContext, viewportSpec } from '../../lib/contexts.mjs';
import { outside, keyOf } from './fixtures.mjs';
import { scenes } from './scenes.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const INBOX = path.resolve(HERE, '..', '..', '..', '..', 'apps', 'mailgeek', 'inbox');
// One fixed morning, so two recordings of the same code are the same file.
const NOW = '2026-12-28T15:30:00Z';

const port = await new Promise((resolve, reject) => {
  const srv = net.createServer();
  srv.on('error', reject);
  srv.listen(0, '127.0.0.1', () => { const { port: p } = srv.address(); srv.close(() => resolve(p)); });
});
const base = `http://127.0.0.1:${port}`;
const demo = spawn(process.execPath, ['dev/demo.js'], { cwd: INBOX, env: { ...process.env, PORT: String(port), DEMO_NOW: NOW }, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('the demo server did not start in 30s')), 30000);
  demo.stdout.on('data', (b) => { if (String(b).includes('mailgeek demo:')) { clearTimeout(timer); resolve(); } });
  demo.on('exit', (code) => reject(new Error(`the demo server exited ${code}`)));
});

const answers = {};
const pending = [];
// Every call to the inbox's API, in the order the app made them: [method, path, body?].
const log = [];
const note = (req) => {
  const url = new URL(req.url());
  if (url.origin !== base || !url.pathname.startsWith('/api/')) return;
  const body = req.postData();
  log.push(body ? [req.method(), url.pathname + url.search, body] : [req.method(), url.pathname + url.search]);
};
const keep = (res) => {
  const req = res.request();
  const url = new URL(req.url());
  if (url.origin !== base || !/^\/(api|img)\//.test(url.pathname)) return;
  if (req.method() !== 'GET' && !url.pathname.startsWith('/api/')) return;
  const key = keyOf(req.method(), url, req.postData());
  if (answers[key] || res.status() === 304) return;
  answers[key] = null; // claimed: a later answer to the same read is not the first
  pending.push(res.body().then((buf) => {
    const type = res.headers()['content-type'] || 'application/octet-stream';
    const text = /json|text\/|javascript|xml/.test(type);
    answers[key] = { status: res.status(), type, ...(text ? { body: buf.toString('utf8') } : { base64: buf.toString('base64') }) };
  }).catch(() => { delete answers[key]; }));
};

const browser = await launch();
let failed = 0;
try {
  for (const key of ['phone-light', 'tablet-light', 'desktop-light']) {
    const spec = viewportSpec(key);
    const ctx = await newContext(browser, key, { base });
    await outside(ctx);
    // The session routes answer every /api/ on any host. The demo's own are
    // the ones being recorded: let them through.
    await ctx.route((url) => url.origin === base, (r) => r.continue());
    const page = await ctx.newPage();
    page.setDefaultTimeout(10000);
    page.on('request', note);
    page.on('response', keep);
    const size = spec.overrides?.viewport || spec.viewport || { width: 390, height: 844 };
    const h = {
      page, base, viewport: spec.label, scheme: spec.scheme, form: spec.form, coarse: Boolean(spec.coarse),
      isPhone: spec.label === 'phone' || (spec.label === 'tablet' && size.width < 900), isTablet: spec.label === 'tablet',
      width: size.width, height: size.height, landscape: size.width > size.height, compact: size.width < 900,
      settle: (ms = 600) => page.waitForTimeout(ms),
      async esc(ms = 500) { await page.keyboard.press('Escape'); await page.waitForTimeout(ms); },
      log: (...a) => console.log('   ', ...a),
    };
    for (const scene of scenes) {
      if (scene.viewports && !scene.viewports.includes(spec.label) && !scene.viewports.includes(spec.form)) continue;
      try {
        if (scene.goto) {
          await page.goto(base + scene.goto, { waitUntil: 'load' });
          await page.waitForTimeout(scene.wait ?? 1200);
        }
        if (scene.setup) await scene.setup(page, h);
        if (scene.teardown) await scene.teardown(page, h);
        console.log(`  ${key} ${scene.name}: walked`);
      } catch (err) {
        failed += 1;
        console.log(`  ${key} ${scene.name}: ERROR ${String(err.message || err).split('\n')[0]}`);
      }
    }
    await ctx.close();
  }
  await Promise.all(pending);
} finally {
  await browser.close();
  demo.kill('SIGTERM');
}

// A picture's address carries a token made when its letter was asked for, so
// each size's walk fetched the same pictures under new addresses. Only the
// first answer to a letter is kept, and only its pictures are of use.
const words = Object.values(answers).filter((v) => v?.body).map((v) => v.body).join('\n');
for (const k of Object.keys(answers)) {
  if (k.startsWith('GET /img/') && !words.includes(k.slice('GET '.length))) delete answers[k];
}
const keys = Object.keys(answers).filter((k) => answers[k]).sort();
const lines = keys.map((k) => `    ${JSON.stringify(k)}: ${JSON.stringify(answers[k])}`);
const calls = log.map((c) => `    ${JSON.stringify(c)}`);
fs.writeFileSync(path.join(HERE, 'recorded.json'), `{\n  "origin": ${JSON.stringify(base)},\n  "now": ${JSON.stringify(NOW)},\n  "answers": {\n${lines.join(',\n')}\n  },\n  "log": [\n${calls.join(',\n')}\n  ]\n}\n`);
console.log(`\n${keys.length} answers written to recorded.json${failed ? `; ${failed} scene walk(s) FAILED` : ''}`);
process.exit(failed ? 1 : 0);
