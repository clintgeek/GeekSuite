/**
 * reachabilityLink.test.js — the shared client reports whether the gateway
 * answers (DOCS/OFFLINE_PLAN.md §3.1). The apps draw "can't reach the
 * server" from this, not from navigator.onLine.
 */
import { describe, it, expect } from 'vitest';
import { ApolloLink, Observable, execute, gql } from '@apollo/client/core';
import { createReachability } from '@geeksuite/offline';

import { reachabilityLink, TimeoutError } from '../index.js';

const QUERY = gql`query Ping { ping }`;

const answering = (result) => new ApolloLink(() => new Observable((observer) => {
  observer.next(result);
  observer.complete();
}));
const failing = (error) => new ApolloLink(() => new Observable((observer) => observer.error(error)));

function run(link) {
  return new Promise((resolve) => {
    execute(link, { query: QUERY }).subscribe({ next: resolve, error: resolve });
  });
}

async function outcome(terminating) {
  const signal = createReachability();
  await run(reachabilityLink(signal).concat(terminating));
  return signal.get();
}

describe('reachabilityLink', () => {
  it('an answer means reachable', async () => {
    expect(await outcome(answering({ data: { ping: 'pong' } }))).toBe(true);
  });

  it('a GraphQL error is still an answer', async () => {
    expect(await outcome(answering({ errors: [{ message: 'Task not found' }] }))).toBe(true);
  });

  it('fetch throwing (server off, no signal) means unreachable', async () => {
    expect(await outcome(failing(new TypeError('Failed to fetch')))).toBe(false);
  });

  it('a timeout means unreachable', async () => {
    expect(await outcome(failing(new TimeoutError(15000)))).toBe(false);
  });

  it('nginx answering for a restarting container (502/503/504) means unreachable', async () => {
    for (const statusCode of [502, 503, 504]) {
      expect(await outcome(failing(Object.assign(new Error('bad gateway'), { statusCode })))).toBe(false);
    }
  });

  it('a 401 or a 400 proves the server is there', async () => {
    for (const statusCode of [400, 401, 403, 500]) {
      expect(await outcome(failing(Object.assign(new Error('refused'), { statusCode })))).toBe(true);
    }
  });

  it('a request the page cancelled says nothing', async () => {
    expect(await outcome(failing(Object.assign(new Error('aborted'), { name: 'AbortError' })))).toBe(null);
  });

  it('passes results and errors through untouched', async () => {
    const signal = createReachability();
    const result = { data: { ping: 'pong' } };
    expect(await run(reachabilityLink(signal).concat(answering(result)))).toEqual(result);
    const err = new TypeError('Failed to fetch');
    expect(await run(reachabilityLink(signal).concat(failing(err)))).toBe(err);
  });

  it('comes back when a later request is answered', async () => {
    const signal = createReachability();
    await run(reachabilityLink(signal).concat(failing(new TypeError('Failed to fetch'))));
    expect(signal.get()).toBe(false);
    await run(reachabilityLink(signal).concat(answering({ data: { ping: 'pong' } })));
    expect(signal.get()).toBe(true);
  });
});
