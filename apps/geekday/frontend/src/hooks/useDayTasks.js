/**
 * One day's TodoGeek tasks, and the three things the page does to them:
 * tick, move to the next day, add (spec reqs 1–4, 13).
 *
 * The list lives in React state, read with `no-cache`: every change is shown
 * at once and rolled back if the gateway refuses it, and a failed re-read
 * never empties a list that is already on screen (the suite's rule: a failure
 * must not look like "nothing to do").
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApolloClient } from '@apollo/client';
import { useRefetchOnResume } from '@geeksuite/ui';
import { reachability } from '@geeksuite/offline';
import { applyWaiting, ensureTaskQueue, isLocalId, localTaskFrom, waitingEntries, writeOrQueue } from '../offline/taskQueue.js';
import { CREATE_DAY_TASK, GET_DAY_TASKS, MOVE_DAY_TASK, SET_DAY_TASK_STATUS } from '../graphql/documents.js';
import { tzOffsetFor } from '../lib/days.js';
import { currentSavedCopy, dayTasksKey } from '../offline/savedCopy.js';
import { dueDayKey, dueFieldsOn, groupDayTasks, hasDueTime, isDone, nextDayKey } from '../lib/tasks.js';

const READ_TIMEOUT_MS = 15000;
const WRITE_TIMEOUT_MS = 15000;
const POLL_MS = 5 * 60 * 1000;

export function useDayTasks(dayKey, today) {
  const client = useApolloClient();
  const [tasks, setTasks] = useState([]);
  /** 'loading' | 'ready' | 'error' — 'error' only when there is no list to show. */
  const [status, setStatus] = useState('loading');
  /** True when the list on screen is older than a re-read that just failed. */
  const [stale, setStale] = useState(false);
  /** When the list on screen was last read from the server (ms), or null. */
  const [asOf, setAsOf] = useState(null);
  const seq = useRef(0);
  const loaded = useRef(false);
  /** True once the server has answered for this day: the device's copy no longer applies. */
  const fresh = useRef(false);
  /** True when the last read failed, so a copy restored after it is known to be behind. */
  const failed = useRef(false);
  /** Bumped by every local change, so a read that started before it is not applied over it. */
  const writes = useRef(0);
  /** Settles when the device has been asked for this day's copy. */
  const restoring = useRef(Promise.resolve());

  const load = useCallback(async () => {
    const mine = ++seq.current;
    const writesAtStart = writes.current;
    try {
      const { data } = await client.query({
        query: GET_DAY_TASKS,
        variables: { date: dayKey, tzOffsetMinutes: tzOffsetFor(dayKey) },
        fetchPolicy: 'no-cache',
        context: { timeoutMs: READ_TIMEOUT_MS },
      });
      if (mine !== seq.current) return;
      // A change made while this read was in the air is newer than its answer.
      if (writesAtStart !== writes.current) return;
      loaded.current = true;
      fresh.current = true;
      failed.current = false;
      const list = data?.dailyTasks || [];
      const readAt = Date.now();
      setTasks(applyWaiting(list, waitingEntries()));
      setStatus('ready');
      setStale(false);
      setAsOf(readAt);
      // Kept on the device so this day opens when the server can't be reached.
      currentSavedCopy()?.put(dayTasksKey(dayKey), { tasks: list, readAt });
    } catch {
      if (mine !== seq.current) return;
      failed.current = true;
      // The read can fail before the device has been asked for its copy
      // (airplane mode fails at once): wait for that, or the error flashes
      // up ahead of the kept tasks.
      await restoring.current;
      if (mine !== seq.current) return;
      if (loaded.current) setStale(true);
      else setStatus('error');
    }
  }, [client, dayKey]);

  // A new day is a new list: never show yesterday's rows under today's date.
  useEffect(() => {
    loaded.current = false;
    fresh.current = false;
    failed.current = false;
    setTasks([]);
    setStatus('loading');
    setStale(false);
    setAsOf(null);
    // Open to the copy this device kept (OFFLINE_PLAN A4). The server's
    // answer replaces it; if the server has already answered, or the read has
    // already failed, that is taken into account.
    let cancelled = false;
    restoring.current = Promise.resolve(currentSavedCopy()?.get(dayTasksKey(dayKey))).then((saved) => {
      const list = saved?.value?.tasks;
      if (cancelled || fresh.current || !Array.isArray(list)) return;
      loaded.current = true;
      setTasks(applyWaiting(list, waitingEntries()));
      setStatus('ready');
      setAsOf(saved.value.readAt ?? saved.savedAt ?? null);
      if (failed.current) setStale(true);
    }).catch(() => {});
    load();
    return () => {
      cancelled = true;
      seq.current += 1;
    };
  }, [load, dayKey]);

  useRefetchOnResume(load, { pollMs: POLL_MS });

  // The write queue: once everything waiting has gone out (from this page,
  // the other page, or another tab), read again for what only the server
  // knows. Until then a read has the waiting changes re-applied on top.
  useEffect(() => {
    const queue = ensureTaskQueue(client);
    if (!queue) return undefined;
    let had = queue.getState().waiting > 0;
    const off = queue.subscribe((state) => {
      if (state.waiting > 0) had = true;
      else if (had && !state.sending) { had = false; load(); }
    });
    // The server answers again (any request, from anywhere in the app): a
    // list that could not be read is read now. The "Can't reach GeekDay" line
    // used to stay until the 5-minute poll.
    const offReach = reachability.subscribe((ok) => { if (ok && failed.current) load(); });
    // The queue may read the device after this page drew its copy.
    queue.ready().then(() => setTasks((list) => applyWaiting(list, waitingEntries()))).catch(() => {});
    return () => { off(); offReach(); };
  }, [client, load]);

  const retry = useCallback(() => {
    if (!loaded.current) setStatus('loading');
    return load();
  }, [load]);

  const patch = useCallback((id, next) => {
    writes.current += 1;
    setTasks((list) => list.map((task) => (task.id === id ? (typeof next === 'function' ? next(task) : next) : task)));
  }, []);

  /** Tick or un-tick. Resolves to the saved task; rejects (after rolling back) if the gateway refuses. */
  const toggleDone = useCallback(
    async (task) => {
      const status_ = isDone(task) ? 'pending' : 'completed';
      const optimistic = {
        ...task,
        status: status_,
        completedAt: status_ === 'completed' ? new Date().toISOString() : null,
      };
      patch(task.id, optimistic);
      try {
        const variables = { id: task.id, status: status_ };
        // With the server unreachable the tick stays as it shows and waits
        // on the device (OFFLINE_PLAN B4); the newest tick of a task wins.
        const { queued, data } = await writeOrQueue(client, {
          send: () => client.mutate({ mutation: SET_DAY_TASK_STATUS, variables, context: { timeoutMs: WRITE_TIMEOUT_MS } }),
          entry: {
            op: 'updateTaskStatus', vars: variables, mergeKey: `status:${task.id}`,
            dependsOn: isLocalId(task.id) ? [String(task.id)] : [],
            label: task.content || null, local: { task: optimistic },
          },
        });
        if (queued) return optimistic;
        const saved = data?.updateTaskStatus;
        // Ticking one occurrence of a repeating task answers with a new, real id: adopt it.
        if (saved) patch(task.id, saved);
        return saved || optimistic;
      } catch (error) {
        patch(task.id, task);
        throw error;
      }
    },
    [client, patch]
  );

  /** Move to `targetKey` (default: the day after the one on screen). Resolves to the saved task. */
  const moveTo = useCallback(
    async (task, targetKey = nextDayKey(dayKey)) => {
      const fields = dueFieldsOn(task, targetKey);
      const optimistic = { ...task, ...fields, dueDate: fields.hasDueTime ? fields.dueDate : `${fields.dueDate}T00:00:00.000Z` };
      patch(task.id, optimistic);
      try {
        const variables = { id: task.id, input: fields };
        const { queued, data } = await writeOrQueue(client, {
          send: () => client.mutate({ mutation: MOVE_DAY_TASK, variables, context: { timeoutMs: WRITE_TIMEOUT_MS } }),
          entry: {
            op: 'updateTask', vars: variables,
            dependsOn: isLocalId(task.id) ? [String(task.id)] : [],
            label: task.content || null, local: { task: optimistic },
          },
        });
        if (queued) return optimistic;
        const saved = data?.updateTask;
        if (saved) patch(task.id, saved);
        return saved || optimistic;
      } catch (error) {
        patch(task.id, task);
        throw error;
      }
    },
    [client, dayKey, patch]
  );

  /** Undo a move: give `current` back the due date `original` had (a time, a date, or none). */
  const restoreDue = useCallback(
    async (current, original) => {
      const input = { dueDate: original.dueDate || null, hasDueTime: hasDueTime(original) };
      const optimistic = { ...current, dueDate: original.dueDate || null, hasDueTime: input.hasDueTime };
      patch(current.id, optimistic);
      try {
        const variables = { id: current.id, input };
        const { queued, data } = await writeOrQueue(client, {
          send: () => client.mutate({ mutation: MOVE_DAY_TASK, variables, context: { timeoutMs: WRITE_TIMEOUT_MS } }),
          entry: {
            op: 'updateTask', vars: variables,
            dependsOn: isLocalId(current.id) ? [String(current.id)] : [],
            label: current.content || null, local: { task: optimistic },
          },
        });
        if (queued) return;
        if (data?.updateTask) patch(current.id, data.updateTask);
      } catch (error) {
        patch(current.id, current);
        throw error;
      }
    },
    [client, patch]
  );

  /** Create a task from `createTask` variables (lib/capture.js). `clientId` makes a retry a no-op. */
  const addTask = useCallback(
    async (input, clientId) => {
      const variables = { ...input, clientId };
      // With the server unreachable the task shows at once under a local id
      // and its create waits on the device (OFFLINE_PLAN B4).
      const local = localTaskFrom(input, clientId);
      const { queued, data } = await writeOrQueue(client, {
        send: () => client.mutate({ mutation: CREATE_DAY_TASK, variables, context: { timeoutMs: WRITE_TIMEOUT_MS } }),
        entry: { op: 'createTask', vars: variables, clientId, creates: local.id, label: input.content || null, local: { task: local } },
      });
      if (queued) {
        writes.current += 1;
        setTasks((list) => (list.some((task) => task.id === local.id) ? list : [...list, local]));
        return local;
      }
      const created = data?.createTask;
      if (!created) throw new Error('createTask returned no task');
      if (created.isSeriesMaster) {
        // A repeating task answers with its series row, which no list shows; read the day again for its occurrences.
        load();
      } else {
        writes.current += 1;
        setTasks((list) => (list.some((task) => task.id === created.id) ? list : [...list, created]));
      }
      return created;
    },
    [client, load]
  );

  const groups = useMemo(() => groupDayTasks(tasks, dayKey, today), [tasks, dayKey, today]);

  return { groups, status, stale, asOf, retry, toggleDone, moveTo, restoreDue, addTask };
}

/** Whether a task created or moved just now belongs on the page for `dayKey`. */
export const landsOn = (task, dayKey) => dueDayKey(task) === dayKey;
