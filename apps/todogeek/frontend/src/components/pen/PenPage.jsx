/**
 * PenPage — the measure every view sits in: one column (`GeekContentColumn`,
 * capped and centred in the space beside the rail or sidebar), the suite's
 * 16px phone gutter. 720px at most on a desktop; 640px on a tablet, so a row
 * at 800px portrait is ~590px of words, not 780 (tablet wave 3). `dock`
 * reserves room at the bottom for the pinned add box (phone, portrait tablet).
 */
import { Box, Button } from '@mui/material';
import { GeekContentColumn, GeekLoadError, GeekSyncStatus } from '@geeksuite/ui';
import useTodoLayout from '../../hooks/useTodoLayout';

export const PEN_COLUMN = 720;
export const PEN_COLUMN_TABLET = 640;

export function usePenColumnWidth() {
  return useTodoLayout().tablet ? PEN_COLUMN_TABLET : PEN_COLUMN;
}

export default function PenPage({ children, dock = false, pen = null }) {
  const maxWidth = usePenColumnWidth();
  return (
    <GeekContentColumn
      maxWidth={maxWidth}
      data-pen-page
      sx={{
        // The phone has no cap from the column; 720 kept it centred on a wide phone-width window.
        maxWidth,
        mx: 'auto',
        px: { xs: 4, sm: 6 },
        pb: dock ? 38 : { xs: 8, md: 12 },
      }}
    >
      <PenBehindLine pen={pen} />
      {children}
    </GeekContentColumn>
  );
}

/**
 * The list could not be re-read and what is showing is the copy kept on this
 * device: say so, and from when, for as long as it is true
 * (DOCS/OFFLINE_PLAN.md A3), with how many changes are waiting to be sent
 * (B3). A change the server refused is named, with Try again and Discard.
 * Nothing when the list is current and nothing waits, or where the frame is
 * drawn without a pen (signed out, the loading fallback).
 */
export function PenBehindLine({ pen }) {
  if (!pen) return null;
  const waiting = pen.waiting || 0;
  const parked = pen.parked || [];
  const retry = () => { pen.refresh?.(); pen.sendWaiting?.(); };
  return (
    <>
      {pen.behind ? (
        <GeekSyncStatus
          data-list-behind
          appName="TodoGeek"
          what="your list"
          savedAt={pen.listAsOf ?? undefined}
          waiting={waiting}
          onRetry={retry}
        />
      ) : waiting > 0 ? (
        // The list is current as far as it goes, but changes made here have
        // not been sent yet: said for as long as it is true.
        <Box role="status" data-changes-waiting sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 1, py: 1, color: 'text.secondary', fontSize: '0.875rem' }}>
          <span>{waitingWords(waiting, pen.needsSignIn)}</span>
          {pen.needsSignIn ? null : <Button size="small" onClick={retry} sx={{ minHeight: 44 }}>Send now</Button>}
        </Box>
      ) : null}
      {parked.map((change) => (
        <Box key={change.seq} role="alert" data-change-refused sx={{ py: 1, fontSize: '0.875rem', borderLeft: '3px solid', borderColor: 'error.main', pl: 1.5, my: 0.5 }}>
          <Box component="span" sx={{ color: 'text.primary' }}>{refusedWords(change)}</Box>
          <Box sx={{ display: 'flex', gap: 1, mt: 0.5 }}>
            <Button size="small" onClick={() => pen.retryChange?.(change.seq)} sx={{ minHeight: 44 }}>Try again</Button>
            <Button size="small" color="inherit" onClick={() => pen.discardChange?.(change.seq)} sx={{ minHeight: 44 }}>Discard</Button>
          </Box>
        </Box>
      ))}
    </>
  );
}

/** "3 changes waiting to be sent." */
export function waitingWords(waiting, needsSignIn = false) {
  const n = waiting === 1 ? '1 change' : `${waiting} changes`;
  return needsSignIn ? `Sign in again to send ${n}.` : `${n} waiting to be sent.`;
}

const CHANGE_NAMES = { createTask: 'add', updateTask: 'change', updateTaskStatus: 'tick', deleteTask: 'delete', saveDailyOrder: 'save' };

/** "Couldn't delete “Call the vet”: Task is locked." A refused change is named, never dropped quietly. */
export function refusedWords(change) {
  const verb = CHANGE_NAMES[change?.op] || 'save a change to';
  const what = change?.label ? `“${change.label}”` : 'a task';
  const why = change?.error ? `: ${change.error}` : '.';
  return `Couldn’t ${verb} ${what}${why}`;
}

/**
 * Loading is a still line of grey, not a shimmer: the strike is the app's only
 * animation.
 */
export function PenLoading() {
  return (
    <Box role="status" sx={{ py: 6, pl: 5, color: 'text.secondary', fontSize: '1rem' }}>
      Opening the list…
    </Box>
  );
}

/**
 * A failed load is said, never drawn as an empty list (plan 1.12): "Nothing due
 * today" after an expired session or a dropped connection is a lie that looks
 * like good news. `onRetry` re-reads the list.
 */
export function PenLoadError({ onRetry }) {
  const { phone } = useTodoLayout();
  if (!phone) {
    // Wider than a phone: a centred state with room around it, not a small
    // line top-left in an empty page (tablet baseline, 61-load-error).
    return (
      <GeekLoadError
        data-load-error
        title="Couldn’t reach your list."
        onRetry={onRetry}
        retrySx={{ px: 4 }}
        sx={{ minHeight: '40vh', justifyContent: 'center' }}
      />
    );
  }
  return (
    <Box role="alert" data-load-error sx={{ py: 6, pl: 5, display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 3, color: 'text.primary', fontSize: '1rem' }}>
      <span>Couldn’t reach your list.</span>
      <Button onClick={onRetry} variant="outlined" sx={{ minHeight: 44, px: 4 }}>Retry</Button>
    </Box>
  );
}
