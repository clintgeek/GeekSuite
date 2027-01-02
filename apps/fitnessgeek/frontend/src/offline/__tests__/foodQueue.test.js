/**
 * Food logged with no signal: kept, frozen as it was at the tap, sent once,
 * and never as somebody else. The outbox's own rules are tested in
 * packages/offline; these are FitnessGeek's.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { waitFor } from '@testing-library/react';

const addFoodToLog = vi.fn();
const addMealToLog = vi.fn();
const updateFoodLog = vi.fn();
const deleteFoodLog = vi.fn();
const describe_ = vi.fn();
const getMe = vi.fn();
vi.mock('../../services/fitnessGeekService.js', () => ({ fitnessGeekService: {
  addFoodToLog: (...a) => addFoodToLog(...a), addMealToLog: (...a) => addMealToLog(...a), copyMeal: vi.fn(),
  updateFoodLog: (...a) => updateFoodLog(...a), deleteFoodLog: (...a) => deleteFoodLog(...a), getFoodLogEntry: vi.fn(async () => null),
} }));
vi.mock('../../services/foodService.js', () => ({ foodService: { describe: (...a) => describe_(...a) } }));
vi.mock('@geeksuite/auth', () => ({ getMe: (...a) => getMe(...a) }));
// Whose session a write would go in under; unless a test says otherwise, the one /api/me names.
const gatewayUser = vi.fn();
vi.mock('../sessionOwner.js', () => ({ gatewayUser: () => gatewayUser() }));

const { openDevice, forgetDevice, device } = await import('../device.js');
const { reach, notOurAnswer } = await import('../unreachable.js');
const queue = await import('../foodQueue.js');
const { logOrKeep, getView, dropWaiting, changeWaiting, putBackWaiting, waitingEntry, sendNow, waitingCount, dismissNotice, onFoodSent, forgetSent } = queue;

const DAY = '2026-10-14';
const EGG = { id: 'egg', name: 'Egg', nutrition: { calories_per_serving: 72, protein_grams: 6 } };
const down = () => Promise.reject(Object.assign(new Error('x'), { networkError: new TypeError('Failed to fetch') }));
const refused = (message, code) => Promise.reject(Object.assign(new Error(message), { graphQLErrors: [{ message, extensions: { code } }] }));
const landed = (id, input) => ({ success: true, data: { id, meal_type: input.meal_type, servings: input.servings } });
const setOnline = (on) => Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => on });
const goOffline = () => { setOnline(false); reach.report(false); };
const goOnline = async () => { setOnline(true); reach.report(true); await sendNow(); };
/** The app killed and opened again, by the same person or another. */
const reopen = async (user = 'u1') => { openDevice(null); getView(); openDevice(user); getView(); await waitFor(() => expect(getView().ready).toBe(true)); };

const egg = (clientId = 'c1', over = {}) => ({
  op: 'addFood', clientId,
  vars: { food_item: EGG, meal_type: 'dinner', servings: 1, log_date: DAY, nutrition: EGG.nutrition, ...over },
  show: { date: DAY, mealType: 'dinner', servings: 1, item: EGG },
});
const words = (clientId = 'd1') => ({
  op: 'describe', clientId, vars: { text: 'a bowl of soup', date: DAY, hour: 23, mealType: 'dinner' },
  show: { date: DAY, mealType: 'dinner', words: 'a bowl of soup' },
});
const seen = () => getView().entries.flatMap((e) => e.rows).map((r) => `${r.food_item_id.name} ×${r.servings}`);

beforeEach(async () => {
  getMe.mockResolvedValue({ id: 'u1' });
  gatewayUser.mockImplementation(async () => (await getMe())?.id ?? null);
  addFoodToLog.mockImplementation(async (input) => landed('s1', input));
  deleteFoodLog.mockResolvedValue({ success: true });
  updateFoodLog.mockResolvedValue({ success: true });
  await reopen();
  goOffline();
});
afterEach(async () => {
  for (const user of ['u1', 'u2']) { openDevice(user); await forgetDevice(); }
  vi.clearAllMocks();
});

