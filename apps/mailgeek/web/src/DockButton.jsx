import React from 'react';
import { Box, ButtonBase } from '@mui/material';
import { alpha } from '@mui/material/styles';
import { useAirmail } from './theme/airmail.js';

/**
 * A button in a bar at the foot of the phone's screen: the icon with a short
 * word under it, because a finger gets no tooltip and several of these icons
 * are easy to mix up. `label` is the full accessible name ("Move 3 selected
 * to Trash"); `text` is the word on show ("Trash") and is part of that name.
 */
export default function DockButton({ label, text, onClick, disabled = false, color, keys, children }) {
  const a = useAirmail();
  return (
    <ButtonBase
      onClick={onClick} disabled={disabled} aria-label={label} aria-keyshortcuts={keys || undefined}
      sx={{
        flex: '1 1 0', minWidth: 44, minHeight: 48, px: '2px', display: 'flex', flexDirection: 'column', gap: '2px',
        borderRadius: '8px', color: color || 'inherit',
        '&.Mui-disabled': { opacity: 0.38 },
        '&.Mui-focusVisible': { outline: `2px solid ${a.accent}`, outlineOffset: -2 },
        '@media (hover: hover)': { '&:hover': { bgcolor: alpha(a.ink, 0.04) } },
      }}
    >
      {children}
      <Box component="span" aria-hidden sx={{ fontSize: '0.6875rem', lineHeight: 1.2, fontWeight: 600, letterSpacing: 0, whiteSpace: 'nowrap' }}>{text}</Box>
    </ButtonBase>
  );
}
