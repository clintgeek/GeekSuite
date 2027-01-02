/**
 * The suite's sign-in is shared by every Geek app in the browser, and this
 * app keeps a token of its own beside it. When somebody else signs in from
 * another app, this one went on under the first person's name over the
 * second one's data. Coming back to it must notice, and start over.
 */
import 'fake-indexeddb/auto';
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, cleanup } from '@testing-library/react';

const refreshSession = vi.fn(async () => ({}));
const clearCachedUser = vi.fn();
vi.mock('@geeksuite/auth', () => ({ csrfHeaders: () => ({ 'X-CSRF-Token': 'c' }), refreshSession: () => refreshSession(), clearCachedUser: () => clearCachedUser() }));
const { gatewayUser, useSessionOwnerCheck, startOver } = await import('../sessionOwner.js');
const { openDevice, deviceUser } = await import('../device.js');

const reload = vi.fn();
const says = (id) => new Response(JSON.stringify({ data: { fitnessUserSettings: { user_id: id } } }), { status: 200 });
const signedOut = () => new Response('{}', { status: 401 });
function App({ user = 'u1' }) { useSessionOwnerCheck(user, { reload }); return null; }
const open = async (props) => { await act(async () => { render(<App {...props} />); }); };
const comeBack = () => act(async () => { document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('focus')); });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 9, 16, 9));
  vi.stubGlobal('fetch', vi.fn(async () => says('u1')));
  localStorage.setItem('geek_token', 'hers');
  localStorage.setItem('geek_refresh_token', 'hers');
  sessionStorage.clear();
  openDevice('u1');
});
afterEach(() => { cleanup(); openDevice(null); vi.useRealTimers(); vi.unstubAllGlobals(); vi.clearAllMocks(); localStorage.clear(); });

describe('whose session the gateway has', () => {
  it('asks the way a write is sent: with the cookies, and the stored token', async () => {
    expect(await gatewayUser()).toBe('u1');
    const [url, options] = fetch.mock.calls[0];
    expect(url).toBe('/graphql');
    expect(options).toMatchObject({ method: 'POST', credentials: 'include', headers: { Authorization: 'Bearer hers', 'X-CSRF-Token': 'c' } });
  });

  it('a token that ran out is renewed once; a session that is over is nobody', async () => {
    fetch.mockImplementationOnce(async () => signedOut());
    expect(await gatewayUser()).toBe('u1');
    expect(refreshSession).toHaveBeenCalledTimes(1);
    fetch.mockImplementation(async () => signedOut());
    expect(await gatewayUser()).toBeNull();
  });

  it('no usable answer is not an answer', async () => {
    for (const bad of [async () => { throw new TypeError('Failed to fetch'); }, async () => new Response('<html>', { status: 200 }), async () => new Response('{"data":{}}', { status: 200 }), async () => new Response('{}', { status: 502 })]) {
      fetch.mockImplementationOnce(bad);
      await expect(gatewayUser()).rejects.toThrow();
    }
  });
});

describe('opening the app and coming back to it', () => {
  it('the same person: one question each time, and nothing happens', async () => {
    await open();
    expect(fetch).toHaveBeenCalledTimes(1);
    vi.setSystemTime(new Date(2026, 9, 16, 10));
    await comeBack();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(reload).not.toHaveBeenCalled();
    expect(localStorage.getItem('geek_token')).toBe('hers');
  });

  it('somebody else by now: the old name, token and store are put away and the page starts over, once', async () => {
    await open();
    vi.setSystemTime(new Date(2026, 9, 16, 10));
    fetch.mockImplementation(async () => says('u2'));
    await comeBack();
    expect(localStorage.getItem('geek_token')).toBeNull();
    expect(localStorage.getItem('geek_refresh_token')).toBeNull();
    expect(clearCachedUser).toHaveBeenCalled();
    expect(deviceUser()).toBeNull();
    expect(reload).toHaveBeenCalledTimes(1);
    // If starting over did not settle it, it must not go round and round.
    expect(startOver({ reload })).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('nobody signed in, or no signal: left to the app’s own sign-in handling', async () => {
    fetch.mockImplementation(async () => signedOut());
    await open();
    vi.setSystemTime(new Date(2026, 9, 16, 10));
    fetch.mockImplementation(async () => { throw new TypeError('Failed to fetch'); });
    await comeBack();
    expect(reload).not.toHaveBeenCalled();
    expect(deviceUser()).toBe('u1');
  });

  it('asks nothing while nobody is signed in here', async () => {
    await open({ user: null });
    await comeBack();
    expect(fetch).not.toHaveBeenCalled();
  });
});