describe('kept on the phone', () => {
  it('with no signal nothing is sent, and the entry is drawn with its own numbers', async () => {
    const out = await logOrKeep(egg());
    expect(out).toEqual({ queued: true, ids: ['waiting_c1'] });
    expect(addFoodToLog).not.toHaveBeenCalled();
    const [row] = getView().entries[0].rows;
    expect(row).toMatchObject({ id: 'waiting_c1', waiting: true, log_date: DAY, meal_type: 'dinner', servings: 1, nutrition: { calories_per_serving: 72 } });
  });

  it('described words wait with no calories, not zero', async () => {
    await logOrKeep(words());
    expect(getView().entries[0].rows[0]).toMatchObject({ described: true, nutrition: null, food_item_id: { name: 'a bowl of soup' } });
  });

  it('a saved meal waits as its foods, together', async () => {
    const meal = { id: 'm1', name: 'Usual', food_items: [{ servings: 2, food_item_id: EGG }, { servings: 1, food_item_id: { id: 't', name: 'Toast', nutrition: { calories_per_serving: 100 } } }] };
    await logOrKeep({ op: 'logMeal', clientId: 'm', vars: { mealId: 'm1', date: DAY, mealType: 'dinner', portion: 0.5 }, show: { date: DAY, mealType: 'dinner', servings: 0.5, item: meal } });
    expect(seen()).toEqual(['Egg ×1', 'Toast ×0.5']);
    expect(new Set(getView().entries[0].rows.map((r) => r.meal_log_id))).toEqual(new Set(['waiting_m']));
  });

  it('survives the app being killed', async () => {
    await logOrKeep(egg());
    await reopen();
    expect(seen()).toEqual(['Egg ×1']);
  });
});

describe('sent once, as it was tapped', () => {
  it('goes when the signal is back, under the id it was given at the tap', async () => {
    await logOrKeep(egg());
    await logOrKeep(words());
    describe_.mockResolvedValue({ logged: [{ logId: 'd9', name: 'Soup', mealType: 'dinner' }], logIds: ['d9'], skipped: [] });
    const sent = vi.fn();
    const off = onFoodSent(sent);
    await goOnline();
    expect(addFoodToLog).toHaveBeenCalledTimes(1);
    expect(addFoodToLog.mock.calls[0][0]).toMatchObject({ log_date: DAY, meal_type: 'dinner' });
    expect(addFoodToLog.mock.calls[0][1]).toMatchObject({ clientId: 'c1' });
    expect(describe_).toHaveBeenCalledTimes(1);
    expect(describe_).toHaveBeenCalledWith('a bowl of soup', expect.objectContaining({ date: DAY, hour: 23, mealType: 'dinner', idempotencyKey: 'd1' }));
    expect(sent).toHaveBeenCalledTimes(1);
    await sendNow();
    await reopen();
    await sendNow();
    expect(addFoodToLog).toHaveBeenCalledTimes(1);
    expect(describe_).toHaveBeenCalledTimes(1);
    off();
  });

  it('stays drawn until a read that began after it was sent', async () => {
    await logOrKeep(egg());
    const before = Date.now() - 1;
    await goOnline();
    forgetSent(before);
    expect(seen()).toEqual(['Egg ×1']);
    forgetSent(Date.now());
    expect(seen()).toEqual([]);
  });

  it('a lost answer: the same id goes again', async () => {
    await logOrKeep(egg());
    addFoodToLog.mockImplementationOnce(down);
    await goOnline();
    expect(waitingCount()).toBe(1);
    await goOnline();
    expect(addFoodToLog.mock.calls.map(([, o]) => o.clientId)).toEqual(['c1', 'c1']);
    expect(waitingCount()).toBe(0);
  });

  it('an answered entry is not sent again even when taking it off the list failed', async () => {
    await logOrKeep(egg());
    const remove = vi.spyOn(device().outbox, 'remove').mockResolvedValue(false);
    await goOnline();
    remove.mockRestore();
    await reopen();
    expect(seen()).toEqual([]);
    await sendNow();
    expect(addFoodToLog).toHaveBeenCalledTimes(1);
  });

  it('a Wi-Fi sign-in page is not an answer: the entry stays', async () => {
    await logOrKeep(words());
    describe_.mockImplementation(() => Promise.reject(notOurAnswer()));
    await goOnline();
    expect(seen()).toEqual(['a bowl of soup ×1']);
    expect(getView().notices).toEqual([]);
  });
});

