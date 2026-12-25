// Send store (SENDING_SPEC §4, §7): the claim is atomic across connections,
// and states only move forward along the state machine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openSendStore, LIMITS } from '../src/sendStore.js';

process.umask(0o022);

const ID = (i) => `00000000-0000-4000-9000-${String(i).padStart(12, '0')}`;
const claimArgs = (i) => ({ clientId: ID(i), identityId: 'clint', recipientCount: 1, recipientDomains: ['example.test'] });
const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mg-store-')), 'send');

test('two connections (two processes) claiming one clientId: one wins, the other sees it', () => {
  const dir = tmp();
  const a = openSendStore(dir);
  const b = openSendStore(dir);
  assert.deepEqual(a.claim(claimArgs(1)), { claimed: true });
  const second = b.claim(claimArgs(1));
  assert.equal(second.existing.state, 'claimed');
  assert.equal(b.usage().hour, 1);
  a.close();
  b.close();
});

test('the rate window is shared across connections', () => {
  const dir = tmp();
  const a = openSendStore(dir);
  const b = openSendStore(dir);
  for (let i = 0; i < LIMITS.perHour; i += 1) assert.ok((i % 2 ? a : b).claim(claimArgs(i)).claimed);
  assert.equal(a.claim(claimArgs(99)).limited, true);
  assert.equal(b.claim(claimArgs(98)).limited, true);
  a.close();
  b.close();
});

test('states only move forward: no `sending` twice, no accept after failure', () => {
  const s = openSendStore(tmp());
  s.claim(claimArgs(1));
  s.markSending(ID(1));
  assert.throws(() => s.markSending(ID(1)));
  s.markFailed(ID(1), { smtpCode: 550 });
  s.markAccepted(ID(1), { messageId: '<x@y>', smtpCode: 250 });
  assert.equal(s.get(ID(1)).state, 'failed');
  s.close();
});

test('outbox paths are only ever <uuid>.eml inside outbox/', () => {
  const s = openSendStore(tmp());
  assert.throws(() => s.outboxPath('../x'));
  assert.throws(() => s.outboxPath(`${ID(1)}/../../x`));
  assert.equal(path.dirname(s.outboxPath(ID(1))), s.outboxDir);
  s.close();
});

test('rows older than 30 days are pruned; pending copies are kept', () => {
  const clock = { t: Date.parse('2026-01-01T00:00:00Z') };
  const s = openSendStore(tmp(), { now: () => clock.t });
  s.claim(claimArgs(1)); s.markSending(ID(1)); s.markAccepted(ID(1), { messageId: '<a@b>' }); s.markDone(ID(1));
  s.claim(claimArgs(2)); s.markSending(ID(2)); s.markAccepted(ID(2), { messageId: '<c@d>' }); s.markCopyPending(ID(2), clock.t);
  clock.t += 31 * 24 * 3600_000;
  s.prune();
  assert.equal(s.get(ID(1)), null);
  assert.equal(s.get(ID(2)).state, 'copy_pending');
  s.close();
});

test('boot: `accepted` (died before the copy) → copy_pending, marked lost, never resent', () => {
  const dir = tmp();
  const a = openSendStore(dir);
  a.claim(claimArgs(1)); a.markSending(ID(1)); a.markAccepted(ID(1), { messageId: '<a@b>' });
  a.close();
  const b = openSendStore(dir);
  assert.deepEqual(b.recoverOnBoot(), { uncertain: 0, failed: 0, copyLost: 1 });
  const row = b.get(ID(1));
  assert.equal(row.state, 'copy_pending');
  assert.equal(row.appendResult, 'lost');
  assert.equal(row.copyGaveUp, true);
  assert.deepEqual(b.dueCopies(), []);
  b.close();
});
