/**
 * Task changes made while the server can't be reached (DOCS/OFFLINE_PLAN.md
 * B4, 2026-12-01): kept on the device, sent in order when it answers again.
 *
 * One queue for the signed-in person, shared by the day page and the week
 * page (`ensureTaskQueue`). The same three operations TodoGeek queues, under
 * the same names and with the same variables: `createTask`,
 * `updateTaskStatus`, `updateTask`. (The two apps do not yet share the code;
 * they share the gateway mutations and the outbox in @geeksuite/offline.)
 *
 * A task made while down has the id `local_<clientId>` until its create is
 * answered; the outbox then replaces that id in everything still waiting.
 */
import { createOutbox, isUnreachable, reachability } from '@geeksuite/offline';
import { CREATE_DAY_TASK, MOVE_DAY_TASK, SET_DAY_TASK_STATUS } from '../graphql/documents.js';
import { currentSavedCopy } from './savedCopy.js';

export const LOCAL_PREFIX = 'local_';
export const isLocalId = (id) => String(id ?? '').startsWith(LOCAL_PREFIX);
export const QUEUED_WRITE_TIMEOUT_MS = 15000;
/** A write still unanswered after this long is written to the device while it waits. */
export const JOURNAL_AFTER_MS = 1500;

let current = { copy: null, outbox: null, client: null };

async function sendEntry(entry) {
  const client = current.client;
  const context = { timeoutMs: QUEUED_WRITE_TIMEOUT_MS };
  if (entry.op === 'createTask') {
    const { data } = await client.mutate({ mutation: CREATE_DAY_TASK, variables: entry.vars, context });
    const task = data?.createTask;
    return { task, ids: task?.id && entry.creates ? { [entry.creates]: String(task.id) } : undefined };
  }
  if (entry.op === 'updateTaskStatus') {
    const { data } = await client.mutate({ mutation: SET_DAY_TASK_STATUS, variables: entry.vars, context });
    const task = data?.updateTaskStatus;
    const serverId = task?.id != null ? String(task.id) : '';
    // One occurrence of a repeating task gets its real id from its first answer.
    return { task, ids: serverId && serverId !== String(entry.vars.id) ? { [String(entry.vars.id)]: serverId } : undefined };
  }
  if (entry.op === 'updateTask') {
    const { data } = await client.mutate({ mutation: MOVE_DAY_TASK, variables: entry.vars, context });
    const task = data?.updateTask;
    const serverId = task?.id != null ? String(task.id) : '';
    return { task, ids: serverId && serverId !== String(entry.vars.id) ? { [String(entry.vars.id)]: serverId } : undefined };
  }
  throw Object.assign(new Error(`Unknown change: ${entry.op}`), { graphQLErrors: [{ message: `Unknown change: ${entry.op}` }] });
}

/** The queue for whoever is signed in on this device, or null (nobody, or tests). */
export function ensureTaskQueue(client) {
  const copy = currentSavedCopy();
  if (current.copy !== copy) {
    current.outbox?.stop();
    current = { copy, outbox: null, client };
    if (copy?.outbox) {
      current.outbox = createOutbox({ store: copy.outbox, name: 'geekday', send: sendEntry });
      current.outbox.start();
    }
  }
  if (client) current.client = client;
  return current.outbox;
}
export const currentTaskQueue = () => (current.copy === currentSavedCopy() ? current.outbox : null);

/** Did the write fail because the server could not be reached, as opposed to being refused? */
export function isQueueable(err) {
  if (!err || (Array.isArray(err.graphQLErrors) && err.graphQLErrors.length > 0)) return false;
  const net = err.networkError ?? ((err.name === 'TimeoutError' || err.timeout || err instanceof TypeError) ? err : null);
  if (!net) return false;
  if (net.statusCode === 401 || net.statusCode === 403) return false;
  return isUnreachable(net);
}

/** Should a write wait on the device instead of being tried now? */
export function mustQueue(queue) {
  if (!queue) return false;
  // Behind what is already waiting, so the order made is the order sent.
  if (queue.getState().waiting > 0) return true;
  return reachability.get() === false || (typeof navigator !== 'undefined' && navigator.onLine === false);
}

