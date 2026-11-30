// The session gate (OFFLINE_PLAN A1): an unreachable server is not "signed
// out". The last known user keeps the day page; only a device that knows
// nobody sees the splash, and it says why.
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('@geeksuite/auth', async (importOriginal) => ({
  ...(await importOriginal()),
  getMe: vi.fn(),
  loginRedirect: vi.fn(),
  logout: vi.fn(),
  onLogout: vi.fn(() => () => {}),
  startRefreshTimer: vi.fn(),
  stopRefreshTimer: vi.fn(),
}));

const bootstrap = vi.fn(() => Promise.resolve());
const reset = vi.fn();
vi.mock('@geeksuite/user', () => ({ useUser: () => ({ bootstrap, reset }) }));

vi.mock('../pages/DayPage.jsx', () => ({ default: () => <div>the day page</div> }));
vi.mock('../pages/WeekPage.jsx', () => ({ default: () => <div>the week page</div> }));
vi.mock('../components/BackgroundReader.jsx', () => ({ default: () => null }));

import App from '../App.jsx';
import { getMe, startRefreshTimer, USER_CACHE_KEY } from '@geeksuite/auth';
import { renderDay } from './helpers.jsx';

const unreachable = () => Object.assign(new Error('Failed to load session'), { status: 502 });
const open = () => renderDay(<MemoryRouter><App /></MemoryRouter>);

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
});
afterEach(() => cleanup());

describe('GeekDay session gate', () => {
  it('server unreachable, known user: the day page opens', async () => {
    localStorage.setItem(USER_CACHE_KEY, JSON.stringify({ id: 'chef' }));
    getMe.mockRejectedValue(unreachable());

    open();

    expect(await screen.findByText('the day page')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /sign in/i })).not.toBeInTheDocument();
    expect(startRefreshTimer).toHaveBeenCalledTimes(1);
  });

  it('known user: the day page opens before /api/me answers', async () => {
    localStorage.setItem(USER_CACHE_KEY, JSON.stringify({ id: 'chef' }));
    getMe.mockImplementation(() => new Promise(() => {}));

    open();

    expect(await screen.findByText('the day page')).toBeInTheDocument();
  });

  it('server unreachable, nobody known: the splash, saying it cannot reach GeekDay', async () => {
    getMe.mockRejectedValue(unreachable());

    open();

    expect(await screen.findByText(/Can’t reach GeekDay right now/)).toBeInTheDocument();
    expect(screen.queryByText('the day page')).not.toBeInTheDocument();
  });

  it('a session that is over signs out, even with a cached user', async () => {
    localStorage.setItem(USER_CACHE_KEY, JSON.stringify({ id: 'chef' }));
    getMe.mockResolvedValue(null);

    open();

    await waitFor(() => expect(screen.queryByText('the day page')).not.toBeInTheDocument());
    expect(localStorage.getItem(USER_CACHE_KEY)).toBeNull();
  });

  it('signed in normally: the profile is loaded once', async () => {
    localStorage.setItem(USER_CACHE_KEY, JSON.stringify({ id: 'chef' }));
    getMe.mockResolvedValue({ id: 'chef', name: 'Chef' });

    open();

    expect(await screen.findByText('the day page')).toBeInTheDocument();
    await waitFor(() => expect(getMe).toHaveBeenCalled());
    expect(bootstrap).toHaveBeenCalledTimes(1);
  });
});
