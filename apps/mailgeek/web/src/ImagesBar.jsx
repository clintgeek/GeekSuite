import React from 'react';
import { Box, Button, Stack, Typography } from '@mui/material';
import ImageNotSupportedOutlinedIcon from '@mui/icons-material/ImageNotSupportedOutlined';
import { useAirmail } from './theme/airmail.js';

/**
 * "N images hidden · Show images · Always for <sender>" (INBOX_SPEC §4.2
 * item 3). A quiet line on the sheet tint above the letter, not an alert:
 * hidden images are the normal state, not a problem.
 *
 * One line, phone included (M3): the count, then "Show" and "Always", each at
 * least 44px tall. The phone shows only those short words; a wider screen
 * adds "images" and the sender. The full wording is each button's accessible
 * name at every width, and a long address is cut with an ellipsis.
 * "Always" is shown only when the server can keep the list (mirror on) and
 * the message has a sender address.
 */
export default function ImagesBar({ count, sender, canAlways, busy = false, onShow, onAlways }) {
  const a = useAirmail();
  if (!count) return null;
  const btn = {
    minHeight: 44, px: '12px', borderRadius: '8px', textTransform: 'none', fontWeight: 600,
    fontSize: '0.875rem', color: a.accent, maxWidth: '100%', justifyContent: 'flex-start',
    '@media (hover: hover)': { '&:hover': { bgcolor: 'transparent', color: a.accentPress, textDecoration: 'underline' } },
  };
  // Words a narrow screen leaves out. They stay in the accessible name.
  const wideOnly = { display: { xs: 'none', sm: 'inline' } };
  return (
    <Stack
      role="region"
      aria-label="Hidden images"
      direction="row"
      alignItems="center"
      sx={{
        mb: '12px', pl: '12px', pr: '4px', py: '2px', gap: '4px',
        bgcolor: a.sheet, border: `1px solid ${a.rule}`, borderRadius: '8px', color: a.ink2,
      }}
    >
      <Stack direction="row" alignItems="center" sx={{ gap: '8px', minHeight: 44, flex: '1 1 auto', minWidth: 0 }}>
        <ImageNotSupportedOutlinedIcon aria-hidden sx={{ fontSize: 18, flexShrink: 0 }} />
        <Typography noWrap sx={{ fontSize: '0.875rem', lineHeight: 1.4, color: a.ink2 }}>
          {count} image{count === 1 ? '' : 's'} hidden
        </Typography>
      </Stack>
      <Stack direction="row" alignItems="center" sx={{ gap: '4px', minWidth: 0, flex: '0 1 auto' }}>
        <Button variant="text" onClick={onShow} disabled={busy} aria-label="Show images" sx={{ ...btn, flexShrink: 0 }}>
          Show<Box component="span" data-wide-only sx={wideOnly}>&nbsp;images</Box>
        </Button>
        {canAlways && sender && (
          <Button variant="text" onClick={onAlways} disabled={busy} aria-label={`Always show images from ${sender}`} title={`Always show images from ${sender}`} sx={{ ...btn, minWidth: 0 }}>
            <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>
              Always<Box component="span" data-wide-only sx={wideOnly}> for {sender}</Box>
            </Box>
          </Button>
        )}
      </Stack>
    </Stack>
  );
}
