import React from 'react';
import { Box, ButtonBase, CircularProgress, Stack, Typography } from '@mui/material';
import AttachFileIcon from '@mui/icons-material/AttachFile';
import FileDownloadOutlinedIcon from '@mui/icons-material/FileDownloadOutlined';
import { useAirmail } from './theme/airmail.js';
import { downloadAttachment } from './api.js';
import { saveName, sizeText } from './format.js';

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
 * saves the bytes. A file is never opened in the app.
 * A file with no `index` (an older server) is listed but cannot be downloaded.
 */
export default function Attachments({ folder, uid, files, onError }) {
  const a = useAirmail();
  const [busy, setBusy] = React.useState(null);
  const alive = React.useRef(true);
  React.useEffect(() => () => { alive.current = false; }, []);
  if (!files?.length) return null;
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
    <Stack component="ul" aria-label="Attachments" direction="row" alignItems="center" sx={{ listStyle: 'none', p: 0, m: 0, mb: '12px', gap: '8px', flexWrap: 'wrap', color: a.ink2 }}>
      {files.map((att, i) => {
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
            {can ? (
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
  );
}