describe('with a signal', () => {
  beforeEach(() => { setOnline(true); reach.report(true); });

  it('goes straight out, with its id, and nothing waits', async () => {
    const out = await logOrKeep(egg());
    expect(out).toMatchObject({ queued: false, ids: ['s1'] });
    expect(addFoodToLog.mock.calls[0][1]).toMatchObject({ clientId: 'c1' });
    expect(getView().entries).toEqual([]);
  });

  it('fails half way: it waits, and is sent again under the same id', async () => {
    addFoodToLog.mockImplementation(down);
    expect(await logOrKeep(egg())).toMatchObject({ queued: true });
    await waitFor(() => expect(addFoodToLog.mock.calls.length).toBeGreaterThan(1));
    expect(new Set(addFoodToLog.mock.calls.map(([, o]) => o.clientId))).toEqual(new Set(['c1']));
  });

  it('is refused: the caller hears it, as before, and nothing waits', async () => {
    addFoodToLog.mockImplementation(() => refused('Food item not found', 'NOT_FOUND'));
    await expect(logOrKeep(egg())).rejects.toThrow('Food item not found');
    expect(getView().entries).toEqual([]);
  });

  it('a slow one is on the phone while it is out, without showing as waiting, and is not sent twice', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let answer;
    addFoodToLog.mockImplementation((input) => new Promise((r) => { answer = () => r(landed('s1', input)); }));
    const pending = logOrKeep(egg());
    await vi.advanceTimersByTimeAsync(2000);
    await waitFor(() => expect(waitingCount()).toBe(1));
    expect(getView().entries).toEqual([]);
    answer();
    await expect(pending).resolves.toMatchObject({ queued: false, ids: ['s1'] });
    vi.useRealTimers();
    expect(waitingCount()).toBe(0);
    await sendNow();
    expect(addFoodToLog).toHaveBeenCalledTimes(1);
  });

  it('Cancel on a described meal keeps nothing', async () => {
    describe_.mockImplementation(() => Promise.reject(Object.assign(new Error('canceled'), { name: 'CanceledError' })));
    await expect(logOrKeep(words())).rejects.toMatchObject({ name: 'CanceledError' });
    expect(waitingCount()).toBe(0);
  });
});

describe('undo and change on a waiting entry', () => {
  it('Undo drops it: it is never sent, not even after a restart', async () => {
    const { ids } = await logOrKeep(egg());
    expect(await dropWaiting(ids)).toEqual({ deleted: ids, failed: [] });
    expect(seen()).toEqual([]);
    await reopen();
    await goOnline();
    expect(addFoodToLog).not.toHaveBeenCalled();
    expect(deleteFoodLog).not.toHaveBeenCalled();
  });

  it('and can be put back, still one entry with the same id', async () => {
    const { ids } = await logOrKeep(egg());
    const entry = waitingEntry(ids[0]);
    await dropWaiting(ids);
    await putBackWaiting(entry);
    expect(seen()).toEqual(['Egg ×1']);
    await goOnline();
    expect(addFoodToLog.mock.calls.map(([, o]) => o.clientId)).toEqual(['c1']);
  });

  it('Undo after it went out removes it from the log', async () => {
    const { ids } = await logOrKeep(egg());
    await goOnline();
    expect(await dropWaiting(ids)).toEqual({ deleted: ids, failed: [] });
    expect(deleteFoodLog).toHaveBeenCalledWith('s1');
    expect(seen()).toEqual([]);
  });

  it('Undo while it is going out waits for the answer, then removes it', async () => {
    const { ids } = await logOrKeep(egg());
    let answer;
    addFoodToLog.mockImplementation((input) => new Promise((r) => { answer = () => r(landed('s1', input)); }));
    const sending = goOnline();
    await waitFor(() => expect(addFoodToLog).toHaveBeenCalled());
    const undoing = dropWaiting(ids);
    answer();
    await sending;
    expect(await undoing).toEqual({ deleted: ids, failed: [] });
    expect(deleteFoodLog).toHaveBeenCalledWith('s1');
  });

  it('"Make it 2" changes what will be sent, once', async () => {
    const { ids } = await logOrKeep(egg());
    expect(await changeWaiting(ids[0], { servings: 2 })).toBe(true);
    expect(seen()).toEqual(['Egg ×2']);
    await goOnline();
    expect(addFoodToLog).toHaveBeenCalledTimes(1);
    expect(addFoodToLog.mock.calls[0][0].servings).toBe(2);
    expect(updateFoodLog).not.toHaveBeenCalled();
  });

  it('changed after a send whose answer was lost: the logged one is brought into line', async () => {
    const { ids } = await logOrKeep(egg());
    addFoodToLog.mockImplementationOnce(down);
    await goOnline();
    goOffline();
    await changeWaiting(ids[0], { servings: 2, meal_type: 'lunch' });
    // The gateway answers a repeat with the first one's row.
    addFoodToLog.mockResolvedValue({ success: true, data: { id: 's1', meal_type: 'dinner', servings: 1 } });
    await goOnline();
    expect(updateFoodLog).toHaveBeenCalledWith('s1', { servings: 2, meal_type: 'lunch' });
  });

  it('changed after it went out: the logged one is changed', async () => {
    const { ids } = await logOrKeep(egg());
    await goOnline();
    expect(await changeWaiting(ids[0], { servings: 2 })).toBe(true);
    expect(updateFoodLog).toHaveBeenCalledWith('s1', { servings: 2 });
  });
});

