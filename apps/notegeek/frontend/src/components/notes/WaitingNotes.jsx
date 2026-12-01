/**
 * Notes with work the server has not accepted yet (DOCS/OFFLINE_PLAN.md B5).
 *
 * - A NEW note written while the server couldn't be reached has no place in
 *   the library yet: it is listed here so it can be found and opened.
 * - An edit that is waiting is counted.
 * - An edit the server refused as "changed on another device" is named: it
 *   is opened to choose which copy to keep. Any other refusal is named with
 *   its reason.
 *
 * Nothing when nothing waits.
 */
import React, { useSyncExternalStore } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { Box, Button, Typography } from '@mui/material';
import { getWaitingDrafts, sendDraftsNow, subscribeWaitingDrafts } from '../../offline/draftSender.js';
import { currentNoteActions, onNoteActionsChanged, refusedActionWords } from '../../offline/noteActions.js';

export function useWaitingDrafts() {
  return useSyncExternalStore(subscribeWaitingDrafts, getWaitingDrafts, getWaitingDrafts);
}

const NO_ACTIONS = { waiting: 0, parked: [] };
let actionsSnapshot = NO_ACTIONS;
const readActions = () => {
  const state = currentNoteActions()?.getState();
  const parked = state ? state.entries.filter((e) => e.state === 'parked') : [];
  const waiting = state?.waiting || 0;
  const same = actionsSnapshot.waiting === waiting && actionsSnapshot.parked.length === parked.length
    && actionsSnapshot.parked.every((e, i) => e.seq === parked[i].seq);
  if (!same) actionsSnapshot = waiting || parked.length ? { waiting, parked } : NO_ACTIONS;
  return actionsSnapshot;
};
/** Pins, archives and deletes waiting to be sent, and any the server refused. */
export function useWaitingActions() {
  return useSyncExternalStore(onNoteActionsChanged, readActions, readActions);
}

/** "3 other changes waiting to be sent." (pins, archives, deletes) */
export function waitingActionsWords(count) {
  return count === 1 ? '1 other change waiting to be sent.' : `${count} other changes waiting to be sent.`;
}

/** "2 notes have changes waiting to be sent." */
export function waitingNotesWords(count) {
  return count === 1 ? '1 note has changes waiting to be sent.' : `${count} notes have changes waiting to be sent.`;
}

const hrefFor = (row) => (row.noteId ? `/notes/${row.noteId}/edit` : `/notes/new?draft=${encodeURIComponent(row.key)}`);
const nameOf = (row) => row.title || row.preview || 'Untitled';

function Row({ row, note }) {
  return (
    <Box
      component={RouterLink}
      to={hrefFor(row)}
      data-waiting-note={row.key}
      sx={{ display: 'block', minHeight: 44, py: 1, px: 1, color: 'text.primary', textDecoration: 'none', borderRadius: 1, '&:hover': { bgcolor: 'action.hover' } }}
    >
      <Typography component="span" sx={{ display: 'block', fontWeight: 600, fontSize: '0.9375rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {nameOf(row)}
      </Typography>
      <Typography component="span" sx={{ display: 'block', fontSize: '0.8125rem', color: 'text.secondary' }}>{note}</Typography>
    </Box>
  );
}

export default function WaitingNotes({ sx }) {
  const { waiting, newNotes, conflicts, refused } = useWaitingDrafts();
  const actions = useWaitingActions();
  const sendAll = () => { sendDraftsNow(); currentNoteActions()?.flush(); };
  if (!waiting && !conflicts.length && !refused.length && !actions.waiting && !actions.parked.length) return null;
  const unsentNew = newNotes.filter((row) => !row.reason);
  return (
    <Box component="section" aria-label="Not sent yet" data-waiting-notes sx={sx}>
      {waiting > 0 ? (
        <Box role="status" sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 1, px: 1, color: 'text.secondary', fontSize: '0.875rem' }}>
          <span>{waitingNotesWords(waiting)}</span>
          <Button size="small" onClick={sendAll} sx={{ minHeight: 44 }}>Send now</Button>
        </Box>
      ) : null}
      {actions.waiting > 0 ? (
        <Box role="status" data-waiting-actions sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 1, px: 1, color: 'text.secondary', fontSize: '0.875rem' }}>
          <span>{waitingActionsWords(actions.waiting)}</span>
          {waiting > 0 ? null : <Button size="small" onClick={sendAll} sx={{ minHeight: 44 }}>Send now</Button>}
        </Box>
      ) : null}
      {actions.parked.map((change) => (
        <Box key={change.seq} role="alert" data-action-refused sx={{ px: 1, py: 0.5, fontSize: '0.875rem', borderLeft: '3px solid', borderColor: 'error.main', ml: 1, my: 0.5 }}>
          <span>{refusedActionWords(change)}</span>
          <Box sx={{ display: 'flex', gap: 1 }}>
            <Button size="small" onClick={() => currentNoteActions()?.retry(change.seq)} sx={{ minHeight: 44 }}>Try again</Button>
            <Button size="small" color="inherit" onClick={() => currentNoteActions()?.discard(change.seq)} sx={{ minHeight: 44 }}>Discard</Button>
          </Box>
        </Box>
      ))}
      {unsentNew.map((row) => <Row key={row.key} row={row} note="Written here, not sent yet" />)}
      {conflicts.map((row) => (
        <Box key={row.key} role="alert">
          <Row row={row} note="Changed on another device too. Open it to choose which copy to keep." />
        </Box>
      ))}
      {refused.map((row) => (
        <Box key={row.key} role="alert">
          <Row row={row} note={`Couldn’t be saved: ${String(row.reason).replace(/[.\s]+$/, '')}. Open it to try again.`} />
        </Box>
      ))}
    </Box>
  );
}
