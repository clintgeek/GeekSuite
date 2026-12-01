import React, { createContext, useContext, useState, useCallback, useRef, useMemo, useEffect } from 'react';
import { useApolloClient } from '@apollo/client';
import { localTimeZone } from '@geeksuite/task-grammar';
import { GET_ALL_TASKS } from '../graphql/queries';
import {
  CREATE_TASK, UPDATE_TASK, DELETE_TASK, UPDATE_TASK_STATUS, SAVE_DAILY_TASK_ORDER
} from '../graphql/mutations';
import { avoidUtcMidnight, dueFields, withExplicitTime } from '../utils/dueDate';
import { newClientId } from '../utils/clientId.js';
import { createOutbox, isUnreachable, reachability, requestPersistence } from '@geeksuite/offline';
import { savedCopyFor, SAVED_LIST_KEY } from '../offline/savedCopy.js';
// Pure sort module — keeps the comparator testable without this file's deps.
import { compareTasks, sortTasks } from '../utils/taskSort.js';


/**
 * How long a write may take before it is given up (plan 1.10). The request is
 * aborted and the caller told; a create is retried with the SAME clientId
 * (contract C1), so a write that did land is never made twice.
 */
export const WRITE_TIMEOUT_MS = 15000;
const WRITE_CONTEXT = { timeoutMs: WRITE_TIMEOUT_MS };

/**
 * How long the list read may take. It was unlimited, for slow phone
 * connections; but a box that is powered off does not refuse, it hangs, and
 * the list kept on the device then never said it was a copy (browser check
 * 2026-11-30). Giving up costs nothing: the kept list stays on screen with
 * the line and "Try now".
 */
export const READ_TIMEOUT_MS = 20000;

/** A write still unanswered after this long is written to the device while it waits. */
export const JOURNAL_AFTER_MS = 1500;

/** How many times a read that overlapped a local write is re-run (plan 1.9). */
export const MAX_FETCH_ATTEMPTS = 4;

/** A client id for one create (contract C1), reused on its retries. */
export { newClientId };

/** Every task entering state, with a timed 6 pm-Central instant off UTC midnight. */
const ingest = (list) => (Array.isArray(list) ? list.map(withExplicitTime) : list);

/**
 * The write's due-date fields with their flag (contract C2). A caller that
 * already says `hasDueTime` is believed (a timed value is still moved off
 * UTC midnight); one that does not gets it from the value's shape.
 */
function withDueFlag(fields) {
  if (!fields || !('dueDate' in fields)) return fields;
  if (typeof fields.hasDueTime === 'boolean') {
    return fields.hasDueTime && fields.dueDate
      ? { ...fields, dueDate: avoidUtcMidnight(fields.dueDate).toISOString?.() ?? fields.dueDate }
      : fields;
  }
  return { ...fields, ...dueFields(fields.dueDate) };
}

// Error types for better error handling
const TaskError = {
  NETWORK: 'NETWORK_ERROR',
  AUTH: 'AUTH_ERROR',
  VALIDATION: 'VALIDATION_ERROR',
  SERVER: 'SERVER_ERROR',
  UNKNOWN: 'UNKNOWN_ERROR'
};

// Loading states for different operations
export const LoadingState = {
  IDLE: 'idle',
  FETCHING: 'fetching',
  CREATING: 'creating',
  UPDATING: 'updating',
  DELETING: 'deleting',
  ERROR: 'error'
};

// compareTasks/sortTasks now live in utils/taskSort.js (imported above).
// Re-export for existing importers that pull compareTasks from this context.
export { compareTasks };

/* ---------- changes made while the server can't be reached (OFFLINE_PLAN B3) ---------- */

/** A task made while down carries this id until its create is answered. */
export const LOCAL_PREFIX = 'local_';
export const isLocalId = (id) => String(id ?? '').startsWith(LOCAL_PREFIX);

/**
 * Did this write fail because the server could not be reached (so it should
 * wait on the device), as opposed to being refused (so the person is told)?
 */
export function isQueueable(err) {
  if (!err || (Array.isArray(err.graphQLErrors) && err.graphQLErrors.length > 0)) return false;
  const net = err.networkError ?? ((err.name === 'TimeoutError' || err.timeout || err instanceof TypeError) ? err : null);
  if (!net) return false;
  if (net.statusCode === 401 || net.statusCode === 403) return false;
  return isUnreachable(net);
}

