// toFtsMatch against a real FTS5 table: every case must run and return the right rows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { toFtsMatch } from '../src/ftsQuery.js';

const db = new DatabaseSync(':memory:');
db.exec("create virtual table m using fts5(sender, subject, body, tokenize='unicode61 remove_diacritics 2')");
const rows = [
  [1, 'Amazon Orders', 'Your amazon order shipped', 'tracking number inside'],
  [2, 'Ann Example', 'Lunch AND dinner', 'shall we eat or not near the river'],
  [3, 'Bistro', 'Café menu', 'subject: new specials (today) - c++ and a*b ^up'],
  [4, 'Shop', 'cafe deals', 'emoji 🎉 party'],
  [5, 'Tokyo', '東京 news', 'weekly digest'],
];
const ins = db.prepare('insert into m (rowid, sender, subject, body) values (?, ?, ?, ?)');
for (const r of rows) ins.run(...r);

const ids = (raw) => {
  const match = toFtsMatch(raw);
  assert.notEqual(match, null, `expected a match for ${JSON.stringify(raw)}`);
  return db.prepare('select rowid from m where m match ? order by rowid').all(match).map((r) => r.rowid);
};

test('plain word, two words (AND), prefix on the last word', () => {
  assert.deepEqual(ids('tracking'), [1]);
  assert.deepEqual(ids('amazon shipped'), [1]);
  assert.deepEqual(ids('amazon lunch'), []);
  assert.deepEqual(ids('ama'), [1]);
  assert.equal(toFtsMatch('amazon ord'), '"amazon" "ord"*');
});

test('a one-character last term gets no prefix star', () => {
  assert.equal(toFtsMatch('a'), '"a"');
});

test('operator words search literally, alone and mixed', () => {
  assert.deepEqual(ids('AND'), [2, 3]);
  assert.deepEqual(ids('or'), [1, 2]); // last term is a prefix: "or"* also finds "order"
  assert.deepEqual(ids('NOT'), [2]);
  assert.deepEqual(ids('NEAR'), [2]);
  assert.deepEqual(ids('lunch AND dinner'), [2]);
  assert.deepEqual(ids('eat or not'), [2]);
});

test('FTS5 syntax characters and column filters are plain text', () => {
  for (const raw of ['*', '^', ':', '(', ')', '-', '+', '^up', 'a*b', 'c++', '(today)']) {
    assert.doesNotThrow(() => ids(raw), raw);
  }
  assert.deepEqual(ids('subject:foo'), []);
  assert.deepEqual(ids('subject:'), [3]);
  assert.deepEqual(ids('(today)'), [3]);
  assert.deepEqual(ids('"unbalanced quote'), []);
  assert.doesNotThrow(() => ids('"cafe'));
  assert.deepEqual(ids('"cafe'), [3, 4]);
  assert.equal(toFtsMatch('"""'), null);
});

test('non-ASCII: accents fold, emoji and CJK run as one term', () => {
  assert.deepEqual(ids('café'), [3, 4]);
  assert.deepEqual(ids('CAFE'), [3, 4]);
  assert.doesNotThrow(() => ids('🎉'));
  assert.doesNotThrow(() => ids('東京'));
  assert.deepEqual(ids('東京'), [5]);
});

test('control characters, a 500-char input and 20 terms', () => {
  assert.deepEqual(ids('amazon\u0000\u0007shipped'), [1]);
  const long = toFtsMatch('x'.repeat(500));
  assert.equal(long, `"${'x'.repeat(200)}"*`);
  assert.doesNotThrow(() => ids('x'.repeat(500)));
  const twenty = Array.from({ length: 20 }, (_, i) => `t${i}`).join(' ');
  assert.equal(toFtsMatch(twenty).split(' ').length, 12);
  assert.doesNotThrow(() => ids(twenty));
});

test('nothing to search → null', () => {
  for (const raw of ['', '   ', '\u0000\u0001', null, undefined, 42, {}, ['a']]) assert.equal(toFtsMatch(raw), null, String(raw));
});
