/**
 * outbox.test.js — changes waiting to be sent (OFFLINE_PLAN §3.1, §3.4).
 *
 * Run with: pnpm --filter @geeksuite/offline test
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';

import { createSavedCopy } from '../savedCopy.js';
import { createReachability } from '../reachability.js';
import { createOutbox, replaceIds, isSessionEnded, OUTBOX_FORMAT } from '../outbox.js';

const down = () => Object.assign(new TypeError('Failed to fetch'));
const refused = (message = 'Task not found') => ({ message, graphQLErrors: [{ message, extensions: { code: 'BAD_USER_INPUT' } }] });
const noTimers = { setTimer: () => 1, clearTimer: () => {} };

function device(factory = new IDBFactory(), userId = 'chef') {
  return createSavedCopy({ app: 'todogeek', userId, factory });
}
function make(send, { copy = device(), ...rest } = {}) {
  const reachability = createReachability();
  const outbox = createOutbox({ store: copy.outbox, send, reachability, locks: null, ...noTimers, ...rest });
  return { outbox, copy, reachability };
}

describe('the queue', () => {
  test('entries are sent in the order they were made, once each, and leave the device', async () => {
    const sent = [];
    const { outbox, copy } = make(async (entry) => { sent.push(entry.op + ':' + entry.vars.n); });
    for (const n of [1, 2, 3]) await outbox.enqueue({ op: 'edit', vars: { n } });
    assert.equal(outbox.getState().waiting, 3);
    assert.equal(await outbox.flush(), 'done');
    assert.deepEqual(sent, ['edit:1', 'edit:2', 'edit:3']);
    assert.equal(outbox.getState().waiting, 0);
    assert.deepEqual(await copy.outbox.all(), []);
  });

  test('what was queued is still there after a "reload" (a new handle on the same device)', async () => {
    const factory = new IDBFactory();
    const first = make(async () => { throw down(); }, { copy: device(factory) });
    await first.outbox.enqueue({ op: 'createTask', vars: { content: 'Call the vet' }, clientId: 'c1' });
    assert.equal(await first.outbox.flush(), 'unreachable');
    await first.copy.close();

    const sent = [];
    const second = make(async (entry) => { sent.push(entry); }, { copy: device(factory) });
    assert.equal((await second.outbox.ready()).waiting, 1);
    await second.outbox.flush();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].clientId, 'c1', 'the same clientId, so the server can tell a repeat');
    assert.equal(sent[0].vars.content, 'Call the vet');
  });

  test('server unreachable: everything stays, in order, and nothing after the failure is tried', async () => {
    const tried = [];
    const { outbox, reachability } = make(async (entry) => { tried.push(entry.vars.n); if (entry.vars.n === 2) throw down(); });
    for (const n of [1, 2, 3]) await outbox.enqueue({ op: 'edit', vars: { n } });
    assert.equal(await outbox.flush(), 'unreachable');
    assert.deepEqual(tried, [1, 2]);
    assert.deepEqual(outbox.getState().entries.map((e) => e.vars.n), [2, 3]);
    assert.equal(outbox.getState().parked, 0);
    assert.equal(reachability.get(), false);
  });

  test('a lost answer: the entry is sent again with the same clientId', async () => {
    let calls = 0;
    const seen = [];
    const { outbox } = make(async (entry) => { calls += 1; seen.push(entry.clientId); if (calls === 1) throw Object.assign(new Error('timeout'), { timeout: true }); });
    await outbox.enqueue({ op: 'createTask', vars: {}, clientId: 'c-9' });
    assert.equal(await outbox.flush(), 'unreachable');
    assert.equal(await outbox.flush(), 'done');
    assert.deepEqual(seen, ['c-9', 'c-9']);
  });

  test('a 502 from the proxy is "unreachable", not a refusal', async () => {
    const { outbox } = make(async () => { throw { networkError: { statusCode: 502 }, message: 'Response not successful' }; });
    await outbox.enqueue({ op: 'edit', vars: {} });
    assert.equal(await outbox.flush(), 'unreachable');
    assert.equal(outbox.getState().parked, 0);
  });

  test('a refusal parks the entry with the reason; the ones behind it are still sent', async () => {
    const sent = [];
    const { outbox, copy } = make(async (entry) => { if (entry.vars.n === 1) throw refused('Task not found'); sent.push(entry.vars.n); });
    await outbox.enqueue({ op: 'edit', vars: { n: 1 } });
    await outbox.enqueue({ op: 'edit', vars: { n: 2 } });
    assert.equal(await outbox.flush(), 'done');
    assert.deepEqual(sent, [2]);
    const state = outbox.getState();
    assert.equal(state.parked, 1);
    assert.equal(state.waiting, 0);
    assert.equal(state.entries[0].error, 'Task not found');
    // Parked survives on the device, and is not tried again by itself.
    assert.equal((await copy.outbox.all())[0].state, 'parked');
    await outbox.flush();
    assert.deepEqual(sent, [2]);
  });

  test('an ended session keeps everything and says sign-in is needed', async () => {
    const { outbox } = make(async () => { throw { networkError: { statusCode: 401 } }; });
    await outbox.enqueue({ op: 'edit', vars: {} });
    assert.equal(await outbox.flush(), 'signin');
    const state = outbox.getState();
    assert.equal(state.waiting, 1);
    assert.equal(state.parked, 0);
    assert.equal(state.needsSignIn, true);
    assert.equal(isSessionEnded({ graphQLErrors: [{ extensions: { code: 'UNAUTHENTICATED' } }] }), true);
    assert.equal(isSessionEnded(refused()), false);
  });
});

describe('local ids', () => {
  test('the server\'s id replaces the local one in every later entry, and the app is told', async () => {
    const sent = [];
    const told = [];
    const { outbox } = make(async (entry) => {
      sent.push(JSON.parse(JSON.stringify(entry.vars)));
      return entry.op === 'create' ? { ids: { 'local-1': 'srv-77' } } : undefined;
    }, { onIds: (ids) => told.push(ids) });
    await outbox.enqueue({ op: 'create', vars: { content: 'New' }, clientId: 'c1', creates: 'local-1' });
    await outbox.enqueue({ op: 'edit', vars: { id: 'local-1', patch: { parent: 'local-1', n: 2 } }, dependsOn: ['local-1'] });
    await outbox.enqueue({ op: 'order', vars: { ids: ['a', 'local-1'] }, dependsOn: ['local-1'] });
    await outbox.flush();
    assert.deepEqual(sent, [{ content: 'New' }, { id: 'srv-77', patch: { parent: 'srv-77', n: 2 } }, { ids: ['a', 'srv-77'] }]);
    assert.deepEqual(told, [{ 'local-1': 'srv-77' }]);
  });

  test('the replacement reaches the device, so a reload between the two sends still sends the real id', async () => {
    const factory = new IDBFactory();
    let n = 0;
    const first = make(async () => { n += 1; if (n === 1) return { ids: { 'local-1': 'srv-77' } }; throw down(); }, { copy: device(factory) });
    await first.outbox.enqueue({ op: 'create', vars: {}, creates: 'local-1' });
    await first.outbox.enqueue({ op: 'edit', vars: { id: 'local-1' }, dependsOn: ['local-1'], mergeKey: 'edit:local-1' });
    await first.outbox.flush();
    await first.copy.close();

    const sent = [];
    const second = make(async (entry) => { sent.push(entry); }, { copy: device(factory) });
    await second.outbox.flush();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].vars.id, 'srv-77');
    assert.deepEqual(sent[0].dependsOn, []);
    assert.equal(sent[0].mergeKey, 'edit:srv-77');
  });

  test('a parked create holds back what depends on it, and nothing else', async () => {
    const sent = [];
    const { outbox } = make(async (entry) => { if (entry.op === 'create') throw refused('Too long'); sent.push(entry.vars.id); });
    await outbox.enqueue({ op: 'create', vars: {}, creates: 'local-1' });
    await outbox.enqueue({ op: 'edit', vars: { id: 'local-1' }, dependsOn: ['local-1'] });
    await outbox.enqueue({ op: 'edit', vars: { id: 'other' } });
    await outbox.flush();
    assert.deepEqual(sent, ['other']);
    assert.equal(outbox.getState().parked, 1);
    assert.equal(outbox.getState().waiting, 1, 'the dependant waits; it is not parked and not dropped');
  });

  test('discarding a parked create takes its dependants with it; retry sends it again', async () => {
    let refuse = true;
    const sent = [];
    const { outbox } = make(async (entry) => { if (entry.op === 'create' && refuse) throw refused(); sent.push(entry.op); return entry.op === 'create' ? { ids: { L: 'S' } } : undefined; });
    const created = await outbox.enqueue({ op: 'create', vars: {}, creates: 'L' });
    await outbox.enqueue({ op: 'edit', vars: { id: 'L' }, dependsOn: ['L'] });
    await outbox.flush();
    refuse = false;
    await outbox.retry(created.seq);
    await outbox.flush();
    assert.deepEqual(sent, ['create', 'edit']);

    refuse = true;
    const again = await outbox.enqueue({ op: 'create', vars: {}, creates: 'L2' });
    await outbox.enqueue({ op: 'edit', vars: { id: 'L2' }, dependsOn: ['L2'] });
    await outbox.flush();
    const gone = await outbox.discard(again.seq);
    assert.equal(gone.length, 2);
    assert.equal(outbox.getState().entries.length, 0);
  });

  test('replaceIds leaves everything else alone', () => {
    const when = new Date(0);
    assert.deepEqual(replaceIds({ a: 'L', b: ['L', 'x', 3, null], c: { d: 'Lx' }, when }, { L: 'S' }), { a: 'S', b: ['S', 'x', 3, null], c: { d: 'Lx' }, when });
  });
});

describe('merging, tabs and versions', () => {
  test('mergeKey: the newest waiting save replaces the older one, keeping its place', async () => {
    const sent = [];
    const { outbox } = make(async (entry) => { sent.push(entry.vars.text); });
    await outbox.enqueue({ op: 'save', vars: { text: 'a' }, mergeKey: 'note:1' });
    await outbox.enqueue({ op: 'other', vars: { text: 'between' } });
    await outbox.enqueue({ op: 'save', vars: { text: 'ab' }, mergeKey: 'note:1' });
    assert.equal(outbox.getState().waiting, 2);
    await outbox.flush();
    assert.deepEqual(sent, ['ab', 'between']);
  });

  test('a save made while the previous one is in the air is sent after it, not lost', async () => {
    const sent = [];
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const { outbox } = make(async (entry) => { sent.push(entry.vars.text); if (entry.vars.text === 'a') await gate; });
    await outbox.enqueue({ op: 'save', vars: { text: 'a' }, mergeKey: 'note:1' });
    const flushing = outbox.flush();
    await new Promise((resolve) => setTimeout(resolve, 5));
    await outbox.enqueue({ op: 'save', vars: { text: 'ab' }, mergeKey: 'note:1' });
    release();
    await flushing;
    await outbox.flush();
    assert.deepEqual(sent, ['a', 'ab']);
    assert.equal(outbox.getState().waiting, 0);
  });

  test('two flushes at once make one pass: nothing is sent twice', async () => {
    let calls = 0;
    const { outbox } = make(async () => { calls += 1; await new Promise((resolve) => setTimeout(resolve, 5)); });
    await outbox.enqueue({ op: 'edit', vars: {} });
    await Promise.all([outbox.flush(), outbox.flush(), outbox.flush()]);
    assert.equal(calls, 1);
  });

  test('another tab holds the lock: this one does not send', async () => {
    let calls = 0;
    const locks = { request: (_name, _opts, fn) => Promise.resolve(fn(null)) };
    const { outbox } = make(async () => { calls += 1; }, { locks });
    await outbox.enqueue({ op: 'edit', vars: {} });
    assert.equal(await outbox.flush(), 'busy');
    assert.equal(calls, 0);
    assert.equal(outbox.getState().waiting, 1);
  });

  test('an entry written by a newer build is left alone, and so is what depends on it', async () => {
    const copy = device();
    await copy.outbox.add({ v: OUTBOX_FORMAT + 1, op: 'future', vars: {}, creates: 'F', state: 'waiting', addedAt: 1 });
    const sent = [];
    const { outbox } = make(async (entry) => { sent.push(entry.op); }, { copy });
    await outbox.enqueue({ op: 'edit', vars: { id: 'F' }, dependsOn: ['F'] });
    await outbox.enqueue({ op: 'plain', vars: {} });
    await outbox.flush();
    assert.deepEqual(sent, ['plain']);
    assert.equal((await copy.outbox.all()).length, 2);
  });

  test('a different person on the device never sees the first one\'s unsent changes', async () => {
    const factory = new IDBFactory();
    const chef = make(async () => { throw down(); }, { copy: device(factory, 'chef') });
    await chef.outbox.enqueue({ op: 'edit', vars: { secret: 1 } });
    await chef.copy.close();
    const heather = make(async () => {}, { copy: device(factory, 'heather') });
    assert.equal((await heather.outbox.ready()).waiting, 0);
  });

  test('no device store: the queue still works for as long as the page lives', async () => {
    const sent = [];
    const copy = createSavedCopy({ app: 'todogeek', userId: 'chef', factory: null });
    const { outbox } = make(async (entry) => { sent.push(entry.vars.n); }, { copy });
    await outbox.enqueue({ op: 'edit', vars: { n: 1 } });
    await outbox.enqueue({ op: 'edit', vars: { n: 2 } });
    await outbox.flush();
    assert.deepEqual(sent, [1, 2]);
    assert.equal(outbox.getState().waiting, 0);
  });
});

describe('when it sends', () => {
  test('started: the server answering again sends what is waiting; a failure schedules another try', async () => {
    let up = false;
    const sent = [];
    const timers = [];
    const { outbox, reachability } = make(async (entry) => { if (!up) throw down(); sent.push(entry.vars.n); }, {
      setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
      clearTimer: () => {},
    });
    reachability.report(false);
    outbox.start();
    await outbox.enqueue({ op: 'edit', vars: { n: 1 } });
    assert.deepEqual(sent, [], 'known to be down: no request is made for it');
    assert.equal(timers.at(-1)?.ms, 5000, 'but a try is on the clock, with nothing else to prompt it');
    assert.equal(await outbox.flush(), 'unreachable');
    assert.equal(timers.at(-1).ms, 15000);

    up = true;
    reachability.report(true);
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.deepEqual(sent, [1]);
    outbox.stop();
  });

  test('another tab holds the lock: this one tries again later instead of being stranded', async () => {
    const timers = [];
    const locks = { request: (_n, _o, fn) => Promise.resolve(fn(null)) };
    const { outbox } = make(async () => {}, { locks, setTimer: (fn, ms) => { timers.push(ms); return timers.length; }, clearTimer: () => {} });
    outbox.start();
    await outbox.enqueue({ op: 'edit', vars: {} });
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(outbox.getState().waiting, 1);
    assert.equal(timers.at(-1), 1500, 'soon, not on the back-off for a server that is down');
    outbox.stop();
  });
});

describe('two tabs on one device', () => {
  test('what another tab already sent is not sent again by this one', async () => {
    const factory = new IDBFactory();
    const sentA = [];
    const sentB = [];
    const a = make(async (entry) => { sentA.push(entry.vars.n); }, { copy: device(factory) });
    const b = make(async (entry) => { sentB.push(entry.vars.n); }, { copy: device(factory) });
    await a.outbox.enqueue({ op: 'edit', vars: { n: 1 } });
    // Tab B opened (or reloaded) while that was waiting, and adds its own.
    await b.outbox.ready();
    await b.outbox.enqueue({ op: 'edit', vars: { n: 2 } });
    await b.outbox.flush();
    await a.outbox.flush();
    assert.deepEqual([...sentA, ...sentB].sort(), [1, 2], 'each change exactly once, whoever sent it');
    assert.equal(a.outbox.getState().waiting, 0);
    assert.equal(b.outbox.getState().waiting, 0);
  });
});

describe('a change the app is sending itself (hold)', () => {
  test('is on the device while the request is out, so a reload mid-request does not lose it', async () => {
    const factory = new IDBFactory();
    const sent = [];
    const first = make(async (entry) => { sent.push(entry.vars.n); }, { copy: device(factory) });
    const entry = await first.outbox.enqueue({ op: 'edit', vars: { n: 1 }, hold: true });
    // Held: this queue does not send it while the app's own request is out.
    assert.equal(await first.outbox.flush(), 'done');
    assert.deepEqual(sent, []);
    assert.equal(first.outbox.getState().waiting, 1);
    assert.ok(entry.seq != null);
    await first.copy.close();

    // The page reloaded before the request was answered: nobody holds it now.
    const second = make(async (e) => { sent.push(e.vars.n); }, { copy: device(factory) });
    await second.outbox.flush();
    assert.deepEqual(sent, [1]);
  });

  test('settle: the server answered the app directly; the entry goes without being sent again', async () => {
    const sent = [];
    const { outbox, copy } = make(async (entry) => { sent.push(entry.vars.n); });
    const entry = await outbox.enqueue({ op: 'edit', vars: { n: 1 }, hold: true });
    await outbox.settle(entry.seq);
    await outbox.flush();
    assert.deepEqual(sent, []);
    assert.deepEqual(await copy.outbox.all(), []);
  });

  test('release: the app could not reach the server; the queue sends it in its turn', async () => {
    const sent = [];
    const { outbox } = make(async (entry) => { sent.push(entry.vars.n); });
    const entry = await outbox.enqueue({ op: 'edit', vars: { n: 1 }, hold: true });
    await outbox.enqueue({ op: 'edit', vars: { n: 2 } });
    await outbox.flush();
    assert.deepEqual(sent, [2]);
    outbox.release(entry.seq);
    await outbox.flush();
    assert.deepEqual(sent, [2, 1]);
  });
});

