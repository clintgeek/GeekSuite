/**
 * outbox — changes made while the server could not be reached, kept on the
 * device and sent when it can (DOCS/OFFLINE_PLAN.md §3.1 and §3.4, 2026-12-01).
 *
 *   const outbox = createOutbox({ store: copy.outbox, send, name: 'todogeek' });
 *   outbox.start();
 *   await outbox.enqueue({ op: 'createTask', vars: { content, clientId }, clientId, creates: localId });
 *
 * `send(entry)` is the app's: it makes the request and resolves with
 * `{ ids: { [localId]: serverId } }` (or nothing). It throws what the request
 * threw. This module decides what a failure means:
 *
 *   could not reach the server   keep the entry, stop, try again later
 *   the session has ended        keep the entry, stop, wait for sign-in
 *   anything else (a refusal)    PARK the entry: it stays on the device,
 *                                marked, until the person deals with it. It
 *                                never blocks the entries behind it, except
 *                                those that depend on what it would have made.
 *
 * ## Once each
 *
 * An entry is removed only after its `send` resolved. If the answer is lost
 * the entry is sent again, so every operation must be safe to repeat: a
 * create carries a `clientId` the server de-duplicates on; an edit states the
 * values it wants, never "toggle".
 *
 * ## Local ids
 *
 * A thing made while down has a local id until its create is answered.
 * `creates` names it; later entries that mention it list it in `dependsOn`.
 * When the create is answered, the server's id replaces the local one in
 * every waiting entry's `vars`, and `onIds` tells the app to do the same in
 * what it has on screen and in its saved copy.
 *
 * `local` is the app's own note about the entry (what to show for it while
 * it waits); it is never sent, and local ids inside it are replaced too.
 *
 * ## One sender
 *
 * Two tabs must not both send the list. With Web Locks one tab holds the lock
 * for a pass; without them the pass still runs (one tab is the common case on
 * a phone).
 *
 * No React, no DOM requirement: the timers, the lock manager and the event
 * targets are all passed in or looked up defensively.
 */
import { isUnreachable, reachability as sharedReachability } from './reachability.js';

/** The shape of an entry. A newer build may write a higher number; an older one must not guess at it. */
export const OUTBOX_FORMAT = 1;
export const RETRY_DELAYS_MS = [5_000, 15_000, 60_000, 5 * 60_000];
/** Another tab was sending: look again this soon (it is nearly always done by then). */
export const BUSY_RETRY_MS = 1_500;

/** Does this failure mean the session is over (sign in again), not that the change is wrong? */
export function isSessionEnded(error) {
  if (!error) return false;
  if (error.sessionEnded === true) return true;
  const status = error.statusCode ?? error.status ?? error.response?.status ?? error.networkError?.statusCode;
  if (status === 401) return true;
  const codes = (error.graphQLErrors || []).map((e) => e?.extensions?.code);
  return codes.includes('UNAUTHENTICATED');
}

/** Apollo wraps the transport failure: look inside before judging it. */
function unreachable(error) {
  if (error?.networkError) return isUnreachable(error.networkError);
  if (Array.isArray(error?.graphQLErrors) && error.graphQLErrors.length) return false;
  return isUnreachable(error);
}

/** Every string equal to a local id becomes the server's id, at any depth. */
export function replaceIds(value, ids) {
  if (typeof value === 'string') return Object.prototype.hasOwnProperty.call(ids, value) ? ids[value] : value;
  if (Array.isArray(value)) return value.map((item) => replaceIds(item, ids));
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, replaceIds(v, ids)]));
  }
  return value;
}

const messageOf = (error) => String(error?.graphQLErrors?.[0]?.message || error?.message || 'The server refused this change').slice(0, 300);

