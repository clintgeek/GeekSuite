/**
 * Food logged with no signal: kept on this phone, shown on Today as "Waiting
 * to send", and sent once when FitnessGeek can be reached again.
 *
 * Built on the suite's outbox (packages/offline/src/outbox.js), which keeps
 * the list, sends it in order and decides when to try again. What is here is
 * FitnessGeek's half:
 *
 *   ONCE. Every entry carries the id the gateway (or `/logs/describe`)
 *   de-duplicates on, made at the tap and reused on every send. An entry that
 *   was answered or removed is also written down (`ledger`), so it is not
 *   sent again even if taking it off the list failed. That matters because an
 *   undone meal's rows come back without that id.
 *
 *   FROZEN. The day, the meal, the hour and the amount are the tap's. Last
 *   night's dinner sent at breakfast is still last night's dinner.
 *
 *   HERS. The list is one person's (offline/device.js), and before a pass the
 *   session is asked who it belongs to (the backend's and the gateway's): the
 *   suite's sign-in is shared, so the cookie may be somebody else's by the
 *   time there is a signal.
 *
 *   A REFUSAL IS SAID. An answer that can never become a yes takes the entry
 *   off the list and leaves a notice (`getNotices`). Any other server trouble
 *   keeps it waiting, and never holds up the ones behind it.
 */
import { createOutbox } from '@geeksuite/offline';
import { getMe } from '@geeksuite/auth';
import { fitnessGeekService } from '../services/fitnessGeekService.js';
import { foodService } from '../services/foodService.js';
import { watchEstimates } from '../components/FoodSearch/estimateReview.js';
import { userKeyOf } from '../utils/experience.js';
import logger from '../utils/logger.js';
import { device, deviceUser, onDeviceChange, recall, remember } from './device.js';
import { isUnreachable, knownOffline, reach, wasCancelled } from './unreachable.js';
import { gatewayUser } from './sessionOwner.js';
import { changeRows, clientIdOf, isLocalId, localIdOf, rowsFor } from './waitingRows.js';

export { isLocalId };

/** How long a tap waits for the server before the entry waits instead. */
export const WRITE_TIMEOUT_MS = 8000;
/** A write still unanswered after this long is put on the phone while it waits. */
export const JOURNAL_AFTER_MS = 1500;
/** The answer to "whose session is this?" is good for this long. */
const OWNER_CHECK_MS = 10000;
/** An entry the server had trouble with is tried again this often (and on open, and on return). */
const TROUBLE_RETRY_MS = 5 * 60 * 1000;
/** The shared auth's "save what you have", sent before it leaves for sign-in (packages/auth/src/leaveHooks.js). */
const SESSION_ENDING_EVENT = 'geeksuite:session-ending';
const LEDGER_KEY = 'queue:ledger';
const NOTICES_KEY = 'queue:notices';
const LEDGER_KEEP = 300;

const listeners = new Set();
const sentListeners = new Set();
const EMPTY = Object.freeze([]);

const fresh = () => ({
  copy: null,
  outbox: null,
  stop: () => {},
  // clientId -> the server's ids, or null for one that was removed here.
  ledger: new Map(),
  ledgerRead: null,
  notices: EMPTY,
  // Entries the server has taken whose rows no read has brought back yet.
  sent: EMPTY,
  // clientIds whose own request is out (the outbox's `hold`): not "waiting".
  direct: new Set(),
  // clientId -> a promise that settles when its request does.
  inFlight: new Map(),
  owner: { id: null, at: 0 },
  sentSinceQuiet: false,
  view: { entries: EMPTY, notices: EMPTY, needsSignIn: false, ready: false },
});
let q = fresh();

// ── What the screen reads ──────────────────────────────────────────────
const asWaiting = (entry) => ({
  id: localIdOf(entry.clientId),
  clientId: entry.clientId,
  op: entry.op,
  date: entry.local?.date,
  mealType: entry.local?.mealType,
  servings: entry.local?.servings ?? 1,
  words: entry.vars?.text || null,
  name: entry.local?.name || null,
  rows: entry.local?.rows || EMPTY,
});

