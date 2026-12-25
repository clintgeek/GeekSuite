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

const SEVERITY = { uncertain: 'warning', failed: 'error', copy_lost: 'info' };

/**
 * @param {{ open: boolean, problems: ReturnType<import('./sendProblems.js').problemRows>, onDismiss: (clientId: string) => void, onClose: () => void }} props
 */
export default function SendProblems({ open, problems, onDismiss, onClose }) {
  const phone = !useMediaQuery('(min-width:900px)');
  return (
    <Dialog open={open} fullScreen={phone} fullWidth maxWidth="sm" onClose={onClose} aria-labelledby="send-problems-title">
      <DialogTitle id="send-problems-title" sx={{ display: 'flex', alignItems: 'center', gap: 2, pr: 2 }}>
        <Box component="span" sx={{ flex: 1 }}>Sending problems</Box>
        <IconButton onClick={onClose} aria-label="Close" sx={{ width: 44, height: 44 }}><CloseIcon /></IconButton>
      </DialogTitle>
      <DialogContent dividers>
        {problems.length === 0 ? (
          <Typography color="text.secondary">Nothing needs a look.</Typography>
        ) : (
          <Stack spacing={3} component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>
            {problems.map((p) => (
              <Box component="li" key={p.clientId}>
                <Alert
                  severity={SEVERITY[p.kind]}
                  action={<Button color="inherit" size="small" onClick={() => onDismiss(p.clientId)} sx={{ minHeight: 44, whiteSpace: 'nowrap' }}>Got it</Button>}
                >
                  <Typography variant="body2">{p.text}</Typography>
                  <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 1, wordBreak: 'break-word' }}>
                    {[p.when ? shortDate(p.when) : '', describe(p)].filter(Boolean).join(' · ')}
                  </Typography>
                </Alert>
              </Box>
            ))}
          </Stack>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2 }}>
        <Button onClick={onClose} sx={{ minHeight: 44 }}>Close</Button>
      </DialogActions>
    </Dialog>
  );
}
