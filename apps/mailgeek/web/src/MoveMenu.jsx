import React from 'react';
import { Alert, Box, Button, CircularProgress, Dialog, InputBase, List, ListItemButton, Stack, Typography } from '@mui/material';
import InboxOutlinedIcon from '@mui/icons-material/InboxOutlined';
import SendOutlinedIcon from '@mui/icons-material/SendOutlined';
import ArchiveOutlinedIcon from '@mui/icons-material/ArchiveOutlined';
import ReportGmailerrorredIcon from '@mui/icons-material/ReportGmailerrorred';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import FolderOutlinedIcon from '@mui/icons-material/FolderOutlined';
import CreateNewFolderOutlinedIcon from '@mui/icons-material/CreateNewFolderOutlined';
import { useBackToClose } from '@geeksuite/ui';
import { SERIF, useAirmail } from './theme/airmail.js';
import { useMailScreen } from './layout.js';

const ICONS = { '\\Sent': SendOutlinedIcon, '\\Archive': ArchiveOutlinedIcon, '\\Junk': ReportGmailerrorredIcon, '\\Trash': DeleteOutlineIcon };

/** What a folder is called on screen. */
export const folderLabel = (f) => {
  if (f.path === 'INBOX') return 'Inbox';
  if (f.specialUse === '\\Junk') return 'Spam';
  return f.name || f.path;
};

/** The same rule as the server's (DAILY_USE_SPEC D1), so a bad name is said before it is sent. */
export function folderNameProblem(raw, folders = []) {
  const name = String(raw || '').trim();
  if (!name) return 'Give the folder a name.';
  if (name.length > 60) return 'That name is too long (60 characters at most).';
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f/\\.%*"]/.test(name)) return 'A folder name cannot have / \\ . % * or " in it.';
  if (name.toUpperCase() === 'INBOX' || folders.some((f) => String(f.path).toLowerCase() === name.toLowerCase())) return 'There is already a folder with that name.';
  return '';
}

/** Folders mail can be moved into from `from`: not itself, not Drafts, not Sent. */
export const moveTargets = (folders, from) => folders.filter((f) => f.path !== from && f.specialUse !== '\\Drafts' && f.specialUse !== '\\Sent');

/**
 * Where to move it (D1): the folders, then "New folder". On a phone it rises
 * from the foot of the screen, under the thumb. Back closes it.
 *
 * @param {{ open: boolean, title: string, folders: object[], from: string, onPick: (folder: object) => void,
 *   onCreate: (name: string) => Promise<object>, onClose: () => void }} props
 *   `onCreate` makes the folder and resolves it; the menu then picks it.
 */
export default function MoveMenu({ open, title = 'Move to', folders, from, onPick, onCreate, onClose }) {
  const a = useAirmail();
  const phone = useMailScreen().layout === 'phone';
  const [naming, setNaming] = React.useState(false);
  const [name, setName] = React.useState('');
  const [problem, setProblem] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => { if (open) { setNaming(false); setName(''); setProblem(''); setBusy(false); } }, [open]);
  useBackToClose(open, onClose);
  const targets = moveTargets(folders, from);
  const create = async (e) => {
    e.preventDefault();
    if (busy) return;
    const said = folderNameProblem(name, folders);
    if (said) { setProblem(said); return; }
    setBusy(true);
    try {
      onPick(await onCreate(name.trim()));
    } catch (err) {
      const code = err?.response?.data?.error;
      setProblem(code === 'folder_exists' ? 'There is already a folder with that name.' : code === 'bad_folder_name' ? 'The mail server will not take that name.' : 'Could not make the folder. Try again.');
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} fullWidth maxWidth="xs" aria-labelledby="move-title"
      sx={phone ? { '& .MuiDialog-container': { alignItems: 'flex-end' } } : undefined}
      PaperProps={{ sx: {
        bgcolor: a.paper, color: a.ink, backgroundImage: 'none',
        ...(phone && { m: 0, width: '100%', maxWidth: '100%', borderRadius: '16px 16px 0 0', pb: 'env(safe-area-inset-bottom)', maxHeight: '80vh' }),
      } }}>
      <Typography id="move-title" component="h2" sx={{ px: '20px', pt: '16px', pb: '8px', fontFamily: SERIF, fontWeight: 700, fontSize: '1.25rem' }}>{title}</Typography>
      <List disablePadding sx={{ overflowY: 'auto', pb: '8px' }}>
        {targets.map((f) => {
          const Icon = (f.path === 'INBOX' ? InboxOutlinedIcon : ICONS[f.specialUse]) || FolderOutlinedIcon;
          return (
            <Box component="li" key={f.path} sx={{ listStyle: 'none' }}>
              <ListItemButton onClick={() => onPick(f)} disabled={busy} sx={{ gap: '14px', px: '20px', minHeight: 48, fontSize: '0.9375rem' }}>
                <Icon fontSize="small" sx={{ color: a.ink2 }} />
                <Box component="span" sx={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{folderLabel(f)}</Box>
              </ListItemButton>
            </Box>
          );
        })}
        {onCreate && !naming && (
          <Box component="li" sx={{ listStyle: 'none', borderTop: `1px solid ${a.rule}` }}>
            <ListItemButton onClick={() => setNaming(true)} sx={{ gap: '14px', px: '20px', minHeight: 48, fontSize: '0.9375rem', color: a.accent }}>
              <CreateNewFolderOutlinedIcon fontSize="small" />
              New folder…
            </ListItemButton>
          </Box>
        )}
      </List>
      {naming && (
        <Box component="form" onSubmit={create} sx={{ px: '20px', pb: '16px', borderTop: `1px solid ${a.rule}`, pt: '12px' }}>
          <InputBase autoFocus fullWidth value={name} onChange={(e) => { setName(e.target.value); setProblem(''); }} disabled={busy}
            placeholder="Folder name" inputProps={{ 'aria-label': 'Folder name', maxLength: 60, enterKeyHint: 'done' }}
            sx={{ height: 44, px: '12px', borderRadius: '8px', border: `1px solid ${problem ? a.error : a.border}`, color: a.ink, '&.Mui-focused': { borderColor: problem ? a.error : a.accent } }} />
          {problem && <Alert severity="error" sx={{ mt: '8px' }}>{problem}</Alert>}
          <Stack direction="row" justifyContent="flex-end" sx={{ gap: '8px', mt: '12px' }}>
            <Button onClick={() => setNaming(false)} disabled={busy} sx={{ minHeight: 44 }}>Cancel</Button>
            <Button type="submit" variant="contained" disabled={busy} startIcon={busy ? <CircularProgress size={16} color="inherit" /> : null} sx={{ minHeight: 44, borderRadius: '22px', px: '20px' }}>Make and move</Button>
          </Stack>
        </Box>
      )}
    </Dialog>
  );
}