function publish() {
  const state = q.outbox?.getState();
  const listed = new Map();
  for (const e of state?.entries || []) {
    if (!q.direct.has(e.clientId) && !q.ledger.has(e.clientId)) listed.set(e.clientId, asWaiting(e));
  }
  q.view = {
    entries: [...listed.values(), ...q.sent.map(({ entry }) => entry)],
    notices: q.notices,
    needsSignIn: Boolean(state?.needsSignIn),
    ready: q.view.ready,
  };
  for (const listener of [...listeners]) listener();
}

/** For useSyncExternalStore. */
export const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export const getView = () => { ensureQueue(); return q.view; };

/** Called after a pass in which the server took something: the day should be read again. */
export function onFoodSent(listener) {
  sentListeners.add(listener);
  return () => sentListeners.delete(listener);
}

/**
 * A read of the day that began at `since` is on screen: entries sent before
 * that are in it, and stop being drawn from here.
 */
export function forgetSent(since) {
  const left = q.sent.filter((s) => s.at > since);
  if (left.length === q.sent.length) return;
  q.sent = left;
  publish();
}

// ── Written down ───────────────────────────────────────────────────────
/** Another tab writes this too, so it is read before every send. */
async function readLedger() {
  const kept = await recall(LEDGER_KEY);
  for (const [id, ids] of kept?.value || []) if (!q.ledger.has(id)) q.ledger.set(id, ids);
}
async function writeDown(clientId, ids) {
  q.ledger.set(clientId, ids);
  await remember(LEDGER_KEY, [...q.ledger].slice(-LEDGER_KEEP));
}
async function strikeOut(clientId) {
  q.ledger.delete(clientId);
  await remember(LEDGER_KEY, [...q.ledger].slice(-LEDGER_KEEP));
}

async function addNotice(notice) {
  q.notices = [...q.notices.filter((n) => n.id !== notice.id), notice];
  publish();
  await remember(NOTICES_KEY, q.notices);
}
export async function dismissNotice(id) {
  q.notices = q.notices.filter((n) => n.id !== id);
  publish();
  await remember(NOTICES_KEY, q.notices);
}

// ── Sending ────────────────────────────────────────────────────────────
const idsOf = (logs) => (Array.isArray(logs) ? logs : [logs]).map((l) => l?.id || l?._id).filter(Boolean).map(String);

/**
 * Each op makes its request from `vars` alone and resolves
 * `{ ids, rows: [{ id, mealType, servings? }], answer }`.
 */
const OPS = {
  async addFood(vars, options) {
    const res = await fitnessGeekService.addFoodToLog(vars, options);
    if (!res?.success) throw new Error(res?.error?.message || 'Failed to log item');
    return { ids: idsOf(res.data), rows: [{ id: idsOf(res.data)[0], mealType: res.data?.meal_type, servings: res.data?.servings }] };
  },
  async logMeal({ mealId, date, mealType, portion }, options) {
    const res = await fitnessGeekService.addMealToLog(mealId, date, mealType, portion, options);
    const logs = res?.data?.logs || [];
    return { ids: idsOf(logs), rows: logs.map((l) => ({ id: idsOf(l)[0], mealType: l.meal_type, servings: l.servings })) };
  },
  async copyMeal({ fromDate, date, fromMealType, mealType, fromUserId }, options) {
    const logs = await fitnessGeekService.copyMeal(fromDate, date, fromMealType, mealType, fromUserId, options);
    return { ids: idsOf(logs || []), rows: (logs || []).map((l) => ({ id: idsOf(l)[0], mealType: l.meal_type })) };
  },
  async describe({ text, date, hour, mealType }, { clientId, signal }) {
    const answer = await foodService.describe(text, { date, hour, mealType, idempotencyKey: clientId, signal });
    const logged = answer?.logged || [];
    return { ids: (answer?.logIds || []).map(String), rows: logged.map((l) => ({ id: String(l.logId), mealType: l.mealType })), answer };
  },
};

