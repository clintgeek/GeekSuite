// "Nothing deletes mail except Empty Trash" (DAILY_USE_SPEC), held against the
// source itself: every file is read, comments and all, for the words that can
// make a mail server delete.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const SRC = new URL('../src/', import.meta.url);
const WORDS = /messageDelete|mailboxDelete|mailboxClose|expunge|\\Deleted/i;
const read = (name) => fs.readFileSync(new URL(name, SRC), 'utf8');
const code = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
/** The source of one function, from its first line to the brace that closes it at the same depth. */
const bodyOf = (text, start) => {
  const at = text.indexOf(start);
  assert.ok(at >= 0, `not found: ${start}`);
  return text.slice(at, text.indexOf('\n  }\n', at));
};

test('no source file but triage.js can delete mail (drafts.js: only its own old draft copies)', () => {
  const files = fs.readdirSync(SRC, { recursive: true }).map(String).filter((f) => fs.statSync(new URL(f, SRC)).isFile());
  assert.ok(files.includes('triage.js') && files.length > 20);
  const named = files.filter((f) => WORDS.test(read(f))).sort();
  // drafts.js had an expunge before this rule, and saving a draft needs it: it
  // removes the copy a newer one replaces (DRAFTS_SPEC §3). It is held below.
  // Another name here means another way to lose mail: it needs Chef's word.
  assert.deepEqual(named, ['drafts.js', 'triage.js']);
  assert.doesNotMatch(fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8'), WORDS);
});

test('triage.js deletes in one place, Empty Trash, by UID', () => {
  const src = code(read('triage.js'));
  assert.equal(src.match(/messageDelete/g).length, 1);
  assert.doesNotMatch(src, /mailboxDelete|mailboxClose|\\Deleted|\bEXPUNGE\b/);
  assert.match(bodyOf(src, 'async function doEmpty('), /c\.messageDelete\([^;]*\{ uid: true \}\)/);
  // doEmpty runs behind planEmpty's checks and from nowhere else.
  assert.equal(src.match(/\bdoEmpty\b/g).length, 2);
  assert.match(src, /withSource\(folder, planEmpty, doEmpty,/);
});

test('drafts.js expunges in one place, by UID, and only with UIDPLUS', () => {
  const src = code(read('drafts.js'));
  assert.equal(src.match(/messageDelete/g).length, 1);
  assert.doesNotMatch(src, /mailboxDelete|mailboxClose|\\Deleted|\bEXPUNGE\b/);
  const fn = bodyOf(src, 'async function expungeUids(');
  assert.match(fn, /has\?\.\('UIDPLUS'\)\) return false;[\s\S]*c\.messageDelete\([^;]*\{ uid: true \}\)/);
});