describe('an answer that is not a yes', () => {
  it('one that can never work leaves the list, says so, and stays said until put away', async () => {
    await logOrKeep(egg());
    await logOrKeep(egg('c2'));
    addFoodToLog.mockImplementationOnce(() => refused('Food item not found', 'INTERNAL_SERVER_ERROR'));
    await goOnline();
    expect(addFoodToLog).toHaveBeenCalledTimes(2);
    expect(getView().notices).toEqual([expect.objectContaining({ id: 'c1', kind: 'dropped', what: 'Egg', mealType: 'dinner', date: DAY })]);
    await reopen();
    expect(getView().notices).toHaveLength(1);
    await dismissNotice('c1');
    await reopen();
    expect(getView().notices).toEqual([]);
    expect(waitingCount()).toBe(0);
  });

  it('words with no food in them say so', async () => {
    await logOrKeep(words());
    describe_.mockResolvedValue({ logged: [], logIds: [], skipped: [] });
    await goOnline();
    expect(getView().notices[0]).toMatchObject({ kind: 'dropped', what: 'a bowl of soup' });
  });

  it('part of the words could not be worked out: said too', async () => {
    await logOrKeep(words());
    describe_.mockResolvedValue({ logged: [{ logId: 'd9' }], logIds: ['d9'], skipped: [{ name: 'crackers' }] });
    await goOnline();
    expect(getView().notices[0]).toMatchObject({ kind: 'partial', missed: ['crackers'] });
  });

  it('server trouble keeps it waiting and does not hold up the next', async () => {
    await logOrKeep(egg());
    await logOrKeep(egg('c2'));
    addFoodToLog.mockImplementationOnce(() => refused('boom', 'INTERNAL_SERVER_ERROR'));
    await goOnline();
    expect(addFoodToLog.mock.calls.map(([, o]) => o.clientId)).toEqual(['c1', 'c2']);
    expect(getView().notices).toEqual([]);
    expect(waitingCount()).toBe(1);
    // Tried again when she comes back to the app.
    await reopen();
    await waitFor(() => expect(addFoodToLog).toHaveBeenCalledTimes(3));
  });

  it('an ended session keeps everything', async () => {
    await logOrKeep(egg());
    addFoodToLog.mockImplementationOnce(() => refused('Unauthorized', 'UNAUTHENTICATED'));
    await goOnline();
    expect(waitingCount()).toBe(1);
    expect(getView().needsSignIn).toBe(true);
    await goOnline();
    expect(waitingCount()).toBe(0);
  });
});

describe('a tap whose session has really ended', () => {
  const ended = {
    gateway: () => Promise.reject(Object.assign(new Error('x'), { networkError: { statusCode: 401 } })),
    resolver: () => refused('Unauthorized', 'UNAUTHENTICATED'),
    // What the shared REST client rejects with when the refresh is refused.
    'refused refresh': () => Promise.reject(Object.assign(new Error('Session expired'), { status: 403 })),
  };
  it.each(Object.keys(ended))('keeps the food (%s), and it goes after signing in again', async (how) => {
    await goOnline();
    addFoodToLog.mockImplementationOnce(ended[how]);
    getMe.mockResolvedValue(null);
    await expect(logOrKeep(egg())).resolves.toEqual({ queued: true, ids: ['waiting_c1'] });
    await waitFor(() => expect(getView().needsSignIn).toBe(true));
    expect(addFoodToLog).toHaveBeenCalledTimes(1);
    // Somebody else signs in here first: not theirs to send.
    getMe.mockResolvedValue({ id: 'u2' });
    await reopen('u2');
    await sendNow();
    expect(addFoodToLog).toHaveBeenCalledTimes(1);
    getMe.mockResolvedValue({ id: 'u1' });
    await reopen('u1');
    await waitFor(() => expect(addFoodToLog).toHaveBeenCalledTimes(2));
    expect(addFoodToLog.mock.calls.map(([, o]) => o.clientId)).toEqual(['c1', 'c1']);
  });

  it('a slow one that was written down already stays written down', async () => {
    await goOnline();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      let refuse;
      addFoodToLog.mockImplementationOnce(() => new Promise((_, reject) => { refuse = reject; }));
      getMe.mockResolvedValue(null);
      const out = logOrKeep(egg());
      await vi.advanceTimersByTimeAsync(2000);
      refuse(Object.assign(new Error('x'), { networkError: { statusCode: 401 } }));
      await expect(out).resolves.toEqual({ queued: true, ids: ['waiting_c1'] });
      expect(waitingCount()).toBe(1);
    } finally { vi.useRealTimers(); }
  });

  it('is written down before the page leaves for the sign-in screen', async () => {
    await goOnline();
    addFoodToLog.mockImplementationOnce(() => new Promise(() => {}));
    logOrKeep(egg());
    await waitFor(() => expect(addFoodToLog).toHaveBeenCalled());
    const waits = [];
    window.dispatchEvent(new CustomEvent('geeksuite:session-ending', { detail: { reason: 'session-ending', waitUntil: (p) => waits.push(p) } }));
    await Promise.all(waits);
    await reopen();
    await waitFor(() => expect(addFoodToLog).toHaveBeenCalledTimes(2));
  });

  it('a plain refusal is still an answer: nothing is kept', async () => {
    await goOnline();
    addFoodToLog.mockImplementationOnce(() => Promise.reject(Object.assign(new Error('no'), { status: 403, response: { status: 403 } })));
    await expect(logOrKeep(egg())).rejects.toThrow('no');
    expect(waitingCount()).toBe(0);
  });
});