const sessionOver = (err) => {
  const inner = err?.networkError || err;
  if ((inner?.statusCode ?? inner?.status ?? inner?.response?.status) === 401) return true;
  // A REST call whose refresh was refused rejects with the refresh's own
  // error: a status (400 and 403 mean "over" there too), and no response.
  if (inner && !inner.response && [400, 403].includes(inner.status)) return true;
  return (err?.graphQLErrors || []).some((e) => ['UNAUTHENTICATED', 'UNAUTHORIZED'].includes(e?.extensions?.code) || /^Unauthorized/.test(e?.message || ''));
};

/** Will asking again ever get a yes? Only a plain refusal of the entry itself says no. */
function neverWillWork(err) {
  const gql = err?.graphQLErrors?.[0];
  if (gql) return ['BAD_USER_INPUT', 'NOT_FOUND', 'FORBIDDEN'].includes(gql.extensions?.code) || /not found|is required|invalid/i.test(gql.message || '');
  return [400, 404, 410, 413, 422].includes(err?.response?.status);
}

/** In the outbox's own terms, so it decides what this module decided. */
const keepAndStop = () => Object.assign(new Error('Unreachable'), { status: 503 });
const keepForSignIn = () => Object.assign(new Error('Signed out'), { sessionEnded: true });
const keepAndCarryOn = (err) => Object.assign(new Error(err?.message || 'Trouble'), { status: 500 });

async function checkOwner() {
  const owner = deviceUser();
  if (q.owner.id === owner && Date.now() - q.owner.at < OWNER_CHECK_MS) return;
  let me;
  let gateway;
  try {
    me = await getMe();
    // `/api/me` goes by this app's own token, the gateway by the shared
    // cookie. They can be two people (sessionOwner.js), and both take food.
    gateway = me && await gatewayUser();
  } catch {
    throw keepAndStop();
  }
  if (!me || String(userKeyOf(me)) !== owner || gateway !== owner) throw keepForSignIn();
  q.owner = { id: owner, at: Date.now() };
}

const total = (rows) => rows.reduce((sum, r) => sum + (Number(r.servings) || 0), 0);

/**
 * What was changed on this phone after an earlier send whose answer was lost:
 * the server gives back the first one's rows, as they were first sent.
 */
async function applyChanges(entry, ids, rows) {
  const wants = entry.local?.wants;
  if (!wants) return;
  const drawn = entry.local.rows;
  const got = rows?.length === drawn.length ? total(rows) : 0;
  const factor = wants.servings != null && got > 0 ? total(drawn) / got : 1;
  for (const id of ids) {
    const row = rows?.find((r) => r.id === id);
    const patch = {};
    if (Math.abs(factor - 1) > 0.01) patch.servings = Math.round(row.servings * factor * 1000) / 1000;
    else if (!rows && wants.servings != null && ids.length === 1) patch.servings = wants.servings;
    if (wants.meal_type && row?.mealType !== wants.meal_type) patch.meal_type = wants.meal_type;
    // The answer doesn't name the day.
    if (wants.log_date) patch.log_date = wants.log_date;
    if (!Object.keys(patch).length) continue;
    try {
      await fitnessGeekService.updateFoodLog(id, patch);
    } catch (err) {
      if (isUnreachable(err)) throw keepAndStop();
      if (sessionOver(err)) throw keepForSignIn();
      logger.warn('A change to a waiting entry was refused:', err?.message);
    }
  }
}

const nameOf = (entry) => entry.vars?.text || entry.local?.name || 'that food';
const noticeFor = (entry, extra) => ({
  id: entry.clientId, op: entry.op, what: nameOf(entry), date: entry.local?.date, mealType: entry.local?.mealType, ...extra,
});

