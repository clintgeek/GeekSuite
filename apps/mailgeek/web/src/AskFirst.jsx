import React from 'react';
import { Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Typography } from '@mui/material';
import { useBackToClose } from '@geeksuite/ui';

/**
 * One question before something that cannot be taken back (Empty Trash,
 * a one-click unsubscribe). Cancel, Escape, a click beside it and the phone's
 * Back all mean no.
 */
export default function AskFirst({ open, title, children, yes, danger = false, busy = false, onYes, onNo }) {
  useBackToClose(open, () => { if (!busy) onNo(); });
  // The words stay while the dialog fades out.
  const last = React.useRef({ title, children, yes });
  if (open) last.current = { title, children, yes };
  return (
    <Dialog open={open} onClose={busy ? undefined : onNo} fullWidth maxWidth="xs" aria-labelledby="ask-first-title">
      <DialogTitle id="ask-first-title">{last.current.title}</DialogTitle>
      <DialogContent><Typography variant="body2">{last.current.children}</Typography></DialogContent>
      <DialogActions>
        <Button onClick={onNo} disabled={busy} sx={{ minHeight: 44 }}>Cancel</Button>
        <Button onClick={onYes} disabled={busy} color={danger ? 'error' : 'primary'} startIcon={busy ? <CircularProgress size={16} color="inherit" /> : null} sx={{ minHeight: 44 }}>{last.current.yes}</Button>
      </DialogActions>
    </Dialog>
  );
}
