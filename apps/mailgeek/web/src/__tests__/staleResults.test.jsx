// T2 wiring: a slow search that finishes after a newer one must not replace
// the newer results on screen, and the older request is aborted.
import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';

const pending = [];
vi.mock('../api.js', () => ({
  api: {}, getSendSetup: vi.fn(async () => { throw Object.assign(new Error('off'), { response: { status: 503 } }); }),
  listFolders: vi.fn(async () => [{ path: 'INBOX', name: 'INBOX' }]),
  listMessages: vi.fn(async () => ({ total: 0, messages: [] })),
  getMessage: vi.fn(),
  setSeen: vi.fn(async () => {}),
  searchMessages: vi.fn((folder, q, signal) => new Promise((resolve) => { pending.push({ q, signal, resolve }); })),
  getPushKey: vi.fn(), listPushDevices: vi.fn(async () => []), addPushDevice: vi.fn(), removePushDevice: vi.fn(), sendTestPush: vi.fn(),
}));
vi.mock('@geeksuite/auth', () => ({
  SecondFactorGate: ({ children }) => children,
  getMe: vi.fn(), loginRedirect: vi.fn(), startRefreshTimer: vi.fn(), stopRefreshTimer: vi.fn(),
  setupAxiosInterceptors: vi.fn(),
}));

const { Inbox } = await import('../App.jsx');

const hit = (uid, subject) => ({ uid, subject, from: [{ name: 'Ann', address: 'ann@x' }], date: '2026-12-24T10:00:00Z', seen: true });

it('an older search that lands late does not overwrite the newer results', async () => {
  // A wide screen: the search field is in the bar there. On a phone it is behind the bar's search toggle (SUITE_FIT_SPEC §3).
  globalThis.setViewportWidth(1280);
  render(<Inbox user={{ id: 'u' }} />);
  const box = screen.getByLabelText('Search this folder');
  const search = async (q) => {
    fireEvent.change(box, { target: { value: q } });
    await act(async () => { fireEvent.submit(box.closest('form')); });
  };
  await search('alpha');
  await search('beta');
  expect(pending.map((p) => p.q)).toEqual(['alpha', 'beta']);
  expect(pending[0].signal.aborted).toBe(true);

  await act(async () => { pending[1].resolve({ query: 'beta', total: 1, truncated: false, messages: [hit(2, 'Beta result')] }); });
  expect(await screen.findByText('Beta result')).toBeTruthy();

  await act(async () => { pending[0].resolve({ query: 'alpha', total: 1, truncated: false, messages: [hit(1, 'Alpha result')] }); });
  expect(screen.queryByText('Alpha result')).toBeNull();
  expect(screen.getByText('Beta result')).toBeTruthy();
});
