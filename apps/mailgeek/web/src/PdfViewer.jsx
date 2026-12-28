import React from 'react';
import { Box, Button, CircularProgress, Dialog, IconButton, Typography } from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import AddIcon from '@mui/icons-material/Add';
import RemoveIcon from '@mui/icons-material/Remove';
import FileDownloadOutlinedIcon from '@mui/icons-material/FileDownloadOutlined';
import { useBackToClose } from '@geeksuite/ui';
import { ZOOMS, drawWidth, pagesToDrop } from './pdfOptions.js';

const BAR = { color: '#fff', minWidth: 44, minHeight: 44, '&.Mui-focusVisible': { outline: '2px solid #fff', outlineOffset: -2 }, '&.Mui-disabled': { color: 'rgba(255,255,255,0.35)' } };
const loadEngine = () => import('./pdfEngine.js');

/**
 * A PDF from a letter, drawn in the app (READING_SPEC R5). Each page is a
 * canvas: a picture of the page. Nothing in the PDF is run, and it has no
 * links to follow or forms to fill here.
 *
 * `load()` → the file's bytes (through the attachment route: session, passkey
 * and owner as for any read). `engine()` → the library, asked for only now.
 * Pages are drawn as they come into view, and the ones scrolled far away
 * give their drawing back, so a long PDF does not fill a phone's memory.
 */
