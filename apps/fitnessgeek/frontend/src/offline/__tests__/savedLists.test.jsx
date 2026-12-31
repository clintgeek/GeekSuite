/**
 * The add sheet's lists are on the phone: a cold start with no signal still
 * has the Again chips, "Same as yesterday's", saved meals and favorites.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';

const get = vi.fn();
const getFavorites = vi.fn();
vi.mock('../../services/apiService.js', () => ({ apiService: { get: (...a) => get(...a) } }));
vi.mock('../../services/foodService.js', () => ({ foodService: { getFavorites: (...a) => getFavorites(...a) } }));

const { openDevice, forgetDevice, recall } = await import('../device.js');
const { reach } = await import('../unreachable.js');
const { saveDay } = await import('../savedDay.js');
const { useRecentLogs, forgetRecentLogs } = await import('../../hooks/useRecentLogs.js');
const { useFavoriteFoods, forgetFavorites } = await import('../../components/FoodSearch/useFavoriteFoods.js');
const { RECENT_KEY, FAVORITES_KEY } = await import('../listKeys.js');

const TODAY = '2026-10-14';
const YESTERDAY = '2026-10-13';
const log = (id, day, name = 'Egg', meal = 'breakfast') => ({ id, log_date: day, meal_type: meal, servings: 1, food_item_id: { id: `f-${name}`, name }, nutrition: { calories_per_serving: 72 } });
const down = () => Promise.reject(Object.assign(new Error('x'), { networkError: new TypeError('Failed to fetch') }));
const kept = (key) => waitFor(async () => expect(await recall(key)).toBeTruthy());

const coldStart = async (user = 'u1') => { openDevice(null); forgetRecentLogs(); forgetFavorites(); openDevice(user); };

beforeEach(() => {
  reach.report(true);
  openDevice('u1');
  get.mockImplementation((url) => Promise.resolve({ data: url === '/meals' ? [{ id: 'm1', name: 'Usual' }] : [log('a', YESTERDAY)] }));
  getFavorites.mockResolvedValue([{ id: 'f9', name: 'Skyr' }]);
});
afterEach(async () => {
  for (const user of ['u1', 'u2']) { openDevice(user); await forgetDevice(); }
  forgetRecentLogs();
  forgetFavorites();
  vi.clearAllMocks();
});

describe('recent foods and saved meals', () => {
  it('open from the phone after a cold start with no network', async () => {
    const first = renderHook(() => useRecentLogs(TODAY));
    await waitFor(() => expect(first.result.current.logs).toHaveLength(1));
    await kept(RECENT_KEY);
    first.unmount();

    await coldStart();
    get.mockImplementation(down);
    const { result } = renderHook(() => useRecentLogs(TODAY));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.logs.map((l) => l.id)).toEqual(['a']);
    expect(result.current.meals.map((m) => m.name)).toEqual(['Usual']);
  });

  it('a request that hangs does not hold the saved list back, and the server’s list replaces it', async () => {
    renderHook(() => useRecentLogs(TODAY));
    await kept(RECENT_KEY);
    await coldStart();
    reach.report(false);
    let answer;
    get.mockImplementation((url) => (url === '/meals' ? Promise.resolve({ data: [] }) : new Promise((r) => { answer = r; })));
    const { result } = renderHook(() => useRecentLogs(TODAY));
    await waitFor(() => expect(result.current.logs.map((l) => l.id)).toEqual(['a']));
    await act(async () => answer({ data: [log('b', TODAY)] }));
    await waitFor(() => expect(result.current.logs.map((l) => l.id)).toEqual(['b']));
  });

  it('knows a dinner that was logged after the list was read, from the saved day', async () => {
    renderHook(() => useRecentLogs(TODAY));
    await kept(RECENT_KEY);
    await new Promise((r) => { setTimeout(r, 5); });
    await saveDay(YESTERDAY, { logs: [log('a', YESTERDAY), log('late', YESTERDAY, 'Ribeye', 'dinner')] });
    await coldStart();
    get.mockImplementation(down);
    const { result } = renderHook(() => useRecentLogs(TODAY));
    await waitFor(() => expect(result.current.logs.map((l) => l.id)).toEqual(['a', 'late']));
  });

  it('half an answer is not saved over a whole list', async () => {
    renderHook(() => useRecentLogs(TODAY));
    await kept(RECENT_KEY);
    await coldStart();
    get.mockImplementation((url) => (url === '/meals' ? down() : Promise.resolve({ data: [] })));
    const { result } = renderHook(() => useRecentLogs(TODAY));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.meals).toHaveLength(1);
    expect((await recall(RECENT_KEY)).value.logs).toHaveLength(1);
  });

  it('backfilling an older day does not replace the newer list', async () => {
    renderHook(() => useRecentLogs(TODAY));
    await kept(RECENT_KEY);
    get.mockResolvedValue({ data: [] });
    const { result } = renderHook(() => useRecentLogs('2026-10-01'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    await new Promise((r) => { setTimeout(r, 20); });
    expect((await recall(RECENT_KEY)).value.date).toBe(TODAY);
  });
});

describe('favorites', () => {
  it('open from the phone after a cold start with no network', async () => {
    renderHook(() => useFavoriteFoods());
    await kept(FAVORITES_KEY);
    await coldStart();
    getFavorites.mockImplementation(down);
    const { result } = renderHook(() => useFavoriteFoods());
    await waitFor(() => expect(result.current.map((f) => f.name)).toEqual(['Skyr']));
  });
});

describe('whose lists they are', () => {
  it('the other person on this phone sees none of them, and they are there when the first comes back', async () => {
    renderHook(() => useRecentLogs(TODAY));
    await kept(RECENT_KEY);
    await coldStart('u2');
    expect(await recall(RECENT_KEY)).toBeNull();
    await coldStart('u1');
    expect(await recall(RECENT_KEY)).toBeTruthy();
  });

  it('signing out on purpose removes them', async () => {
    renderHook(() => useRecentLogs(TODAY));
    await kept(RECENT_KEY);
    await forgetDevice();
    openDevice('u1');
    expect(await recall(RECENT_KEY)).toBeNull();
  });
});
