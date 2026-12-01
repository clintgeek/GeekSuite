/**
 * Changes made while the server couldn't be reached (DOCS/OFFLINE_PLAN.md
 * B4): how many are waiting to be sent, and any the server refused, named,
 * with "Try again" and "Discard". Nothing when neither is true.
 *
 * The day and week pages already have a line for "this is a kept copy"
 * (`stale`); when that line is showing it carries the count itself
 * (`useWaitingChanges().waiting`), and this component only adds the refusals.
 */
import React, { useEffect, useState } from 'react';
import { Box, Button } from '@mui/material';
import { useApolloClient } from '@apollo/client';
import { ensureTaskQueue } from '../offline/taskQueue.js';

const NONE = { waiting: 0, parked: [], needsSignIn: false, queue: null };

/** `{ waiting, parked, needsSignIn, queue }` for the signed-in person's queue. */
export function useWaitingChanges() {
  const client = useApolloClient();
  const [state, setState] = useState(NONE);
  useEffect(() => {
    const queue = ensureTaskQueue(client);
    if (!queue) { setState(NONE); return undefined; }
    const read = (s) => setState((prev) => {
      const parked = s.entries.filter((e) => e.state === 'parked');
      const same = prev.queue === queue && prev.waiting === s.waiting && prev.needsSignIn === s.needsSignIn
        && prev.parked.length === parked.length && prev.parked.every((e, i) => e.seq === parked[i].seq);
      return same ? prev : { waiting: s.waiting, parked, needsSignIn: s.needsSignIn, queue };
    });
    const off = queue.subscribe(read);
    queue.ready().then(read).catch(() => {});
    return off;
  }, [client]);
  return state;
}

/** "3 changes waiting to be sent." */
export function waitingWords(waiting, needsSignIn = false) {
  const n = waiting === 1 ? '1 change' : `${waiting} changes`;
  return needsSignIn ? `Sign in again to send ${n}.` : `${n} waiting to be sent.`;
}

const NAMES = { createTask: 'add', updateTask: 'move', updateTaskStatus: 'tick' };

/** "Couldn't move “Call the vet”: Task not found" */
export function refusedWords(change) {
  const verb = NAMES[change?.op] || 'save a change to';
  const what = change?.label ? `“${change.label}”` : 'a task';
  return `Couldn’t ${verb} ${what}${change?.error ? `: ${change.error}` : '.'}`;
}

/**
 * @param {boolean} stale   – the page's own "kept copy" line is showing (it has the count)
 * @param {() => void} onChanged – after a discard: read the list again
 */
export default function WaitingChanges({ stale = false, onChanged, sx }) {
  const { waiting, parked, needsSignIn, queue } = useWaitingChanges();
  if (!queue || (!parked.length && (stale || waiting === 0))) return null;
  return (
    <Box sx={sx}>
      {!stale && waiting > 0 ? (
        <Box role="status" data-testid="changes-waiting" sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 1, color: 'text.secondary', fontSize: '0.8125rem' }}>
          <Box sx={{ flex: 1 }}>{waitingWords(waiting, needsSignIn)}</Box>
          {needsSignIn ? null : <Button size="small" onClick={() => queue.flush()} sx={{ minHeight: 44 }}>Send now</Button>}
        </Box>
      ) : null}
      {parked.map((change) => (
        <Box key={change.seq} role="alert" data-testid="change-refused" sx={{ fontSize: '0.8125rem', borderLeft: '3px solid', borderColor: 'error.main', pl: 1.5, my: 0.5 }}>
          <Box component="span">{refusedWords(change)}</Box>
          <Box sx={{ display: 'flex', gap: 1 }}>
            <Button size="small" onClick={() => queue.retry(change.seq)} sx={{ minHeight: 44 }}>Try again</Button>
            <Button size="small" color="inherit" onClick={async () => { await queue.discard(change.seq); onChanged?.(); }} sx={{ minHeight: 44 }}>Discard</Button>
          </Box>
        </Box>
      ))}
    </Box>
  );
}
