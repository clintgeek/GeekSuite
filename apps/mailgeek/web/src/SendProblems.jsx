/**
 * The list of sends that need a look (sendProblems.js): ones that may or may
 * not have gone out, ones the mail server refused, and ones whose copy never
 * reached Sent. Read-only: the only button hides a row on this device.
 */
import React from 'react';
import {
  Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, Stack, Typography, useMediaQuery,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import { describe } from './sendProblems.js';
import { shortDate } from './format.js';
import { useBackToClose } from '@geeksuite/ui';
import { useAirmail } from './theme/airmail.js';

const SEVERITY = { uncertain: 'warning', failed: 'error', copy_lost: 'info' };

/**
 * @param {{ open: boolean, problems: ReturnType<import('./sendProblems.js').problemRows>, onDismiss: (clientId: string) => void, onClose: () => void }} props
 */
export default function SendProblems({ open, problems, onDismiss, onClose }) {
  const phone = !useMediaQuery('(min-width:900px)');
  const a = useAirmail();
  // The phone's Back closes this list; it does not leave the app (F1).
  useBackToClose(open, onClose);
  return (
    <Dialog open={open} fullScreen={phone} fullWidth maxWidth="sm" onClose={onClose} aria-labelledby="send-problems-title">
      <DialogTitle id="send-problems-title" sx={{ display: 'flex', alignItems: 'center', gap: '8px', pr: '8px', pt: phone ? 'calc(12px + env(safe-area-inset-top))' : '12px', pb: '12px' }}>
        <Box component="span" sx={{ flex: 1 }}>Sending problems</Box>
        <IconButton onClick={onClose} aria-label="Close" sx={{ width: 44, height: 44, color: a.ink2 }}><CloseIcon /></IconButton>
      </DialogTitle>
      <DialogContent dividers>
        {problems.length === 0 ? (
          <Typography sx={{ color: a.ink2 }}>Nothing needs a look.</Typography>
        ) : (
          <Stack component="ul" sx={{ listStyle: 'none', m: 0, p: 0, gap: '12px' }}>
            {problems.map((p) => (
              <Box component="li" key={p.clientId}>
                <Alert
                  severity={SEVERITY[p.kind]}
                  action={<Button color="inherit" size="small" onClick={() => onDismiss(p.clientId)} sx={{ minHeight: 44, whiteSpace: 'nowrap' }}>Dismiss</Button>}
                >
                  <Typography sx={{ fontSize: '0.875rem', lineHeight: 1.45 }}>{p.text}</Typography>
                  <Typography component="div" sx={{ mt: '4px', fontSize: '0.75rem', color: a.ink2, wordBreak: 'break-word' }}>
                    {[p.when ? shortDate(p.when) : '', describe(p)].filter(Boolean).join(' · ')}
                  </Typography>
                </Alert>
              </Box>
            ))}
          </Stack>
        )}
      </DialogContent>
      <DialogActions sx={{ px: '16px', pt: '8px', pb: phone ? 'calc(8px + env(safe-area-inset-bottom))' : '12px' }}>
        <Button onClick={onClose} sx={{ minHeight: 44 }}>Close</Button>
      </DialogActions>
    </Dialog>
  );
}