/** State keeps dates as ISO instants; a date-only one is its UTC midnight. */
const stateDate = (v) => (!v ? null
  : (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T00:00:00.000Z` : new Date(v).toISOString()));

/** The row shown for a task whose create has not been sent yet. */
function localTaskFrom(variables) {
  const at = new Date().toISOString();
  return withExplicitTime({
    __typename: 'Task',
    id: `${LOCAL_PREFIX}${variables.clientId}`,
    content: variables.content ?? '',
    signifier: variables.signifier ?? null,
    status: variables.status || 'pending',
    priority: variables.priority ?? null,
    note: variables.note ?? null,
    tags: variables.tags ?? [],
    dueDate: stateDate(variables.dueDate),
    hasDueTime: typeof variables.hasDueTime === 'boolean' ? variables.hasDueTime : null,
    timeZone: variables.timeZone ?? null,
    isBacklog: false,
    recurrenceRule: variables.recurrenceRule ?? null,
    collectionId: variables.collectionId ?? null,
    private: variables.private ?? false,
    completedAt: null,
    cancelledAt: null,
    parentTask: null,
    subtasks: [],
    createdAt: at,
    updatedAt: at,
    waiting: true,
  });
}

const sameTask = (task, taskId) => String(task?.id ?? task?._id) === String(taskId);

/** The task itself, or whichever of its steps carries `taskId`. */
const findInTask = (task, taskId) => {
  if (sameTask(task, taskId)) return task;
  const children = Array.isArray(task?.subtasks) ? task.subtasks : [];
  return children.find(child => sameTask(child, taskId)) || null;
};

/**
 * Find a task in either state shape (flat array, or object keyed by date),
 * searching one level of subtasks as well — a step is togglable, editable and
 * deletable from its parent's expanded row, so every lookup here has to be
 * able to reach it.
 */
const findTaskInState = (state, taskId) => {
  const search = (list) => {
    for (const task of list) {
      const found = findInTask(task, taskId);
      if (found) return found;
    }
    return null;
  };

  if (Array.isArray(state)) return search(state);
  if (!state || typeof state !== 'object') return null;

  for (const list of Object.values(state)) {
    if (!Array.isArray(list)) continue;
    const found = search(list);
    if (found) return found;
  }
  return null;
};

/**
 * Apply `mapper` to a task AND to each of its steps.
 *
 * A step is an ordinary task that happens to live inside its parent's
 * `subtasks` array, so every operation that can hit a top-level row can hit a
 * step too — and the parent's `2/5` chip is read straight off that array, so
 * patching the child in place is what moves the chip. The parent object is
 * only cloned when a child actually changed, which keeps React's identity
 * checks meaningful for the overwhelming majority of rows.
 *
 * Steps are NOT re-sorted: their order is the writer's, stored on the parent.
 */
const mapTaskDeep = (mapper) => (task) => {
  const mapped = mapper(task);
  const children = Array.isArray(mapped?.subtasks) ? mapped.subtasks : null;
  if (!children || children.length === 0) return mapped;

  const nextChildren = children.map(mapper);
  const changed = nextChildren.some((child, i) => child !== children[i]);
  return changed ? { ...mapped, subtasks: nextChildren } : mapped;
};

/**
 * Apply `mapper` to every task, re-sorting each list. Handles both shapes this
 * context stores tasks in: a flat array (daily/weekly) and an object keyed by
 * date (all/monthly).
 */
const mapTasksState = (state, mapper) => {
  const deep = mapTaskDeep(mapper);
  // Map first, and only pay for a re-sort (and a new array identity) when
  // something actually changed. A mutation touches one task; every list it
  // did not touch keeps its reference, and in the list it did touch every
  // other task keeps its object identity — which is what lets a memoised
  // TaskRow skip re-rendering (TODOGEEK_REVIEW §3.3).
  const mapList = (list) => {
    const mapped = list.map(deep);
    return mapped.some((task, i) => task !== list[i]) ? sortTasks(mapped) : list;
  };
  if (Array.isArray(state)) return mapList(state);
  if (!state || typeof state !== 'object') return state;

  const next = {};
  Object.entries(state).forEach(([date, list]) => {
    next[date] = Array.isArray(list) ? mapList(list) : list;
  });
  return next;
};

/**
 * Drop `taskId` from every list AND from every parent's `subtasks` array —
 * deleting a step has to move the chip it was being counted in.
 */
const removeTaskFromState = (state, taskId) => {
  const prune = (list) => list
    .filter(task => !sameTask(task, taskId))
    .map((task) => {
      const children = Array.isArray(task?.subtasks) ? task.subtasks : null;
      if (!children || !children.some(child => sameTask(child, taskId))) return task;
      return { ...task, subtasks: children.filter(child => !sameTask(child, taskId)) };
    });

  if (Array.isArray(state)) return prune(state);
  if (!state || typeof state !== 'object') return state;

  const next = {};
  Object.entries(state).forEach(([date, list]) => {
    if (!Array.isArray(list)) return;
    const pruned = prune(list);
    if (pruned.length > 0) next[date] = pruned;
  });
  return next;
};

/**
 * A complete `updateTaskStatus` payload built from what the client already
 * knows, so the optimistic layer satisfies the mutation's whole selection set
 * (`mutations.js` → UPDATE_TASK_STATUS + TaskFamily). Every field is spelled
 * out: a missing one is a console warning on every single checkbox tick.
 *
 * Returns undefined — Apollo's "no optimistic layer" — for a task we have no
 * snapshot of, and for a `virtual_` recurring occurrence, whose id is
 * synthetic. Optimistically writing `Task:virtual_…` would put an entity in
 * the cache that the server will answer under a different id.
 */
const buildOptimisticStatus = (snapshot, taskId, status, completedAt, cancelledAt) => {
  if (!snapshot || String(taskId).startsWith('virtual_')) return undefined;

  const child = (c) => ({
    __typename: 'Task',
    id: String(c?.id ?? c?._id ?? ''),
    content: c?.content ?? '',
    signifier: c?.signifier ?? null,
    status: c?.status ?? 'pending',
    priority: c?.priority ?? null,
    note: c?.note ?? null,
    tags: c?.tags ?? [],
    dueDate: c?.dueDate ?? null,
    originalDate: c?.originalDate ?? null,
    taskType: c?.taskType ?? null,
    completedAt: c?.completedAt ?? null,
    cancelledAt: c?.cancelledAt ?? null,
    createdAt: c?.createdAt ?? null,
    updatedAt: c?.updatedAt ?? null,
  });

  return {
    updateTaskStatus: {
      __typename: 'Task',
      id: String(taskId),
      content: snapshot.content ?? '',
      signifier: snapshot.signifier ?? null,
      status,
      completedAt,
      cancelledAt,
      priority: snapshot.priority ?? null,
      note: snapshot.note ?? null,
      tags: snapshot.tags ?? [],
      dueDate: snapshot.dueDate ?? null,
      hasDueTime: typeof snapshot.hasDueTime === 'boolean' ? snapshot.hasDueTime : null,
      originalDate: snapshot.originalDate ?? null,
      migratedFrom: snapshot.migratedFrom ?? null,
      migratedTo: snapshot.migratedTo ?? null,
      isBacklog: snapshot.isBacklog ?? false,
      // Every non-blocked status clears the parked fields server-side.
      blockedReason: null,
      blockedAt: null,
      private: snapshot.private ?? false,
      taskType: snapshot.taskType ?? null,
      createdAt: snapshot.createdAt ?? null,
      updatedAt: new Date().toISOString(),
      parentTask: snapshot.parentTask
        ? {
            __typename: 'Task',
            id: String(snapshot.parentTask.id ?? snapshot.parentTask._id ?? ''),
            content: snapshot.parentTask.content ?? '',
            status: snapshot.parentTask.status ?? 'pending',
          }
        : null,
      subtasks: (Array.isArray(snapshot.subtasks) ? snapshot.subtasks : []).map(child),
    },
  };
};

/**
 * A list as the server (or the device's copy) gave it, with every change
 * still waiting to be sent applied on top, in order. Safe to apply to a list
 * that already has some of them: each step states an outcome.
 */
export function applyWaiting(list, entries) {
  if (!Array.isArray(list) || !entries?.length) return list;
  let next = list;
  for (const entry of entries) {
    const local = entry.local || {};
    if (entry.op === 'createTask' && local.task) {
      if (!findTaskInState(next, local.task.id)) next = [...next, { ...local.task, parked: entry.state === 'parked' }];
    } else if (entry.op === 'updateTask' && local.patch) {
      next = mapTasksState(next, (task) => (sameTask(task, local.id) || sameTask(task, local.rawId) ? { ...task, ...local.patch } : task));
    } else if (entry.op === 'updateTaskStatus' && local.patch) {
      next = mapTasksState(next, (task) => (sameTask(task, local.id) || sameTask(task, local.rawId) ? { ...task, ...local.patch } : task));
    } else if (entry.op === 'deleteTask') {
      next = removeTaskFromState(removeTaskFromState(next, local.id), local.rawId);
    }
  }
  return next === list ? list : sortTasks(next);
}

const NOT_FOUND = /not found/i;

/** Send one waiting change. Throws what the request threw; the outbox decides what that means. */
async function sendEntry(apolloClient, entry) {
  const context = WRITE_CONTEXT;
  if (entry.op === 'createTask') {
    const response = await apolloClient.mutate({ mutation: CREATE_TASK, variables: entry.vars, context });
    const task = response.data?.createTask;
    return { task, ids: task?.id && entry.creates ? { [entry.creates]: String(task.id) } : undefined };
  }
  if (entry.op === 'updateTask') {
    const response = await apolloClient.mutate({ mutation: UPDATE_TASK, variables: entry.vars, context });
    return { task: response.data?.updateTask };
  }
  if (entry.op === 'updateTaskStatus') {
    const response = await apolloClient.mutate({ mutation: UPDATE_TASK_STATUS, variables: entry.vars, context });
    const task = response.data?.updateTaskStatus;
    const serverId = task?.id != null ? String(task.id) : '';
    // A repeating task's occurrence gets its real id from its first answer.
    return { task, ids: serverId && serverId !== String(entry.vars.id) ? { [String(entry.vars.id)]: serverId } : undefined };
  }
  if (entry.op === 'deleteTask') {
    try {
      await apolloClient.mutate({ mutation: DELETE_TASK, variables: entry.vars, context });
    } catch (err) {
      // Already gone (deleted on another device): that is what was wanted.
      const messages = (err?.graphQLErrors || []).map((e) => e?.message || '');
      if (!messages.some((m) => NOT_FOUND.test(m))) throw err;
    }
    return {};
  }
  if (entry.op === 'saveDailyOrder') {
    // Tasks made while down are in the order under their local ids until
    // their creates are answered; the outbox has replaced those by now.
    await apolloClient.mutate({ mutation: SAVE_DAILY_TASK_ORDER, variables: entry.vars, context });
    return {};
  }
  throw Object.assign(new Error(`Unknown change: ${entry.op}`), { graphQLErrors: [{ message: `Unknown change: ${entry.op}` }] });
}

const TaskContext = createContext();

/** How many changes are waiting to be sent; 0 outside the provider (signed out). */
export const useWaitingChanges = () => useContext(TaskContext)?.waiting ?? 0;

/**
 * The question asked before a sign-out that would lose unsent changes
 * (signing out removes everything this person has on the device).
 */
export function signOutQuestion(waiting) {
  if (!waiting) return '';
  const n = waiting === 1 ? '1 change has' : `${waiting} changes have`;
  return `${n} not been sent to TodoGeek yet. Signing out now loses ${waiting === 1 ? 'it' : 'them'}. Sign out anyway?`;
}

/** The queue's two doors for a write that lives outside this provider (Today's order). */
export const useChangeQueue = () => {
  const ctx = useContext(TaskContext);
  return { mustQueue: ctx?.mustQueue, queueOrder: ctx?.queueOrder };
};

export const useTaskContext = () => {
  const context = useContext(TaskContext);
  if (!context) {
    throw new Error('useTaskContext must be used within a TaskProvider');
  }
  return context;
};

/**
 * The task list behind every TodoGeek view, and every write to it.
 *
 * ## Reads never overwrite newer writes (plan 1.9)
 * A read that started before (or ran during) a local write may answer with
 * the list as it was BEFORE that write: open the app after a minute away,
 * type at once, and the big `allTasks` reply lands after the create — the new
 * task vanished until the next refresh. Every write bumps `writeSeq`; a read
 * whose window overlapped one is dropped and run again (up to
 * MAX_FETCH_ATTEMPTS), and a read that a newer read has superseded is dropped.
 *
 * ## An empty answer is double-checked (plan 1.12)
 * A non-empty list is never replaced by an empty one on a single answer: the
 * read is repeated once first. Failures are returned (`{ status: 'error' }`)
 * so the caller can say "Couldn't reach your list" instead of "Nothing due".
 *
 * ## Errors
 * `error` is set for the caller to show; this provider renders nothing of its
 * own (it sits outside the toast provider — PenContext turns `error` into a
 * toast). The retired screens' snackbar and recurring-scope dialog are gone.
 */
/** How long after the list last changed it is written to the device. */
export const SAVE_COPY_AFTER_MS = 800;

/**
 * `userId` is who is signed in; with it the list is kept on this device and
 * the app opens to that copy before (or instead of) the server's answer
 * (DOCS/OFFLINE_PLAN.md A3). Without it nothing is kept. `savedCopy` is for
 * tests.
 */
const TaskProvider = ({ children, userId = null, savedCopy = null }) => {
  const apolloClient = useApolloClient();

  // Main state
  const [tasks, setTasks] = useState([]);
  const [loading, setLoading] = useState(LoadingState.IDLE);
  const [error, setError] = useState(null);

  // Mirror of `tasks` for callbacks that must read the latest state without
  // taking a dependency on it (keeps their identity stable across re-renders).
  // Updated synchronously by `commit`, not by an effect, so a read that lands
  // in the same tick as a write sees it.
  const tasksRef = useRef(tasks);
  const commit = useCallback((updater) => {
    setTasks((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater;
      tasksRef.current = next;
      return next;
    });
  }, []);

  /* ---------- the copy on this device (OFFLINE_PLAN A3) ---------- */

  const copy = useMemo(() => savedCopy || savedCopyFor(userId), [savedCopy, userId]);
  // When the list on screen was last read from the server (ms), and whether
  // it is the device's copy with no fresh read behind it yet.
  const [listAsOf, setListAsOf] = useState(null);
  const [restored, setRestored] = useState(false);
  const readAtRef = useRef(null);
  const freshApplied = useRef(false);

  /* ---------- changes waiting to be sent (OFFLINE_PLAN B3) ---------- */

  // The latest `fetchTasks`, for the outbox's callbacks (declared below).
  const fetchRef = useRef(null);
  const sentSinceRead = useRef(0);
  const hadWaiting = useRef(false);
  const [queue, setQueue] = useState({ waiting: 0, parked: [], needsSignIn: false });
  // One queue per device store. The client is read through a ref so that a
  // new client object (or a test's stand-in, new on every render) does not
  // make a new queue: a queue that has not read the device yet knows of no
  // waiting changes, and a read applied just then would undo them on screen.
  const clientRef = useRef(apolloClient);
  clientRef.current = apolloClient;
  const outbox = useMemo(() => {
    if (!copy?.outbox) return null;
    return createOutbox({
      store: copy.outbox,
      name: 'todogeek',
      send: (entry) => sendEntry(clientRef.current, entry),
      onIds: (ids) => {
        for (const [local, real] of Object.entries(ids)) aliases.current.set(String(local), real);
        commit((prev) => mapTasksState(prev, (task) => {
          const real = ids[String(task?.id)];
          return real ? { ...task, id: real, waiting: false } : task;
        }));
      },
      onSent: (entry, result) => {
        sentSinceRead.current += 1;
        const task = withExplicitTime(result?.task);
        if (!task || task.isSeriesMaster) return;
        commit((prev) => mapTasksState(prev, (row) => (sameTask(row, task.id) ? { ...row, ...task, waiting: false } : row)));
      },
    });
  }, [copy, commit]);
  const outboxRef = useRef(outbox);
  outboxRef.current = outbox;

  useEffect(() => {
    if (!outbox) return undefined;
    const onState = (state) => {
      setQueue((prev) => {
        const parked = state.entries.filter((e) => e.state === 'parked');
        const same = prev.waiting === state.waiting && prev.needsSignIn === state.needsSignIn
          && prev.parked.length === parked.length && prev.parked.every((e, i) => e.seq === parked[i].seq);
        return same ? prev : { waiting: state.waiting, parked, needsSignIn: state.needsSignIn };
      });
      // Everything went: read the list once, for what only the server knows
      // (a repeating task's occurrences, what another device changed).
      // "Everything" includes what another tab sent for this one.
      if (state.waiting > 0) hadWaiting.current = true;
      if (!state.sending && state.waiting === 0 && (sentSinceRead.current > 0 || hadWaiting.current)) {
        sentSinceRead.current = 0;
        hadWaiting.current = false;
        fetchRef.current?.();
      }
    };
    const off = outbox.subscribe(onState);
    outbox.ready().then(onState).catch(() => {});
    outbox.start();
    return () => { off(); outbox.stop(); };
  }, [outbox]);

  /** Should this write wait on the device instead of being tried now? */
  const mustQueue = useCallback(() => {
    const box = outboxRef.current;
    if (!box) return false;
    // Behind what is already waiting, so the order made is the order sent.
    if (box.getState().waiting > 0) return true;
    return reachability.get() === false || (typeof navigator !== 'undefined' && navigator.onLine === false);
  }, []);
  const waitingEntries = useCallback(() => outboxRef.current?.getState().entries || [], []);

  /**
   * While a write's own request is out. A server that hangs answers nothing
   * for the whole write timeout, and a page reloaded in that time lost the
   * change: it was only written to the device after the request had failed.
   * So a request still unanswered after JOURNAL_AFTER_MS is written to the
   * device now, held (the queue does not send it), until the caller says how
   * the request ended:
   *   `settle()`  answered, accepted or refused: the entry goes
   *   `release()` could not reach the server: the queue has it now; resolves
   *               false if nothing had been written yet (the caller enqueues)
   */
  const journalWhile = useCallback((entry) => {
    const box = outboxRef.current;
    if (!box) return { settle: async () => {}, release: async () => false };
    let journal = null;
    const timer = setTimeout(() => { journal = box.enqueue({ ...entry, hold: true }).catch(() => null); }, JOURNAL_AFTER_MS);
    return {
      async settle() {
        clearTimeout(timer);
        const kept = journal ? await journal : null;
        if (kept) await box.settle(kept.seq);
      },
      async release() {
        clearTimeout(timer);
        const kept = journal ? await journal : null;
        if (!kept) return false;
        box.release(kept.seq);
        return true;
      },
    };
  }, []);

  // Open to the saved copy. The server's answer replaces it when it comes;
  // if that already happened, or a list is already showing, leave it alone.
  useEffect(() => {
    if (!copy) return undefined;
    let cancelled = false;
    requestPersistence();
    Promise.all([copy.get(SAVED_LIST_KEY), outbox?.ready()]).then(([saved]) => {
      if (cancelled || freshApplied.current || !saved) return;
      const list = saved.value?.tasks;
      if (!Array.isArray(list) || tasksRef.current.length > 0) return;
      const readAt = saved.value.readAt ?? saved.savedAt ?? null;
      readAtRef.current = readAt;
      commit(applyWaiting(ingest(list), waitingEntries()));
      setListAsOf(readAt);
      setRestored(true);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [copy, commit, outbox, waitingEntries]);

  // Keep the copy current with what is on screen after local changes too, so
  // a task added a minute before the server went away is in it. Only once a
  // fresh read has been applied: the device's own copy is never written back
  // over itself.
  useEffect(() => {
    if (!copy || !freshApplied.current) return undefined;
    const timer = setTimeout(() => {
      copy.put(SAVED_LIST_KEY, { tasks, readAt: readAtRef.current });
    }, SAVE_COPY_AFTER_MS);
    return () => clearTimeout(timer);
  }, [copy, tasks]);

  /* ---------- write sequencing (1.9) ---------- */

  const writeSeq = useRef(0);
  const writesInFlight = useRef(0);
  const writeWaiters = useRef([]);
  const fetchSeq = useRef(0);

  const beginWrite = useCallback(() => {
    writeSeq.current += 1;
    writesInFlight.current += 1;
  }, []);
  const endWrite = useCallback(() => {
    writeSeq.current += 1;
    writesInFlight.current = Math.max(0, writesInFlight.current - 1);
    if (writesInFlight.current === 0) {
      const waiters = writeWaiters.current;
      writeWaiters.current = [];
      waiters.forEach((resolve) => resolve());
    }
  }, []);
  const writesSettled = useCallback(() => (
    writesInFlight.current === 0
      ? Promise.resolve()
      : new Promise((resolve) => { writeWaiters.current.push(resolve); })
  ), []);

  /* ---------- status changes: one at a time per task (1.21) ---------- */

  // A quick tick then un-tick sends two mutations; their answers can arrive in
  // either order, and the later answer used to win on screen whatever the
  // server ended with. They are now sent one after the other per task, and
  // only the newest request's answer is applied. A `virtual_` occurrence
  // gets a real id from its first answer; later requests use it (`aliases`).
  const statusChains = useRef(new Map());
  const statusTickets = useRef(new Map());
  const aliases = useRef(new Map());
  const resolveId = useCallback((id) => aliases.current.get(String(id)) || id, []);

  const clearError = useCallback(() => setError(null), []);

  /**
   * Every request in this app goes through Apollo, so errors arrive as
   * ApolloError: { graphQLErrors: [...], networkError, message }.
   *
   * Records a `{ type, message }` on context state and returns the message.
   * It intentionally does NOT rethrow; callers that need the rejection to
   * propagate rethrow explicitly.
   */
  const handleApiError = useCallback((err, fallback = 'An unexpected error occurred') => {
    const gqlErrors = err?.graphQLErrors ?? [];
    const networkError = err?.networkError ?? (err?.name === 'TimeoutError' ? err : null);
    const networkGqlErrors = networkError?.result?.errors ?? [];

    let type = TaskError.UNKNOWN;
    let message = '';

    if (gqlErrors.length > 0) {
      message = gqlErrors.map((e) => e.message).filter(Boolean).join('; ');
      const code = gqlErrors[0]?.extensions?.code;
      if (code === 'UNAUTHENTICATED' || code === 'FORBIDDEN') {
        type = TaskError.AUTH;
      } else if (code === 'BAD_USER_INPUT' || code === 'GRAPHQL_VALIDATION_FAILED') {
        type = TaskError.VALIDATION;
      } else {
        type = TaskError.SERVER;
      }
    } else if (networkError) {
      message = networkGqlErrors.map((e) => e.message).filter(Boolean).join('; ');
      if (networkError.name === 'TimeoutError' || networkError.timeout) {
        type = TaskError.NETWORK;
        message = 'TodoGeek did not answer in time. Check your connection and try again.';
      } else if (networkError.statusCode === 401 || networkError.statusCode === 403) {
        type = TaskError.AUTH;
        message = message || 'Your session has expired. Please sign in again.';
      } else {
        type = TaskError.NETWORK;
        message = message || networkError.message || 'Network error — could not reach the server';
      }
    } else if (err?.message) {
      message = err.message;
    }

    const finalMessage = message || fallback;
    setError({ type, message: finalMessage });
    return finalMessage;
  }, []);

  /* ---------- reads ---------- */

  const runQuery = useCallback(async () => {
    const res = await apolloClient.query({
      query: GET_ALL_TASKS,
      fetchPolicy: 'no-cache',
      context: { timeoutMs: READ_TIMEOUT_MS },
    });
    return res.data?.allTasks || [];
  }, [apolloClient]);

  /**
   * Load a view. Resolves `{ status }`:
   *   'ok'         — applied
   *   'superseded' — a newer fetch started; this answer was dropped
   *   'stale'      — every attempt overlapped a local write; nothing applied
   *   'error'      — failed (`error` is set); the list on screen is untouched
   */
  const fetchTasks = useCallback(async () => {
    const mine = ++fetchSeq.current;
    setLoading(LoadingState.FETCHING);
    setError(null);
    let doubtedEmpty = false;
    try {
      for (let attempt = 0; attempt < MAX_FETCH_ATTEMPTS; attempt += 1) {
        // Never read across a write that is already in flight.
        await writesSettled();
        if (mine !== fetchSeq.current) return { status: 'superseded' };
        const seqAtStart = writeSeq.current;
        const responseData = await runQuery();
        if (mine !== fetchSeq.current) return { status: 'superseded' };
        // A local write began or ended while this read was out: the answer
        // may not include it. Read again.
        if (writeSeq.current !== seqAtStart || writesInFlight.current > 0) continue;
        // An empty answer for a list that is not empty is asked twice.
        const holding = Array.isArray(tasksRef.current) && tasksRef.current.length > 0;
        if (responseData.length === 0 && holding && !doubtedEmpty) {
          doubtedEmpty = true;
          continue;
        }
        commit(applyWaiting(ingest(responseData), waitingEntries()));
        freshApplied.current = true;
        readAtRef.current = Date.now();
        setListAsOf(readAtRef.current);
        setRestored(false);
        copy?.put(SAVED_LIST_KEY, { tasks: responseData, readAt: readAtRef.current });
        return { status: 'ok' };
      }
      return { status: 'stale' };
    } catch (err) {
      if (mine !== fetchSeq.current) return { status: 'superseded' };
      console.error('Error fetching tasks:', err);
      // A failed READ is not put on `error` (which PenContext turns into a
      // toast): the page says it once, in plain words, from the returned
      // status ("Couldn't reach your list." · Retry). Toasting the server's own
      // words as well said one fact twice (UX review 2026-11-18 #10).
      return { status: 'error', error: err };
    } finally {
      if (mine === fetchSeq.current) setLoading(LoadingState.IDLE);
    }
  }, [runQuery, writesSettled, commit, copy, waitingEntries]);
  fetchRef.current = fetchTasks;

  /* ---------- writes ---------- */

  /**
   * Create a task. `taskData.clientId` makes it idempotent (contract C1): a
   * caller retrying a failed or timed-out create passes the SAME clientId,
   * and the gateway hands back the task the first attempt made. One is made
   * up here when the caller sends none; it rides on the thrown error
   * (`err.clientId`) so the caller can retry with it.
   *
   * A repeating task comes back as its series MASTER, which no list shows
   * (`allTasks` returns its occurrences). It is not added to state; the
   * caller refetches to get the occurrence rows (plan 1.6).
   */
  const createTask = useCallback(async (taskData) => {
    const variables = withDueFlag({ ...taskData });
    if (!variables.clientId) variables.clientId = newClientId();
    if (variables.recurrenceRule && !variables.timeZone) {
      const zone = localTimeZone();
      if (zone) variables.timeZone = zone;
    }
    // The server can't be reached: the task is shown at once under a local
    // id, kept on the device, and sent when the server answers again.
    const localTask = localTaskFrom(variables);
    const createEntry = {
      op: 'createTask', vars: variables, clientId: variables.clientId, creates: localTask.id,
      label: variables.content, local: { task: localTask },
    };
    let journal = null;
    const queueIt = async () => {
      const task = localTask;
      commit((prev) => (Array.isArray(prev) && !findTaskInState(prev, task.id) ? sortTasks([...prev, task]) : prev));
      if (!(await journal?.release())) await outboxRef.current.enqueue(createEntry);
      return task;
    };
    if (mustQueue()) {
      setError(null);
      return queueIt();
    }
    beginWrite();
    setLoading(LoadingState.CREATING);
    setError(null);
    journal = journalWhile(createEntry);
    try {
      const response = await apolloClient.mutate({
        mutation: CREATE_TASK,
        variables,
        context: WRITE_CONTEXT,
      });
      await journal.settle();

      const createdTask = withExplicitTime(response.data?.createTask);
      if (createdTask && !createdTask.isSeriesMaster) {
        // A replayed create returns a task we may already hold: replace, never duplicate.
        commit((prevTasks) => {
          const list = Array.isArray(prevTasks) ? prevTasks : [];
          return list.some((t) => sameTask(t, createdTask.id))
            ? list.map((t) => (sameTask(t, createdTask.id) ? { ...t, ...createdTask } : t))
            : [...list, createdTask];
        });
      }
      return createdTask;
    } catch (err) {
      if (outboxRef.current && isQueueable(err)) { reachability.report(false); return queueIt(); }
      await journal.settle();
      handleApiError(err, 'Failed to create task');
      if (err && typeof err === 'object') err.clientId = variables.clientId;
      throw err;
    } finally {
      setLoading(LoadingState.IDLE);
      endWrite();
    }
  }, [apolloClient, handleApiError, beginWrite, endWrite, commit, mustQueue, journalWhile]);

  /**
   * Update a task. `options.optimistic` shows the change at once and puts the
   * row back if the server refuses (moves: swipe, pick a date, move all —
   * 3.18); without it the list changes when the answer comes.
   */
  const updateTask = useCallback(async (rawTaskId, updates, editScope = 'THIS_INSTANCE', options = {}) => {
    const taskId = resolveId(rawTaskId);
    const snapshot = options.optimistic
      ? (findTaskInState(tasksRef.current, taskId) || findTaskInState(tasksRef.current, rawTaskId))
      : null;
    let queueIt = null;
    let journal = null;
    beginWrite();
    try {
      setLoading(LoadingState.UPDATING);
      setError(null);

      const ALLOWED_UPDATE_FIELDS = [
        'content', 'signifier', 'status', 'priority', 'note',
        'tags', 'dueDate', 'isBacklog', 'recurrenceRule',
        // null files the task out of its collection; a string moves it.
        'collectionId',
        // Private: hide the words on a desktop (PrivacyContext).
        'private',
        // Contract C2, and a repeat's wall-clock zone.
        'hasDueTime', 'timeZone',
      ];
      let cleanUpdates = {};
      for (const key of ALLOWED_UPDATE_FIELDS) {
        if (key in updates) {
          cleanUpdates[key] = updates[key];
        }
      }
      cleanUpdates = withDueFlag(cleanUpdates);
      if (cleanUpdates.recurrenceRule && !cleanUpdates.timeZone) {
        const zone = localTimeZone();
        if (zone) cleanUpdates.timeZone = zone;
      }

      const patch = { ...cleanUpdates };
      if ('dueDate' in patch) patch.dueDate = stateDate(patch.dueDate);
      const applyPatch = () => commit(prev => mapTasksState(prev, task => (
        (sameTask(task, taskId) || sameTask(task, rawTaskId)) ? { ...task, ...patch } : task
      )));
      if (snapshot) applyPatch();

      // The server can't be reached: the change shows at once, is kept on
      // the device, and is sent in its turn.
      const updateEntry = {
        op: 'updateTask', vars: { id: taskId, input: cleanUpdates, editScope },
        dependsOn: isLocalId(taskId) ? [String(taskId)] : [],
        label: findTaskInState(tasksRef.current, taskId)?.content || null,
        local: { id: String(taskId), rawId: String(rawTaskId), patch },
      };
      queueIt = async () => {
        applyPatch();
        if (!(await journal?.release())) await outboxRef.current.enqueue(updateEntry);
        setLoading(LoadingState.IDLE);
        return findTaskInState(tasksRef.current, taskId) || findTaskInState(tasksRef.current, rawTaskId) || null;
      };
      if (mustQueue()) return await queueIt();

      journal = journalWhile(updateEntry);
      const response = await apolloClient.mutate({
        mutation: UPDATE_TASK,
        variables: { id: taskId, input: cleanUpdates, editScope },
        context: WRITE_CONTEXT,
      });
      await journal.settle();

      const updatedTask = withExplicitTime(response.data?.updateTask);

      // `mapTasksState` patches the task wherever it is — top-level row or one
      // of a parent's steps — and re-sorts. Merging rather than replacing also
      // keeps fields the mutation does not select (subtaskCount, originalDueDate).
      if (updatedTask) {
        commit(prev => mapTasksState(prev, task => (
          (sameTask(task, taskId) || sameTask(task, rawTaskId)) ? { ...task, ...updatedTask } : task
        )));
      }

      setLoading(LoadingState.IDLE);
      return updatedTask;
    } catch (err) {
      if (queueIt && outboxRef.current && isQueueable(err)) { reachability.report(false); return queueIt(); }
      await journal?.settle();
      if (snapshot) {
        commit(prev => mapTasksState(prev, task => (
          (sameTask(task, taskId) || sameTask(task, rawTaskId)) ? snapshot : task
        )));
      }
      handleApiError(err, 'Failed to update task');
      setLoading(LoadingState.IDLE);
      throw err;
    } finally {
      endWrite();
    }
  }, [apolloClient, handleApiError, beginWrite, endWrite, commit, resolveId, mustQueue, journalWhile]);

  /**
   * Optimistic status toggle: flip the task in local state immediately so the
   * checkbox responds instantly, then reconcile with the server response.
   * On failure the previous task object is restored and the error surfaced.
   *
   * Per task, requests go one at a time and only the newest one's answer is
   * applied (see `statusChains`). `options.editScope` is passed through for a
   * series master (ALL_INSTANCES finishes the whole series).
   */
  const updateTaskStatus = useCallback(async (taskId, newStatus, options = {}) => {
    const key = String(taskId);
    const snapshot = findTaskInState(tasksRef.current, resolveId(taskId)) || findTaskInState(tasksRef.current, taskId);
    const completedAt = newStatus === 'completed' ? new Date().toISOString() : null;
    const cancelledAt = newStatus === 'cancelled' ? new Date().toISOString() : null;
    const ticket = (statusTickets.current.get(key) || 0) + 1;
    statusTickets.current.set(key, ticket);
    const isLatest = () => statusTickets.current.get(key) === ticket;
    const isThisTask = (task, id) => sameTask(task, taskId) || sameTask(task, id);

    setError(null);
    commit(prev => mapTasksState(prev, task => (
      isThisTask(task, resolveId(taskId)) ? { ...task, status: newStatus, completedAt, cancelledAt } : task
    )));

    beginWrite();
    const prior = statusChains.current.get(key) || Promise.resolve();
    const run = prior.catch(() => {}).then(async () => {
      const id = resolveId(taskId);
      const variables = { id, status: newStatus };
      if (options.editScope) variables.editScope = options.editScope;
      // The server can't be reached: the tick stays as it shows, is kept on
      // the device, and is sent in its turn. A later tick of the same task
      // that is still waiting replaces it (the newest is what was meant).
      const statusEntry = {
        op: 'updateTaskStatus', vars: variables,
        dependsOn: isLocalId(id) ? [String(id)] : [],
        mergeKey: `status:${id}`,
        label: snapshot?.content || null,
        local: { id: String(id), rawId: key, patch: { status: newStatus, completedAt, cancelledAt } },
      };
      let journal = null;
      const queueIt = async () => {
        if (!(await journal?.release())) await outboxRef.current.enqueue(statusEntry);
        return { id, serverTask: undefined };
      };
      if (mustQueue()) return queueIt();
      // Held entries are not merged by key: a second tick made while this
      // one is still out is its own request, sent after it.
      journal = journalWhile({ ...statusEntry, mergeKey: null });
      try {
        const response = await apolloClient.mutate({
          mutation: UPDATE_TASK_STATUS,
          variables,
          // Ticking a checkbox is this app's most-repeated gesture; it must not
          // wait on a round trip. Apollo writes this layer immediately and rolls
          // the whole thing back if the mutation rejects.
          optimisticResponse: buildOptimisticStatus(snapshot, id, newStatus, completedAt, cancelledAt),
          context: WRITE_CONTEXT,
        });
        await journal.settle();
        return { id, serverTask: response.data?.updateTaskStatus };
      } catch (err) {
        if (outboxRef.current && isQueueable(err)) { reachability.report(false); return queueIt(); }
        await journal.settle();
        throw err;
      }
    });
    statusChains.current.set(key, run);

    try {
      const { id, serverTask } = await run;
      if (serverTask) {
        const serverId = String(serverTask.id ?? serverTask._id ?? '');
        if (serverId && serverId !== String(id)) {
          aliases.current.set(key, serverId);
          aliases.current.set(String(id), serverId);
        }
        commit(prev => mapTasksState(prev, task => {
          if (!isThisTask(task, id)) return task;
          // Only the newest request's answer decides what the row says; an
          // older one still hands over the real id a virtual occurrence got.
          return isLatest()
            ? withExplicitTime({ ...task, ...serverTask })
            : { ...task, id: serverTask.id ?? task.id };
        }));
      }
      if (isLatest()) setError(null);
      return serverTask;
    } catch (error) {
      if (isLatest() && snapshot) {
        // Roll back to the pre-toggle task object.
        commit(prev => mapTasksState(prev, task => (
          isThisTask(task, resolveId(taskId)) ? snapshot : task
        )));
      }
      handleApiError(error, 'Failed to update task status');
      return undefined;
    } finally {
      if (statusChains.current.get(key) === run && isLatest()) statusChains.current.delete(key);
      endWrite();
    }
  }, [apolloClient, handleApiError, beginWrite, endWrite, commit, resolveId, mustQueue, journalWhile]);

  /**
   * Delete a task. Returns TRUE only when the server confirmed it.
   *
   * `editScope` defaults to THIS_INSTANCE. (The retired screens prompted for a
   * scope here with a dialog; every live caller passes one.)
   */
  const deleteTask = useCallback(async (rawTaskId, editScopeParam = null) => {
    const taskId = resolveId(rawTaskId);
    const editScope = editScopeParam || 'THIS_INSTANCE';
    // The server can't be reached: the row goes at once and the delete waits
    // on the device. (Deleting a task that was itself never sent waits behind
    // its create, so the two cancel out on the server.)
    const deleteEntry = {
      op: 'deleteTask', vars: { id: taskId, editScope },
      dependsOn: isLocalId(taskId) ? [String(taskId)] : [],
      label: findTaskInState(tasksRef.current, taskId)?.content || null,
      local: { id: String(taskId), rawId: String(rawTaskId) },
    };
    let journal = null;
    const queueIt = async () => {
      commit(prev => removeTaskFromState(removeTaskFromState(prev, taskId), rawTaskId));
      if (!(await journal?.release())) await outboxRef.current.enqueue(deleteEntry);
      return true;
    };
    if (mustQueue()) {
      setError(null);
      return queueIt();
    }
    beginWrite();
    try {
      setLoading(LoadingState.DELETING);
      setError(null);

      journal = journalWhile(deleteEntry);
      await apolloClient.mutate({
        mutation: DELETE_TASK,
        variables: { id: taskId, editScope },
        context: WRITE_CONTEXT,
      });
      await journal.settle();

      commit(prev => removeTaskFromState(removeTaskFromState(prev, taskId), rawTaskId));
      return true;
    } catch (error) {
      if (outboxRef.current && isQueueable(error)) { reachability.report(false); return queueIt(); }
      await journal?.settle();
      handleApiError(error, 'Failed to delete task');
      return false;
    } finally {
      setLoading(LoadingState.IDLE);
      endWrite();
    }
  }, [apolloClient, handleApiError, beginWrite, endWrite, commit, resolveId, mustQueue, journalWhile]);

  /** Put the list back to what the device has, with what is still waiting on top. */
  const rebuildFromCopy = useCallback(async () => {
    const saved = await copy?.get(SAVED_LIST_KEY);
    const list = saved?.value?.tasks;
    if (Array.isArray(list)) commit(applyWaiting(ingest(list), waitingEntries()));
  }, [copy, commit, waitingEntries]);

  /**
   * Today's order, changed while the server can't be reached: kept on the
   * device and sent in its turn (the newest order for a day replaces one
   * still waiting). Resolves false when there is no device store.
   */
  const queueOrder = useCallback(async (dateKey, orderedTaskIds) => {
    if (!outboxRef.current) return false;
    await outboxRef.current.enqueue({
      op: 'saveDailyOrder', vars: { dateKey, orderedTaskIds },
      dependsOn: orderedTaskIds.filter(isLocalId).map(String),
      mergeKey: `order:${dateKey}`, label: 'the order of Today',
    });
    return true;
  }, []);

  /** A change the server refused: try it again. */
  const retryChange = useCallback((seq) => outboxRef.current?.retry(seq), []);
  /** A change the server refused: give it up. The list goes back to what the server has. */
  const discardChange = useCallback(async (seq) => {
    await outboxRef.current?.discard(seq);
    const read = await fetchRef.current?.();
    if (read?.status !== 'ok') await rebuildFromCopy();
  }, [rebuildFromCopy]);
  /** Send what is waiting now ("Try now"). */
  const sendWaiting = useCallback(() => outboxRef.current?.flush(), []);

  /**
   * Drop the not-yet-materialised occurrences of a series that fall before
   * `before` (decision D3): when the late row is finished, the misses behind
   * it are skipped — the gateway stops expanding them (`skipMissedBefore`),
   * and this keeps the list on screen from showing the next one meanwhile.
   */
  const skipEarlierOccurrences = useCallback((seriesId, before) => {
    if (!seriesId || !before) return;
    const cutoff = new Date(before).getTime();
    if (Number.isNaN(cutoff)) return;
    commit(prev => (Array.isArray(prev) ? prev.filter((t) => !(
      String(t?.id ?? '').startsWith('virtual_')
      && String(t.seriesId) === String(seriesId)
      && t.status !== 'completed' && t.status !== 'cancelled'
      && new Date(t.dueDate).getTime() < cutoff
    )) : prev));
  }, [commit]);

  const value = useMemo(() => ({
    // State
    tasks,
    loading,
    error,
    // The saved copy: when the list was last read from the server, and
    // whether what is showing is the device's copy.
    listAsOf,
    restored,
    // Changes made while the server couldn't be reached: how many are
    // waiting, and the ones it refused (`{ seq, op, label, error }`).
    waiting: queue.waiting,
    parked: queue.parked,
    needsSignIn: queue.needsSignIn,
    retryChange,
    discardChange,
    sendWaiting,
    mustQueue,
    queueOrder,

    // Error handling
    clearError,

    // Task operations
    fetchTasks,
    createTask,
    updateTask,
    updateTaskStatus,
    deleteTask,
    skipEarlierOccurrences,

    // Constants
    TaskError,
    LoadingState
  }), [
    tasks,
    loading,
    error,
    listAsOf,
    restored,
    queue,
    retryChange,
    discardChange,
    sendWaiting,
    mustQueue,
    queueOrder,
    fetchTasks,
    createTask,
    updateTask,
    updateTaskStatus,
    deleteTask,
    skipEarlierOccurrences,
    clearError
  ]);

  return (
    <TaskContext.Provider value={value}>
      {children}
    </TaskContext.Provider>
  );
};

export { TaskProvider };
export default TaskProvider;