/**
 * @param {object} opts
 * @param {object} opts.store   – `savedCopy.outbox` ({ add, all, put, remove })
 * @param {(entry) => Promise<{ids?: object}|void>} opts.send
 * @param {string} [opts.name]  – names the cross-tab lock
 * @param {(ids: object) => void} [opts.onIds]     – local ids were replaced
 * @param {(entry, result) => void} [opts.onSent]  – one entry was accepted
 * @param {object} [opts.reachability]
 * @param {object|null} [opts.locks] – a LockManager; null for none
 */
export function createOutbox({
  store,
  send,
  name = 'outbox',
  onIds = () => {},
  onSent = () => {},
  reachability = sharedReachability,
  locks = (typeof navigator !== 'undefined' && navigator.locks) || null,
  now = () => Date.now(),
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
  delays = RETRY_DELAYS_MS,
}) {
  const listeners = new Set();
  let entries = [];
  let loaded = null;
  let sending = false;
  let passing = null;
  let again = false;
  let timer = null;
  let attempt = 0;
  let started = false;
  let stopListening = () => {};
  let needsSignIn = false;
  /** The entry whose request is in the air: it must not be changed under it. */
  let inFlight = null;
  // Entries the app is sending itself right now (`hold`). They are on the
  // device, so a reload mid-request does not lose them, but this queue does
  // not send them until the app lets go (`release`) or says the server took
  // it (`settle`). In memory only: after a reload nobody holds them.
  const held = new Set();

  const snapshot = () => {
    const waiting = entries.filter((e) => e.state !== 'parked');
    const parked = entries.filter((e) => e.state === 'parked');
    return {
      waiting: waiting.length,
      parked: parked.length,
      oldestAt: waiting.length ? Math.min(...waiting.map((e) => e.addedAt || 0)) : null,
      sending,
      needsSignIn,
      entries: entries.map((e) => ({ ...e })),
    };
  };
  let state = snapshot();
  const publish = () => {
    state = snapshot();
    for (const listener of [...listeners]) {
      try { listener(state); } catch { /* a listener must not break the queue */ }
    }
  };

  const load = () => {
    if (!loaded) {
      loaded = Promise.resolve(store.all()).then((rows) => {
        entries = (rows || []).slice().sort((a, b) => a.seq - b.seq);
        publish();
      }).catch(() => {});
    }
    return loaded;
  };

  const clearRetry = () => {
    if (timer != null) clearTimer(timer);
    timer = null;
  };
  const scheduleRetry = (soon = false) => {
    clearRetry();
    // The back-off is for a server that is not answering. A tab that merely
    // found another tab sending must not inherit it: it waited a minute
    // showing a count that was no longer true.
    const ms = soon ? BUSY_RETRY_MS : delays[Math.min(attempt, delays.length - 1)];
    if (!soon) attempt += 1;
    timer = setTimer(() => { timer = null; flush(); }, ms);
  };

  /** With something waiting and no pass running, make sure a try is scheduled. */
  const keepTrying = (soon = false) => {
    if (!started || passing || timer != null) return;
    if (entries.some((e) => e.state !== 'parked' && !held.has(e.seq) && (e.v || 1) <= OUTBOX_FORMAT)) scheduleRetry(soon);
  };

  /** Local ids that will never be made (or not yet): their dependants wait. */
  const blockedIds = () => {
    const blocked = new Set();
    for (const entry of entries) {
      if (!entry.creates) continue;
      if (entry.state === 'parked' || (entry.v || 1) > OUTBOX_FORMAT) blocked.add(entry.creates);
    }
    return blocked;
  };

  /** Read the list from the device again: another tab may have sent or added to it. */
  const reload = async () => {
    await load();
    try {
      entries = ((await store.all()) || []).slice().sort((a, b) => a.seq - b.seq);
    } catch { /* keep what is in memory */ }
  };

  async function pass() {
    // Under the lock, from the device: a tab working from what it read at
    // start would send again what another tab has already sent.
    await reload();
    needsSignIn = false;
    const done = new Set();
    for (;;) {
      const blocked = blockedIds();
      const next = entries.find((entry) => !done.has(entry.seq)
        && entry.state !== 'parked'
        && !held.has(entry.seq)
        // Written by a newer build than this one: leave it for that build.
        && (entry.v || 1) <= OUTBOX_FORMAT
        && !(entry.dependsOn || []).some((id) => blocked.has(id)));
      if (!next) break;
      done.add(next.seq);
      let result;
      inFlight = next.seq;
      try {
        result = await send({ ...next });
      } catch (error) {
        inFlight = null;
        if (isSessionEnded(error)) {
          needsSignIn = true;
          return 'signin';
        }
        if (unreachable(error)) {
          reachability.report?.(false);
          return 'unreachable';
        }
        // A refusal. It stays, marked; the ones behind it carry on.
        const parked = { ...next, state: 'parked', error: messageOf(error), parkedAt: now() };
        entries = entries.map((e) => (e.seq === next.seq ? parked : e));
        await store.put(parked);
        publish();
        continue;
      }
      inFlight = null;
      entries = entries.filter((e) => e.seq !== next.seq);
      await store.remove(next.seq);
      const ids = result?.ids && Object.keys(result.ids).length ? result.ids : null;
      if (ids) {
        const rewritten = [];
        entries = entries.map((e) => {
          const vars = replaceIds(e.vars, ids);
          const local = replaceIds(e.local, ids);
          const dependsOn = (e.dependsOn || []).filter((id) => !Object.prototype.hasOwnProperty.call(ids, id));
          const mergeKey = typeof e.mergeKey === 'string' ? Object.entries(ids).reduce((key, [local, real]) => key.split(local).join(real), e.mergeKey) : e.mergeKey;
          const changed = JSON.stringify(vars) !== JSON.stringify(e.vars) || JSON.stringify(local) !== JSON.stringify(e.local) || dependsOn.length !== (e.dependsOn || []).length || mergeKey !== e.mergeKey;
          if (!changed) return e;
          const nextEntry = { ...e, vars, local, dependsOn, mergeKey };
          rewritten.push(nextEntry);
          return nextEntry;
        });
        for (const entry of rewritten) await store.put(entry);
        try { onIds(ids); } catch { /* the app's problem, not the queue's */ }
      }
      try { onSent({ ...next }, result || {}); } catch { /* same */ }
      publish();
    }
    return 'done';
  }

  /** Send what is waiting, in order. Resolves 'done' | 'unreachable' | 'signin' | 'busy'. */
  function flush() {
    if (passing) { again = true; return passing; }
    clearRetry();
    const run = async () => {
      sending = true;
      publish();
      let outcome = 'done';
      try {
        do {
          again = false;
          outcome = await pass();
        } while (again && outcome === 'done');
      } finally {
        sending = false;
        publish();
      }
      if (outcome === 'done') attempt = 0;
      return outcome;
    };
    const guarded = locks?.request
      ? locks.request(`geeksuite-outbox:${name}`, { ifAvailable: true }, (lock) => (lock ? run() : 'busy'))
      : run();
    let wasBusy = false;
    passing = Promise.resolve(guarded).catch(() => 'unreachable').then(async (outcome) => {
      // Another tab was sending: see what it has left so far. It may be mid
      // way, so this tab looks again shortly rather than trusting the count.
      if (outcome === 'busy') { wasBusy = true; await reload(); publish(); }
      return outcome;
    }).finally(() => {
      passing = null;
      if (wasBusy) { keepTrying(true); return; }
      // While anything waits, another try is always on the clock: whatever
      // ended this pass (unreachable, another tab holding the lock, a session
      // to renew), and however the entry got here.
      keepTrying();
    });
    return passing;
  }

  return {
    /**
     * Queue a change. `mergeKey`: a waiting entry with the same key is
     * replaced by this one (an editor's "one pending save per note, newest
     * wins") instead of a second being added. Resolves with the entry.
     */
    async enqueue({ op, vars = {}, clientId = null, creates = null, dependsOn = [], mergeKey = null, label = null, local = null, hold = false }) {
      await load();
      const base = { v: OUTBOX_FORMAT, op, vars, clientId, creates, dependsOn, mergeKey, label, local, state: 'waiting', addedAt: now() };
      // Not the one in the air: what was sent is what the server has, and
      // the newer values need a request of their own after it.
      const same = mergeKey ? entries.find((e) => e.mergeKey === mergeKey && e.state !== 'parked' && e.op === op && e.seq !== inFlight) : null;
      let entry;
      if (same) {
        // Keep its place and its clientId.
        entry = { ...same, vars, dependsOn, label, local, changedAt: now() };
        entries = entries.map((e) => (e.seq === same.seq ? entry : e));
        await store.put(entry);
      } else {
        const seq = await store.add(base);
        entry = { ...base, seq };
        entries = [...entries, entry].sort((a, b) => a.seq - b.seq);
      }
      if (hold) {
        held.add(entry.seq);
        publish();
        return { ...entry };
      }
      publish();
      // Known to be down: no request for it now, but a try stays scheduled.
      // (A write that found the server gone used to wait for something else
      // to notice it was back.)
      if (started && reachability.get?.() !== false) flush();
      else keepTrying();
      return { ...entry };
    },

    flush,

    /**
     * The app's own request for a held entry failed to reach the server: the
     * entry is this queue's to send now.
     */
    release(seq) {
      if (!held.delete(seq)) return;
      if (started && reachability.get?.() !== false) flush();
      else keepTrying();
    },

    /** The app's own request for a held entry was answered (accepted or refused): it is done with. */
    async settle(seq) {
      held.delete(seq);
      await load();
      if (!entries.some((e) => e.seq === seq)) return;
      entries = entries.filter((e) => e.seq !== seq);
      await store.remove(seq);
      publish();
    },

    /** Try a parked entry again (the person fixed what was wrong, or wants another go). */
    async retry(seq) {
      await load();
      const entry = entries.find((e) => e.seq === seq);
      if (!entry) return false;
      const { error: _e, parkedAt: _p, ...rest } = entry;
      const next = { ...rest, state: 'waiting' };
      entries = entries.map((e) => (e.seq === seq ? next : e));
      await store.put(next);
      publish();
      flush();
      return true;
    },

    /** Give a change up. Anything that depended on what it would have made goes with it. */
    async discard(seq) {
      await load();
      const gone = new Set([seq]);
      const lost = new Set();
      for (const entry of entries) {
        if (gone.has(entry.seq) && entry.creates) lost.add(entry.creates);
        else if ((entry.dependsOn || []).some((id) => lost.has(id))) {
          gone.add(entry.seq);
          if (entry.creates) lost.add(entry.creates);
        }
      }
      entries = entries.filter((e) => !gone.has(e.seq));
      for (const s of gone) await store.remove(s);
      publish();
      return [...gone];
    },

    /** `{ waiting, parked, oldestAt, sending, needsSignIn, entries }` */
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    /** Resolves once the list on the device has been read. */
    ready: () => load().then(() => state),

    /** Begin sending: now, whenever the server answers again, on `online`, and on return to the app. */
    start() {
      if (started) return;
      started = true;
      const kick = () => { flush(); };
      const offReach = reachability.subscribe?.((ok) => { if (ok) kick(); }) || (() => {});
      const onVisible = () => { if (typeof document === 'undefined' || document.visibilityState !== 'hidden') kick(); };
      if (typeof window !== 'undefined') window.addEventListener?.('online', kick);
      if (typeof document !== 'undefined') document.addEventListener?.('visibilitychange', onVisible);
      stopListening = () => {
        offReach();
        if (typeof window !== 'undefined') window.removeEventListener?.('online', kick);
        if (typeof document !== 'undefined') document.removeEventListener?.('visibilitychange', onVisible);
      };
      load().then(() => { if (entries.length) kick(); });
    },
    stop() {
      started = false;
      clearRetry();
      stopListening();
      stopListening = () => {};
    },
  };
}
