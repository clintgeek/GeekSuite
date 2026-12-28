import React from 'react';
import { Box, ButtonBase, CircularProgress, Stack, Typography } from '@mui/material';
import AttachFileIcon from '@mui/icons-material/AttachFile';
import FileDownloadOutlinedIcon from '@mui/icons-material/FileDownloadOutlined';
import PictureAsPdfOutlinedIcon from '@mui/icons-material/PictureAsPdfOutlined';
import { useAirmail } from './theme/airmail.js';
import { downloadAttachment } from './api.js';
import { saveName, sizeText } from './format.js';
import PictureViewer from './PictureViewer.jsx';
import PdfViewer from './PdfViewer.jsx';

/** Hand the bytes to the browser as a file to save. Never opened, never shown. */
function saveBlob(blob, name) {
  const file = new Blob([blob], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * The letter's files (F6, INBOX_SPEC \u00a74.2 item 7). Each is a button that
 * downloads the file through the app's own API client, so the session, its
 * refresh and the passkey gate apply as for any other read; the browser then
 * saves the bytes.
 * A file with no `index` (an older server) is listed but cannot be downloaded.
 *
 * Pictures (READING_SPEC R5): a file the server marks `preview: 'image'`, with
 * a `previewUrl`, also shows as a thumbnail over the list, and a tap opens it
 * on the whole screen. The server decides that from the file's bytes; a name
 * or a type the sender wrote is never what makes a file a picture here. Every
 * A PDF the server marks `preview: 'pdf'` opens in the app too (PdfViewer):
 * its bytes come through the same download route as a save does.
 * Every other kind of file is download only, and Download stays on every file.
 */
export default function Attachments({ folder, uid, files, onError, pdfEngine }) {
  const a = useAirmail();
  const [busy, setBusy] = React.useState(null);
  const alive = React.useRef(true);
  React.useEffect(() => () => { alive.current = false; }, []);
  // The picture on the whole screen: its place among this letter's pictures, or null.
  const [viewing, setViewing] = React.useState(null);
  // The PDF open on the whole screen: the file's entry, or null.
  const [reading, setReading] = React.useState(null);
  // A thumbnail that would not load (its ten-minute token ran out) is not drawn; the file is still in the list.
  const [dead, setDead] = React.useState(() => new Set());
  if (!files?.length) return null;
  const pictures = files
    .filter((f) => f.preview === 'image' && typeof f.previewUrl === 'string' && !dead.has(f.previewUrl))
    .map((f) => ({ name: f.filename || 'picture', url: f.previewUrl, index: f.index, size: f.size }));
  // A file drawn as a thumbnail is not listed a second time; one whose thumbnail would not load still is.
  const drawn = new Set(pictures.map((p) => p.index));
  const listed = files.filter((f) => !drawn.has(f.index));
  const download = async (att) => {
    if (busy !== null) return;
    setBusy(att.index);
    try {
      saveBlob(await downloadAttachment(folder, uid, att.index), saveName(att.filename));
    } catch (err) {
      const status = err?.response?.status;
      onError?.(status === 413 ? 'This file is too large to download here.'
        : status === 429 ? 'Another download is still running. Try again in a moment.'
          : 'Could not download the file. Try again.');
    } finally {
      if (alive.current) setBusy(null);
    }
  };
  return (
    <>
    {pictures.length > 0 && (
      <Stack component="ul" aria-label="Pictures" direction="row" sx={{ listStyle: 'none', p: 0, m: 0, mb: '12px', gap: '8px', flexWrap: 'wrap' }}>
        {pictures.map((p, i) => (
          <Box component="li" key={p.url} sx={{ display: 'flex' }}>
            <ButtonBase onClick={() => setViewing(i)} aria-label={`Open picture ${p.name}`}
              sx={{ width: 96, height: 96, borderRadius: '8px', overflow: 'hidden', border: `1px solid ${a.rule}`, bgcolor: a.sheet,
                '&.Mui-focusVisible': { outline: `2px solid ${a.accent}`, outlineOffset: 2 }, '@media (hover: hover)': { '&:hover': { borderColor: a.accent } } }}>
              <Box component="img" src={p.url} alt="" loading="lazy" referrerPolicy="no-referrer" draggable={false}
                onError={() => setDead((prev) => new Set(prev).add(p.url))}
                sx={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
            </ButtonBase>
          </Box>
        ))}
      </Stack>
    )}
    {viewing !== null && pictures.length > 0 && (
      <PictureViewer pictures={pictures} at={viewing} onClose={() => setViewing(null)}
        onDownload={folder != null && uid != null ? (p) => download({ index: p.index, filename: p.name }) : undefined} />
    )}
    {reading && (
      <PdfViewer name={reading.filename || 'attachment'} load={() => downloadAttachment(folder, uid, reading.index)} engine={pdfEngine}
        onClose={() => setReading(null)} onDownload={() => download(reading)} />
    )}
    {listed.length > 0 && (
    <Stack component="ul" aria-label="Attachments" direction="row" alignItems="center" sx={{ listStyle: 'none', p: 0, m: 0, mb: '12px', gap: '8px', flexWrap: 'wrap', color: a.ink2 }}>
      {listed.map((att, i) => {
        const name = att.filename || 'attachment';
        const size = sizeText(att.size);
        const can = Number.isInteger(att.index) && folder != null && uid != null;
        const chip = { display: 'inline-flex', alignItems: 'center', gap: '6px', maxWidth: '100%', minHeight: 44, pl: '8px', pr: '12px', border: `1px solid ${a.rule}`, borderRadius: '8px', bgcolor: a.sheet, color: a.ink2, textAlign: 'left' };
        const inner = (
          <>
            {busy === att.index && can ? <CircularProgress size={16} color="inherit" /> : <AttachFileIcon sx={{ fontSize: 16 }} />}
            <Typography noWrap sx={{ fontSize: '0.8125rem', lineHeight: 1.3, minWidth: 0 }}>{name}</Typography>
            {size && <Typography component="span" sx={{ fontSize: '0.75rem', lineHeight: 1.3, flexShrink: 0, color: a.ink2 }}>{size}</Typography>}
            {can && <FileDownloadOutlinedIcon sx={{ fontSize: 18, flexShrink: 0, color: a.accent }} />}
          </>
        );
        return (
          <Box component="li" key={i} sx={{ display: 'flex', maxWidth: '100%', minWidth: 0 }}>
            {can && att.preview === 'pdf' ? (
              // A PDF: the name opens it here; the arrow at its end still saves it.
              <Box sx={{ ...chip, p: 0, gap: 0, overflow: 'hidden' }}>
                <ButtonBase onClick={() => setReading(att)} aria-label={`Open ${name}${size ? `, ${size}` : ''}`}
                  sx={{ display: 'inline-flex', alignItems: 'center', gap: '6px', minWidth: 0, minHeight: 44, pl: '8px', pr: '8px', textAlign: 'left', '&.Mui-focusVisible': { outline: `2px solid ${a.accent}`, outlineOffset: -2 }, '@media (hover: hover)': { '&:hover': { color: a.accent } } }}>
                  <PictureAsPdfOutlinedIcon sx={{ fontSize: 16 }} />
                  <Typography noWrap sx={{ fontSize: '0.8125rem', lineHeight: 1.3, minWidth: 0 }}>{name}</Typography>
                  {size && <Typography component="span" sx={{ fontSize: '0.75rem', lineHeight: 1.3, flexShrink: 0, color: a.ink2 }}>{size}</Typography>}
                </ButtonBase>
                <ButtonBase onClick={() => download(att)} disabled={busy !== null} aria-label={`Download ${name}`}
                  sx={{ flexShrink: 0, width: 44, minHeight: 44, borderLeft: `1px solid ${a.rule}`, color: a.accent, '&.Mui-focusVisible': { outline: `2px solid ${a.accent}`, outlineOffset: -2 } }}>
                  {busy === att.index ? <CircularProgress size={16} color="inherit" /> : <FileDownloadOutlinedIcon sx={{ fontSize: 18 }} />}
                </ButtonBase>
              </Box>
            ) : can ? (
              <ButtonBase
                onClick={() => download(att)}
                disabled={busy !== null}
                aria-label={`Download ${name}${size ? `, ${size}` : ''}`}
                sx={{ ...chip, '&.Mui-focusVisible': { outline: `2px solid ${a.accent}`, outlineOffset: 2 }, '@media (hover: hover)': { '&:hover': { borderColor: a.accent } } }}
              >
                {inner}
              </ButtonBase>
            ) : <Box sx={chip}>{inner}</Box>}
          </Box>
        );
      })}
    </Stack>
    )}
    </>
  );
}