describe('whose entries they are', () => {
  it('the other person on this phone neither sees nor sends them', async () => {
    await logOrKeep(egg());
    getMe.mockResolvedValue({ id: 'u2' });
    await reopen('u2');
    await goOnline();
    expect(getView().entries).toEqual([]);
    expect(addFoodToLog).not.toHaveBeenCalled();
    getMe.mockResolvedValue({ id: 'u1' });
    await reopen('u1');
    await waitFor(() => expect(addFoodToLog).toHaveBeenCalledTimes(1));
  });

  it('a session that belongs to someone else by now sends nothing', async () => {
    await logOrKeep(egg());
    getMe.mockResolvedValue({ id: 'u2' });
    await reopen();
    await goOnline();
    expect(addFoodToLog).not.toHaveBeenCalled();
    expect(waitingCount()).toBe(1);
  });

  it('nor does one where only the gateway knows it: that is who the write would be', async () => {
    await logOrKeep(egg());
    gatewayUser.mockResolvedValue('u2');
    await goOnline();
    expect(addFoodToLog).not.toHaveBeenCalled();
    expect(waitingCount()).toBe(1);
    // Couldn't ask: kept, not guessed.
    gatewayUser.mockRejectedValue(new Error('x'));
    await reopen();
    await sendNow();
    expect(addFoodToLog).not.toHaveBeenCalled();
    gatewayUser.mockResolvedValue('u1');
    await reopen();
    await goOnline();
    expect(addFoodToLog).toHaveBeenCalledTimes(1);
  });

  it('nobody signed in: a write behaves as it always has', async () => {
    openDevice(null);
    await expect(logOrKeep(egg())).resolves.toMatchObject({ queued: false, ids: ['s1'] });
  });
});

describe('described words on a connection that goes nowhere', () => {
  // Hangs until it is stopped, like a phone that says it has Wi-Fi.
  const hang = (_text, { signal }) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(Object.assign(new Error('canceled'), { name: 'CanceledError' })));
  });
  beforeEach(async () => { await goOnline(); vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); });
  afterEach(() => vi.useRealTimers());

  it('are kept once nobody answers at all', async () => {
    describe_.mockImplementationOnce(hang);
    const out = logOrKeep(words('slow1'));
    getMe.mockRejectedValue(new TypeError('Failed to fetch'));
    await vi.advanceTimersByTimeAsync(9000);
    await expect(out).resolves.toEqual({ queued: true, ids: ['waiting_slow1'] });
  });

  it('are waited for while the server is there: thinking is not "no signal"', async () => {
    let answer;
    describe_.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    const out = logOrKeep(words('slow2'));
    await vi.advanceTimersByTimeAsync(20000);
    answer({ logged: [{ logId: 'd1', mealType: 'dinner' }], logIds: ['d1'] });
    await expect(out).resolves.toMatchObject({ queued: false, ids: ['d1'] });
    expect(describe_).toHaveBeenCalledTimes(1);
  });

  it('Cancel is Cancel: nothing is kept', async () => {
    describe_.mockImplementationOnce(hang);
    const stop = new AbortController();
    const out = logOrKeep({ ...words('slow3'), signal: stop.signal });
    const settled = expect(out).rejects.toMatchObject({ name: 'CanceledError' });
    await vi.advanceTimersByTimeAsync(2000);
    stop.abort();
    await vi.advanceTimersByTimeAsync(2000);
    await settled;
    expect(waitingCount()).toBe(0);
  });
});