async function sendEntry(entry) {
  const mine = q;
  const { clientId } = entry;
  await readLedger();
  if (q.ledger.has(clientId)) {
    const ids = q.ledger.get(clientId);
    if (ids) await applyChanges(entry, ids);
    return {};
  }
  await checkOwner();
  // The person changed, or the entry was removed, while that was asked.
  if (mine !== q) throw keepForSignIn();
  if (q.ledger.has(clientId)) return {};

  const work = (async () => {
    let result;
    try {
      result = await OPS[entry.op](entry.vars, { clientId, timeoutMs: WRITE_TIMEOUT_MS * 2 });
      if (!result.ids.length && entry.op === 'addFood') throw new Error('No row came back');
    } catch (err) {
      reach.report(!isUnreachable(err));
      if (isUnreachable(err) || wasCancelled(err)) throw keepAndStop();
      if (sessionOver(err)) throw keepForSignIn();
      if (!neverWillWork(err)) throw keepAndCarryOn(err);
      await writeDown(clientId, null);
      await addNotice(noticeFor(entry, { kind: 'dropped' }));
      return;
    }
    reach.report(true);
    await applyChanges(entry, result.ids, result.rows);
    await writeDown(clientId, result.ids);
    if (mine !== q) return;
    // Answered, with nothing written: no food in the words, or nothing left
    // of the meal to copy.
    if (!result.ids.length) {
      await addNotice(noticeFor(entry, { kind: 'dropped' }));
      return;
    }
    const missed = (result.answer?.skipped || []).map((s) => s?.name).filter(Boolean);
    if (missed.length) await addNotice(noticeFor(entry, { kind: 'partial', missed }));
    if (entry.op === 'describe') watchEstimates(result.answer.logged);
    q.sent = [...q.sent, { entry: { ...asWaiting(entry), ids: result.ids }, at: Date.now() }];
    q.sentSinceQuiet = true;
  })();
  const settled = work.then(() => {}, () => {}).finally(() => q.inFlight.delete(clientId));
  q.inFlight.set(clientId, settled);
  await work;
  return {};
}

// ── The queue itself ───────────────────────────────────────────────────
/** The queue of whoever is signed in on this phone, or null (nobody). */
function ensureQueue() {
  const copy = device();
  if (q.copy === copy) return q.outbox;
  q.stop();
  q = fresh();
  q.copy = copy;
  if (!copy) { queueMicrotask(publish); return null; }
  const mine = q;
  const outbox = createOutbox({ store: copy.outbox, name: `fitnessgeek:${deviceUser()}`, send: sendEntry, reachability: reach });
  q.outbox = outbox;

  const offOutbox = outbox.subscribe((state) => {
    if (mine !== q) return;
    publish();
    if (!state.sending && q.sentSinceQuiet) {
      q.sentSinceQuiet = false;
      for (const listener of [...sentListeners]) listener();
    }
  });
  const retryTrouble = () => {
    for (const entry of outbox.getState().entries) if (entry.state === 'parked') outbox.retry(entry.seq);
  };
  const onReturn = () => {
    // Somebody may have signed in elsewhere in the suite meanwhile.
    mine.owner = { id: null, at: 0 };
    if (document.visibilityState !== 'hidden') retryTrouble();
  };
  const every = setInterval(retryTrouble, TROUBLE_RETRY_MS);
  window.addEventListener('online', retryTrouble);
  document.addEventListener('visibilitychange', onReturn);
  q.stop = () => {
    offOutbox();
    outbox.stop();
    clearInterval(every);
    window.removeEventListener('online', retryTrouble);
    document.removeEventListener('visibilitychange', onReturn);
  };

  Promise.all([recall(NOTICES_KEY), readLedger(), outbox.ready()]).then(([notices]) => {
    if (mine !== q) return;
    if (notices?.value?.length) q.notices = [...notices.value, ...q.notices];
    q.view = { ...q.view, ready: true };
    publish();
    retryTrouble();
    outbox.start();
  });
  return outbox;
}
onDeviceChange(() => { ensureQueue(); publish(); });

/** The entry on the list for this id, whether or not its own request is out. */
const entryOf = (clientId) => q.outbox?.getState().entries.findLast((e) => e.clientId === clientId) || null;