/**
 * Make the request, or queue `entry` when the server can't be reached.
 * Resolves `{ queued: true }` or `{ data }`; rejects only with a refusal.
 */
export async function writeOrQueue(client, { send, entry }) {
  const queue = ensureTaskQueue(client);
  if (mustQueue(queue)) {
    await queue.enqueue(entry);
    return { queued: true };
  }
  // A server that hangs answers nothing for the whole write timeout. A page
  // reloaded in that time used to lose the change: it was only written to
  // the device after the request had failed. So a request still out after
  // JOURNAL_AFTER_MS is written to the device now, held (not sent by the
  // queue) until this request is answered or gives up.
  let journal = null;
  const timer = queue ? setTimeout(() => { journal = queue.enqueue({ ...entry, hold: true }).catch(() => null); }, JOURNAL_AFTER_MS) : null;
  const journalled = async () => (journal ? journal : null);
  try {
    const result = await send();
    clearTimeout(timer);
    const kept = await journalled();
    if (kept) await queue.settle(kept.seq);
    return { data: result?.data };
  } catch (error) {
    clearTimeout(timer);
    const kept = await journalled();
    if (queue && isQueueable(error)) {
      reachability.report(false);
      if (kept) queue.release(kept.seq);
      else await queue.enqueue(entry);
      return { queued: true };
    }
    if (kept) await queue.settle(kept.seq);
    throw error;
  }
}

/** The row shown for a task whose create has not been sent yet. */
export function localTaskFrom(input, clientId) {
  const at = new Date().toISOString();
  const due = input.dueDate || null;
  return {
    __typename: 'Task',
    id: `${LOCAL_PREFIX}${clientId}`,
    content: input.content ?? '',
    signifier: input.signifier ?? null,
    status: 'pending',
    priority: input.priority ?? null,
    note: input.note ?? null,
    tags: input.tags ?? [],
    dueDate: due && /^\d{4}-\d{2}-\d{2}$/.test(String(due)) ? `${due}T00:00:00.000Z` : due,
    hasDueTime: typeof input.hasDueTime === 'boolean' ? input.hasDueTime : false,
    recurrenceRule: input.recurrenceRule ?? null,
    isSeriesMaster: false,
    completedAt: null,
    cancelledAt: null,
    createdAt: at,
    updatedAt: at,
    waiting: true,
  };
}

/**
 * A list as the server (or the device's copy) gave it, with every change
 * still waiting applied on top, in order. Safe to apply twice. A task the
 * list does not hold (made while down, or moved here from another day) is
 * added; the page's own grouping decides whether it belongs on it.
 */
export function applyWaiting(list, entries) {
  if (!Array.isArray(list) || !entries?.length) return list;
  let next = list;
  for (const entry of entries) {
    const local = entry.local;
    if (!local?.task) continue;
    const id = String(local.task.id);
    const has = next.some((task) => String(task.id) === id);
    next = has
      ? next.map((task) => (String(task.id) === id ? { ...task, ...local.task } : task))
      : (entry.op === 'updateTaskStatus' ? next : [...next, local.task]);
  }
  return next;
}

/** The waiting entries, for `applyWaiting`. Empty until the queue has read the device. */
export const waitingEntries = () => currentTaskQueue()?.getState().entries || [];

/** The question asked before a sign-out that would lose unsent work; '' when there is none. */
export function signOutQuestion(changes, inkPages = 0) {
  const parts = [];
  if (changes > 0) parts.push(changes === 1 ? '1 task change' : `${changes} task changes`);
  if (inkPages > 0) parts.push(inkPages === 1 ? 'ink on 1 page' : `ink on ${inkPages} pages`);
  if (!parts.length) return '';
  const one = changes + inkPages === 1;
  return `${parts.join(' and ')} ${one ? 'has' : 'have'} not been sent to GeekDay yet. Signing out now loses ${one ? 'it' : 'them'}. Sign out anyway?`;
}
