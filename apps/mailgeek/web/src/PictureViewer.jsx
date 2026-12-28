import React from 'react';
import { Box, Dialog, IconButton, Typography } from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import FileDownloadOutlinedIcon from '@mui/icons-material/FileDownloadOutlined';
import { useBackToClose } from '@geeksuite/ui';

const SWIPE_PX = 48;
const BAR = { color: '#fff', minWidth: 44, minHeight: 44, '&.Mui-focusVisible': { outline: '2px solid #fff', outlineOffset: -2 } };

/**
 * A letter's pictures, one at a time, on the whole screen (READING_SPEC R5).
 * Arrow keys or a swipe move between them; Back, Escape or the X closes it.
 *
 * Each picture is drawn from its `/img/<token>` address: bytes the server has
 * checked are a raster picture, sent with nosniff and a CSP that allows
 * nothing. A token lasts ten minutes, so a picture opened long after its
 * letter says it could not be loaded; opening the letter again renews it.
 *
 * @param {{ name: string, url: string, index: number }[]} pictures
 * @param {number} at  which one to show first
 */
export default function PictureViewer({ pictures, at = 0, onClose, onDownload }) {
  const [shown, setShown] = React.useState(Math.min(Math.max(0, at), pictures.length - 1));
  const [failed, setFailed] = React.useState(() => new Set());
  const touch = React.useRef(null);
  useBackToClose(true, onClose);
  const many = pictures.length > 1;
  const step = (by) => setShown((i) => (i + by + pictures.length) % pictures.length);
  const picture = pictures[shown];
  if (!picture) return null;
  const onKeyDown = (e) => {
    if (!many) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); step(1); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); }
  };
  const onTouchStart = (e) => { const t = e.touches?.[0]; touch.current = t ? { x: t.clientX, y: t.clientY } : null; };
  const onTouchEnd = (e) => {
    const from = touch.current;
    const t = e.changedTouches?.[0];
    touch.current = null;
    if (!many || !from || !t) return;
    const dx = t.clientX - from.x;
    // Sideways, and more sideways than up or down: a scroll or a pinch is not a swipe.
    if (Math.abs(dx) >= SWIPE_PX && Math.abs(dx) > Math.abs(t.clientY - from.y) * 1.5) step(dx < 0 ? 1 : -1);
  };
  return (
    <Dialog open fullScreen onClose={onClose} PaperProps={{ 'aria-label': `Picture: ${picture.name}`, sx: { bgcolor: '#0B0D10', color: '#fff', backgroundImage: 'none' } }}>
      <Box onKeyDown={onKeyDown} sx={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: '4px', px: '4px', minHeight: 56, pt: 'env(safe-area-inset-top)', flexShrink: 0 }}>
          <IconButton onClick={onClose} aria-label="Close picture" autoFocus sx={BAR}><CloseIcon /></IconButton>
          <Typography noWrap sx={{ flex: 1, minWidth: 0, fontSize: '0.9375rem' }}>{picture.name}</Typography>
          {many && <Typography role="status" sx={{ flexShrink: 0, fontSize: '0.8125rem', fontVariantNumeric: 'tabular-nums', color: 'rgba(255,255,255,0.8)' }}>{shown + 1} of {pictures.length}</Typography>}
          {onDownload && <IconButton onClick={() => onDownload(picture)} aria-label={`Download ${picture.name}`} sx={BAR}><FileDownloadOutlinedIcon /></IconButton>}
        </Box>
        <Box onTouchStart={onTouchStart} onTouchEnd={onTouchEnd} data-stage
          sx={{ position: 'relative', flex: 1, minHeight: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', pb: 'env(safe-area-inset-bottom)' }}>
          {failed.has(picture.url) ? (
            <Typography role="alert" sx={{ px: '24px', textAlign: 'center', fontSize: '0.9375rem', lineHeight: 1.5 }}>
              This picture could not be loaded. Close it and open the letter again.
            </Typography>
          ) : (
            <Box component="img" key={picture.url} src={picture.url} alt={picture.name} referrerPolicy="no-referrer" draggable={false}
              onError={() => setFailed((prev) => new Set(prev).add(picture.url))}
              sx={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', userSelect: 'none' }} />
          )}
          {many && (
            <>
              <IconButton onClick={() => step(-1)} aria-label="Previous picture" sx={{ ...BAR, position: 'absolute', left: 4, top: '50%', transform: 'translateY(-50%)', bgcolor: 'rgba(0,0,0,0.45)', '&:hover': { bgcolor: 'rgba(0,0,0,0.65)' } }}><ChevronLeftIcon /></IconButton>
              <IconButton onClick={() => step(1)} aria-label="Next picture" sx={{ ...BAR, position: 'absolute', right: 4, top: '50%', transform: 'translateY(-50%)', bgcolor: 'rgba(0,0,0,0.45)', '&:hover': { bgcolor: 'rgba(0,0,0,0.65)' } }}><ChevronRightIcon /></IconButton>
            </>
          )}
        </Box>
      </Box>
    </Dialog>
  );
}