/** How many entries would be lost by signing out. */
export const waitingCount = () => {
  ensureQueue();
  return (q.outbox?.getState().entries || []).filter((e) => !q.ledger.has(e.clientId)).length;
};

// ── Logging ────────────────────────────────────────────────────────────
const localOf = ({ op, clientId, date, mealType, servings, item, words }) => ({
  date, mealType, servings, name: item?.name || null, rows: rowsFor({ op, item, words, date, mealType, servings, clientId }),
});

const ANYONE_MS = 4000;
const isAnyoneThere = () => Promise.race([
  getMe().then(() => true, () => false),
  new Promise((resolve) => { setTimeout(() => resolve(false), ANYONE_MS); }),
]);

/**
 * Send one entry now, or keep it when FitnessGeek can't be reached or the
 * session has ended.
 *
 * @param {object} what
 * @param {'addFood'|'logMeal'|'copyMeal'|'describe'} what.op
 * @param {object} what.vars      everything the request needs, fixed at the tap
 * @param {string} what.clientId
 * @param {object} what.show      `{ date, mealType, servings, item, words }`, what to draw while it waits
 * @param {AbortSignal} [what.signal] Cancel: the entry is not kept
 * @returns {Promise<{queued: boolean, ids: string[], answer?: object}>}
 *   Rejects with what the server refused, as before.
 */
export async function logOrKeep({ op, vars, clientId, show, signal }) {
  const outbox = ensureQueue();
  if (!outbox) return { queued: false, ...(await OPS[op](vars, { clientId, timeoutMs: WRITE_TIMEOUT_MS, signal })) };

  // The same words again after an Undo: a new wish, whatever became of the last.
  if (q.ledger.get(clientId) === null) await strikeOut(clientId);

  const kept = { op, vars, clientId, mergeKey: clientId, local: localOf({ op, clientId, ...show }) };
  const keep = async () => {
    await outbox.enqueue(kept);
    // Known to be down, the outbox waits for a sign of life. A person logging
    // food is one: try once now.
    if (navigator.onLine !== false) outbox.flush();
    return { queued: true, ids: [localIdOf(clientId)] };
  };
  if (knownOffline()) return keep();

  // A described meal may honestly take half a minute, so its own deadline says
  // nothing about the network. After the usual wait, ask: with nobody there,
  // stop waiting and keep it.
  const stop = new AbortController();
  const cancel = () => stop.abort();
  signal?.addEventListener('abort', cancel);
  let nobodyThere = false;
  const ask = op !== 'describe' ? null : setTimeout(async () => {
    nobodyThere = !(await isAnyoneThere());
    if (nobodyThere) stop.abort();
  }, WRITE_TIMEOUT_MS);

  let journal = null;
  const writeIt = () => {
    if (journal) return;
    q.direct.add(clientId);
    journal = outbox.enqueue({ ...kept, hold: true }).catch(() => null);
  };
  const timer = setTimeout(writeIt, JOURNAL_AFTER_MS);
  // The page is about to go to the sign-in screen: on the phone first.
  const leaving = (event) => { writeIt(); event.detail?.waitUntil?.(journal); };
  window.addEventListener(SESSION_ENDING_EVENT, leaving);
  try {
    const result = await OPS[op](vars, { clientId, timeoutMs: WRITE_TIMEOUT_MS, signal: stop.signal });
    clearTimeout(timer);
    if (journal) {
      await writeDown(clientId, result.ids);
      const entry = await journal;
      if (entry) await outbox.settle(entry.seq);
    }
    return { queued: false, ...result };
  } catch (err) {
    clearTimeout(timer);
    const entry = await journal;
    const signedOut = sessionOver(err);
    if (signedOut || isUnreachable(err) || (nobodyThere && !signal?.aborted)) {
      // Signed out is an answer. The entry waits for the same person's next
      // sign-in, like any other (`checkOwner`).
      if (!signedOut && (op !== 'describe' || nobodyThere)) reach.report(false);
      if (!entry) return await keep();
      q.direct.delete(clientId);
      outbox.release(entry.seq);
      publish();
      return { queued: true, ids: [localIdOf(clientId)] };
    }
    if (entry) await outbox.settle(entry.seq);
    throw err;
  } finally {
    clearTimeout(ask);
    window.removeEventListener(SESSION_ENDING_EVENT, leaving);
    signal?.removeEventListener('abort', cancel);
    q.direct.delete(clientId);
  }
}