export default function PdfViewer({ name, load, onClose, onDownload, engine = loadEngine }) {
  const [state, setState] = React.useState({ phase: 'loading' });
  const [zoom, setZoom] = React.useState(0);
  const doc = React.useRef(null);
  const scroller = React.useRef(null);
  const canvases = React.useRef(new Map());
  const drawn = React.useRef(new Map()); // page → the width it was drawn at
  const drawing = React.useRef(new Set());
  const seen = React.useRef(new Set());
  useBackToClose(true, onClose);

  React.useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [lib, bytes] = await Promise.all([engine(), load()]);
        const data = new Uint8Array(bytes instanceof Blob ? await bytes.arrayBuffer() : bytes);
        const opened = await lib.openPdf(data);
        if (!alive) { opened.close(); return; }
        doc.current = opened;
        const first = await opened.size(1);
        if (alive) setState({ phase: 'ready', pages: opened.pages, ratio: first.height / first.width });
      } catch {
        if (alive) setState({ phase: 'failed' });
      }
    })();
    return () => { alive = false; doc.current?.close(); doc.current = null; };
  // The file is opened once for the life of this viewer.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const drawPage = React.useCallback(async (n) => {
    const canvas = canvases.current.get(n);
    const opened = doc.current;
    if (!canvas || !opened || drawing.current.has(n)) return;
    const wide = drawWidth(canvas.clientWidth || canvas.parentElement?.clientWidth || 800, window.devicePixelRatio);
    if (drawn.current.get(n) === wide) return;
    drawing.current.add(n);
    try {
      for (const far of pagesToDrop([...drawn.current.keys()], n)) {
        const c = canvases.current.get(far);
        if (c) { c.width = 0; c.height = 0; }
        drawn.current.delete(far);
      }
      await opened.draw(n, canvas, wide);
      drawn.current.set(n, wide);
    } catch {
      drawn.current.delete(n); // left blank; it is tried again when it next comes into view
    } finally {
      drawing.current.delete(n);
    }
  }, []);

  // Draw what is in view. Where the browser cannot say what is in view, draw the first pages.
  React.useEffect(() => {
    if (state.phase !== 'ready') return undefined;
    if (typeof IntersectionObserver === 'undefined') {
      for (let n = 1; n <= Math.min(state.pages, 3); n += 1) { seen.current.add(n); drawPage(n); }
      return undefined;
    }
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const n = Number(e.target.dataset.page);
        if (e.isIntersecting) { seen.current.add(n); drawPage(n); } else seen.current.delete(n);
      }
    }, { root: scroller.current, rootMargin: '600px 0px' });
    for (const c of canvases.current.values()) io.observe(c);
    return () => io.disconnect();
  }, [state, drawPage]);

  // A new zoom: the pages in view are drawn again at the new size.
  React.useEffect(() => {
    if (state.phase !== 'ready') return;
    for (const n of seen.current) drawPage(n);
  }, [zoom, state.phase, drawPage]);

  const scale = ZOOMS[zoom];
  return (
    <Dialog open fullScreen onClose={onClose} PaperProps={{ 'aria-label': `PDF: ${name}`, sx: { bgcolor: '#0B0D10', color: '#fff', backgroundImage: 'none' } }}>
      <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: '4px', px: '4px', minHeight: 56, pt: 'env(safe-area-inset-top)', flexShrink: 0 }}>
          <IconButton onClick={onClose} aria-label="Close PDF" autoFocus sx={BAR}><CloseIcon /></IconButton>
          <Typography noWrap sx={{ flex: 1, minWidth: 0, fontSize: '0.9375rem' }}>{name}</Typography>
          {state.phase === 'ready' && (
            <>
              <Typography sx={{ flexShrink: 0, fontSize: '0.8125rem', color: 'rgba(255,255,255,0.8)', display: { xs: 'none', sm: 'block' } }}>{state.pages} page{state.pages === 1 ? '' : 's'}</Typography>
              <IconButton onClick={() => setZoom((z) => Math.max(0, z - 1))} disabled={zoom === 0} aria-label="Smaller" sx={BAR}><RemoveIcon /></IconButton>
              <IconButton onClick={() => setZoom((z) => Math.min(ZOOMS.length - 1, z + 1))} disabled={zoom === ZOOMS.length - 1} aria-label="Larger" sx={BAR}><AddIcon /></IconButton>
            </>
          )}
          {onDownload && <IconButton onClick={onDownload} aria-label={`Download ${name}`} sx={BAR}><FileDownloadOutlinedIcon /></IconButton>}
        </Box>
        <Box ref={scroller} data-pdf-pages tabIndex={0} role="region" aria-label="Pages" sx={{ '&:focus-visible': { outline: '2px solid #fff', outlineOffset: -2 }, flex: 1, minHeight: 0, overflow: 'auto', WebkitOverflowScrolling: 'touch', pb: 'env(safe-area-inset-bottom)' }}>
          {state.phase === 'loading' && (
            <Box role="status" sx={{ height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '12px' }}>
              <CircularProgress size={28} sx={{ color: '#fff' }} />
              <Typography sx={{ fontSize: '0.875rem' }}>Opening the PDF…</Typography>
            </Box>
          )}
          {state.phase === 'failed' && (
            <Box role="alert" sx={{ height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '16px', px: '24px', textAlign: 'center' }}>
              <Typography sx={{ fontSize: '0.9375rem', lineHeight: 1.5 }}>This PDF could not be shown here.</Typography>
              {onDownload && <Button variant="outlined" onClick={onDownload} sx={{ minHeight: 44, color: '#fff', borderColor: 'rgba(255,255,255,0.6)' }}>Download it instead</Button>}
            </Box>
          )}
          {state.phase === 'ready' && (
            <Box sx={{ width: `calc(min(100%, 960px) * ${scale})`, mx: 'auto', p: '8px', boxSizing: 'border-box', display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {Array.from({ length: state.pages }, (_, i) => i + 1).map((n) => (
                <Box component="canvas" key={n} data-page={n} role="img" aria-label={`Page ${n} of ${state.pages}`}
                  ref={(el) => { if (el) canvases.current.set(n, el); else canvases.current.delete(n); }}
                  sx={{ display: 'block', width: '100%', aspectRatio: `1 / ${state.ratio}`, bgcolor: '#fff', borderRadius: '2px' }} />
              ))}
            </Box>
          )}
        </Box>
      </Box>
    </Dialog>
  );
}
