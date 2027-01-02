/**
 * The parts of offline that sit around Today: whose phone it is, signing out
 * with food waiting, searching the saved lists, and what plainly needs a
 * connection.
 */
import 'fake-indexeddb/auto';
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, act, fireEvent, cleanup } from '@testing-library/react';
import { GeekToastProvider } from '@geeksuite/ui';
import { MemoryRouter } from 'react-router-dom';

let auth = {};
vi.mock('@geeksuite/auth', () => ({ getMe: vi.fn(async () => ({ id: 'u1' })), loginRedirect: vi.fn(), useAuth: () => auth, csrfHeaders: () => ({}) }));
const suggest = vi.fn();
const search = vi.fn();
vi.mock('../../services/foodService', () => ({ foodService: { suggest: (...a) => suggest(...a), search: (...a) => search(...a), getFavorites: vi.fn(async () => [{ id: 'fig', name: 'Fig bar' }]), describe: vi.fn() } }));
const MEAL = { id: 'm1', name: 'Usual egg breakfast', food_items: [{ servings: 1, food_item_id: { id: 'egg', name: 'Egg', nutrition: { calories_per_serving: 72 } } }] };
const get = vi.fn(async (path) => ({ data: path.startsWith('/meals') ? [MEAL] : [{ id: 'l1', log_date: '2026-10-15', meal_type: 'lunch', servings: 2, food_item_id: { id: 'egg', name: 'Egg' }, nutrition: { calories_per_serving: 72 } }] }));
vi.mock('../../services/apiService.js', () => ({ apiService: { get: (...a) => get(...a) } }));
const getFoodByBarcode = vi.fn();
vi.mock('../../services/fitnessGeekService', () => ({ fitnessGeekService: { getFoodByBarcode: (...a) => getFoodByBarcode(...a), addFoodToLog: vi.fn() } }));

const { device, deviceUser, openDevice, forgetDevice, recall } = await import('../device.js');
const { default: DeviceOwner } = await import('../DeviceOwner.jsx');
const { warmLists } = await import('../warmLists.js');
const { maySignOut } = await import('../signOut.js');
const { reach } = await import('../unreachable.js');
const queue = await import('../foodQueue.js');
const { default: UnifiedFoodSearch } = await import('../../components/FoodSearch/UnifiedFoodSearch.jsx');
const { default: BarcodeScanner } = await import('../../components/BarcodeScanner/BarcodeScanner.jsx');
const { OFFLINE_MESSAGE } = await import('../../utils/errorMessage.js');

