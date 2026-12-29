import React from 'react';
import { Box, Dialog, IconButton, Stack, Typography } from '@mui/material';
import CloseFullscreenIcon from '@mui/icons-material/CloseFullscreen';
import { useBackToClose } from '@geeksuite/ui';
import MessageBody from './MessageBody.jsx';
import { useAirmail } from './theme/airmail.js';
import { TAP } from './shared.js';

/**
 * One HTML letter alone over the whole screen, edge to edge (READING_SPEC R6).
 * The same sandboxed frame as the reader's, with nothing around it but the
 * subject and the way out. Back closes it.
 */
export default function LetterFullScreen({ open, onClose, subject, html }) {
  const a = useAirmail();
  useBackToClose(open, onClose);
  return (
    <Dialog open={open} onClose={onClose} fullScreen aria-labelledby="letter-full-title"
      PaperProps={{ sx: { bgcolor: a.paper, color: a.ink, backgroundImage: 'none', display: 'flex', flexDirection: 'column' } }}>
      <Stack direction="row" alignItems="center" sx={{
        flexShrink: 0, gap: '4px', px: '4px', minHeight: 52, borderBottom: `1px solid ${a.rule}`,
        pt: 'env(safe-area-inset-top)', pl: 'calc(4px + env(safe-area-inset-left))', pr: 'calc(12px + env(safe-area-inset-right))',
      }}>
        <IconButton onClick={onClose} aria-label="Leave full screen" sx={{ ...TAP, color: a.ink }}><CloseFullscreenIcon /></IconButton>
        <Typography id="letter-full-title" component="h2" noWrap sx={{ flex: 1, minWidth: 0, fontSize: '0.9375rem', fontWeight: 600 }}>
          {subject || '(no subject)'}
        </Typography>
      </Stack>
      <Box tabIndex={0} role="region" aria-label="Letter, full screen" sx={{
        flex: 1, minHeight: 0, overflowY: 'auto', overscrollBehavior: 'contain',
        pl: 'env(safe-area-inset-left)', pr: 'env(safe-area-inset-right)', pb: 'env(safe-area-inset-bottom)',
        '&:focus-visible': { outline: `2px solid ${a.accent}`, outlineOffset: -2 },
      }}>
        {open && <MessageBody html={html} bare />}
      </Box>
    </Dialog>
  );
}