// ── Changing what waits ────────────────────────────────────────────────
/** The server's ids for an entry that has been sent; null while it waits, [] when it is gone. */
async function whereIs(localId) {
  ensureQueue();
  const clientId = clientIdOf(localId);
  await q.outbox?.ready();
  // Its request is out: what to do depends on the answer.
  while (q.inFlight.has(clientId)) await q.inFlight.get(clientId);
  if (q.ledger.has(clientId)) return q.ledger.get(clientId) || [];
  return entryOf(clientId) ? null : [];
}

/**
 * Take waiting entries back. One still here is dropped and never sent; one
 * that went out meanwhile is deleted from the log.
 * @returns {Promise<{deleted: string[], failed: string[]}>} the ids it was given
 */
export async function dropWaiting(localIds) {
  const deleted = [];
  const failed = [];
  for (const localId of localIds) {
    try {
      const ids = await whereIs(localId);
      if (ids === null) {
        const clientId = clientIdOf(localId);
        const { seq } = entryOf(clientId);
        // Before the list is touched, so a pass starting now leaves it alone.
        const noted = writeDown(clientId, null);
        await q.outbox.discard(seq);
        await noted;
      } else {
        for (const id of ids) await fitnessGeekService.deleteFoodLog(id);
        q.sent = q.sent.filter((s) => s.entry.id !== localId);
      }
      deleted.push(localId);
    } catch (err) {
      logger.error('Could not take a waiting entry back:', err?.message);
      failed.push(localId);
    }
  }
  publish();
  return { deleted, failed };
}

/**
 * Change a waiting entry: `{ servings, meal_type, log_date }`, as for a logged
 * one. What is sent is the changed entry; if it has gone out already, the
 * logged one is changed.
 */
export async function changeWaiting(localId, patch) {
  const ids = await whereIs(localId);
  if (ids) {
    for (const id of ids) await fitnessGeekService.updateFoodLog(id, patch);
    return ids.length > 0;
  }
  const clientId = clientIdOf(localId);
  const entry = entryOf(clientId);
  const { local } = entry;
  const vars = { ...entry.vars };
  const mealType = patch.meal_type || local.mealType;
  const date = patch.log_date || local.date;
  const servings = patch.servings ?? local.servings ?? 1;
  if (entry.op === 'addFood') Object.assign(vars, { meal_type: mealType, log_date: date, servings });
  else Object.assign(vars, { mealType, date });
  if (entry.op === 'logMeal' && patch.servings != null) vars.portion = servings;

  const next = {
    ...local,
    mealType,
    date,
    servings,
    rows: changeRows(local.rows, { factor: servings / (local.servings || 1), mealType, date }),
    wants: { ...local.wants, ...patch },
  };
  const { op } = entry;
  // The outbox replaces a waiting entry in place, but not one it set aside.
  if (entry.state === 'parked') await q.outbox.discard(entry.seq);
  await q.outbox.enqueue({ op, vars, clientId, mergeKey: clientId, local: next });
  return true;
}

/** The whole entry, to put back after a removal (its Undo). */
export const waitingEntry = (localId) => entryOf(clientIdOf(localId));

/** Undo of a removal: the same entry with the same id, so it still goes once. */
export async function putBackWaiting(entry) {
  ensureQueue();
  if (!q.outbox || !entry) return false;
  const { op, vars, clientId, local } = entry;
  await strikeOut(clientId);
  await q.outbox.enqueue({ op, vars, clientId, mergeKey: clientId, local });
  return true;
}

/** Try now ("Try again" on Today). */
export const sendNow = () => ensureQueue()?.flush();