const setOnline = (on) => Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => on });
const dead = () => Promise.reject(Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' }));
const cut = () => { setOnline(false); reach.report(false); suggest.mockImplementation(dead); search.mockImplementation(dead); };
const keepOne = () => queue.logOrKeep({ op: 'addFood', clientId: 'c1', vars: { food_item: { id: 'egg' }, meal_type: 'lunch', servings: 1, log_date: '2026-10-16' }, show: { date: '2026-10-16', mealType: 'lunch', servings: 1, item: { id: 'egg', name: 'Egg' } } });

beforeEach(() => { setOnline(true); reach.report(true); openDevice(null); });
afterEach(async () => { cleanup(); openDevice('u1'); await forgetDevice(); vi.clearAllMocks(); });

describe('whose phone it is', () => {
  it('opens for the person signed in, stays through a server it cannot reach, and closes at a real sign-out', () => {
    auth = { user: null, loading: true, isAuthenticated: false };
    const { rerender } = render(<DeviceOwner />);
    expect(device()).toBeNull();
    auth = { user: { id: 'u1' }, loading: false, isAuthenticated: true };
    rerender(<DeviceOwner a />);
    expect(deviceUser()).toBe('u1');
    auth = { user: null, loading: false, isAuthenticated: false, connectionProblem: true };
    rerender(<DeviceOwner b />);
    expect(deviceUser()).toBe('u1');
    auth = { user: null, loading: false, isAuthenticated: false, connectionProblem: false };
    rerender(<DeviceOwner c />);
    expect(device()).toBeNull();
  });
});

describe('signing out with food waiting', () => {
  const out = () => new Response(JSON.stringify({ code: 'LOGOUT_SUCCESS' }), { status: 200, headers: { 'content-type': 'application/json' } });
  const STILL_IN = 'Couldn’t sign out: no connection. You’re still signed in.';
  let ask;
  let say;
  beforeEach(async () => {
    vi.stubGlobal('fetch', vi.fn(async () => out()));
    ask = vi.spyOn(window, 'confirm').mockReturnValue(true);
    say = vi.spyOn(window, 'alert').mockImplementation(() => {});
    openDevice('u1');
    await waitFor(() => expect(queue.getView().ready).toBe(true));
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); ask.mockRestore(); say.mockRestore(); });

  it('asks first, and clears the phone only when told to', async () => {
    cut();
    await keepOne();
    ask.mockReturnValue(false);
    expect(await maySignOut()).toBe(false);
    expect(ask).toHaveBeenCalledWith('1 food entry hasn’t been sent yet. Signing out now loses it. Sign out anyway?');
    expect(fetch).not.toHaveBeenCalled();
    expect(queue.waitingCount()).toBe(1);
    ask.mockReturnValue(true);
    expect(await maySignOut()).toBe(true);
    expect(fetch).toHaveBeenCalledWith('/api/auth/logout', expect.objectContaining({ method: 'POST', credentials: 'include' }));
    expect(device()).toBeNull();
    openDevice('u1');
    await waitFor(() => expect(queue.getView().ready).toBe(true));
    expect(queue.waitingCount()).toBe(0);
    ask.mockClear();
    expect(await maySignOut()).toBe(true);
    expect(ask).not.toHaveBeenCalled();
    expect(say).not.toHaveBeenCalled();
  });

  // Only the server can take the sign-in cookies away. Saying "signed out"
  // without it left the next person online in this person's account.
  it.each([
    ['no signal', async () => { throw new TypeError('Failed to fetch'); }],
    ['a server that is not there', async () => new Response('{}', { status: 502 })],
    ['a shop’s sign-in page', async () => new Response('<html></html>', { status: 200, headers: { 'content-type': 'text/html' } })],
  ])('%s: still signed in, said plainly, and nothing is lost', async (_, answer) => {
    cut();
    await keepOne();
    fetch.mockImplementation(answer);
    expect(await maySignOut()).toBe(false);
    expect(say).toHaveBeenCalledWith(STILL_IN);
    expect(deviceUser()).toBe('u1');
    expect(queue.waitingCount()).toBe(1);
  });

  it('a server that never answers is given 8 seconds, and a second tap meanwhile is the same sign-out', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    fetch.mockImplementation(() => new Promise(() => {}));
    const both = Promise.all([maySignOut(), maySignOut()]);
    await vi.advanceTimersByTimeAsync(8000);
    expect(await both).toEqual([false, false]);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(say).toHaveBeenCalledTimes(1);
    expect(deviceUser()).toBe('u1');
  });
});

describe('the lists are on the phone before they are needed', () => {
  it('Today fetches the ones that are missing, and not the ones that are fresh', async () => {
    await warmLists('2026-10-16');
    expect(get).not.toHaveBeenCalled();
    openDevice('u1');
    await warmLists('2026-10-16');
    await waitFor(async () => expect((await recall('list:recent'))?.value.meals).toHaveLength(1));
    expect((await recall('list:favorites')).value).toHaveLength(1);
    get.mockClear();
    await warmLists('2026-10-16');
    expect(get).not.toHaveBeenCalled();
  });

  it('typing a name with no signal finds her own foods and saved meals', async () => {
    openDevice('u1');
    await warmLists('2026-10-16');
    await waitFor(async () => expect(await recall('list:recent')).toBeTruthy());
    cut();
    const onPick = vi.fn();
    render(<MemoryRouter><UnifiedFoodSearch query="egg" onPick={onPick} /></MemoryRouter>);
    fireEvent.click(await screen.findByText('Usual egg breakfast'));
    expect(onPick.mock.calls[0][0]).toMatchObject({ type: 'meal', id: 'm1', food_items: MEAL.food_items });
    fireEvent.click(screen.getByText('Egg'));
    expect(onPick.mock.calls[1][0]).toMatchObject({ id: 'egg', nutrition: { calories_per_serving: 72 } });
    expect(screen.queryByText('Fig bar')).toBeNull();
    expect(await screen.findByText(/No signal, so this is only what’s saved on this phone/)).toBeInTheDocument();
    expect(screen.queryByText(OFFLINE_MESSAGE)).toBeNull();
  });
});

describe('what needs a connection says so', () => {
  it('the barcode scanner, before anything is scanned', () => {
    cut();
    render(<GeekToastProvider><BarcodeScanner open onClose={vi.fn()} onBarcodeScanned={vi.fn()} /></GeekToastProvider>);
    expect(screen.getByTestId('scanner-offline')).toHaveTextContent('No signal. Looking up a barcode needs a connection. Type what you ate instead and I’ll keep it.');
    cleanup();
    setOnline(true); act(() => reach.report(true));
    render(<GeekToastProvider><BarcodeScanner open onClose={vi.fn()} onBarcodeScanned={vi.fn()} /></GeekToastProvider>);
    expect(screen.queryByTestId('scanner-offline')).toBeNull();
  });
});
