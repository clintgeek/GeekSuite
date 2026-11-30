import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { createReachability, isUnreachable } from '../reachability.js';

describe('createReachability', () => {
  test('unknown until a request finishes', () => {
    assert.equal(createReachability().get(), null);
  });

  test('listeners hear changes, not repeats', () => {
    const r = createReachability({ now: () => 42 });
    const heard = [];
    r.subscribe((v) => heard.push(v));
    r.report(true);
    r.report(true);
    r.report(false);
    r.report(false);
    r.report(true);
    assert.deepEqual(heard, [true, false, true]);
    assert.equal(r.changedAt(), 42);
  });

  test('unsubscribe stops the listener; a throwing listener does not stop the others', () => {
    const r = createReachability();
    const heard = [];
    r.subscribe(() => { throw new Error('boom'); });
    const off = r.subscribe((v) => heard.push(v));
    r.report(false);
    off();
    r.report(true);
    assert.deepEqual(heard, [false]);
    assert.equal(r.get(), true);
  });
});

describe('isUnreachable', () => {
  test('no response at all', () => {
    assert.equal(isUnreachable(new TypeError('Failed to fetch')), true);
  });
  test('a timeout', () => {
    assert.equal(isUnreachable(Object.assign(new Error('timed out'), { name: 'TimeoutError', timeout: true })), true);
  });
  test('a proxy answering for a server that is not there', () => {
    for (const statusCode of [502, 503, 504]) assert.equal(isUnreachable({ statusCode }), true, String(statusCode));
  });
  test('the server answered, whatever it said', () => {
    for (const statusCode of [400, 401, 403, 404, 409, 500]) assert.equal(isUnreachable({ statusCode }), false, String(statusCode));
  });
  test('axios and fetch shapes', () => {
    assert.equal(isUnreachable({ response: { status: 503 } }), true);
    assert.equal(isUnreachable({ response: { status: 401 } }), false);
    assert.equal(isUnreachable({ status: 504 }), true);
  });
  test('nothing went wrong', () => {
    assert.equal(isUnreachable(null), false);
  });
});
