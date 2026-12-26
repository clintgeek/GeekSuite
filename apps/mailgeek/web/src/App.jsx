/**
 * MailGeek inbox, slice 2: read-only. Phone first: a list, tap → the message,
 * back → the list. Wider screens show both side by side.
 *
 * Look and layout: the Airmail identity, apps/mailgeek/DOCS/DESIGN.md.
 *
 * Session: getMe() on load (session only); null → basegeek login. The API
 * calls then hit the passkey gate; <SecondFactorGate> asks for the passkey and
 * the interceptor replays the call.
 */
import React from 'react';
import {
  Alert, AppBar, Badge, Box, Button, CircularProgress, Fab, IconButton, InputBase, List, ListItemButton,
  MenuItem, Select, Skeleton, Snackbar, Stack, Toolbar, Tooltip, Typography, useMediaQuery,
} from '@mui/material';
import { alpha, keyframes } from '@mui/material/styles';
import SearchIcon from '@mui/icons-material/Search';
import CloseIcon from '@mui/icons-material/Close';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import RefreshIcon from '@mui/icons-material/Refresh';
import MarkEmailUnreadOutlinedIcon from '@mui/icons-material/MarkEmailUnreadOutlined';
import MarkEmailReadOutlinedIcon from '@mui/icons-material/MarkEmailReadOutlined';
import FlagIcon from '@mui/icons-material/Flag';
import FlagOutlinedIcon from '@mui/icons-material/FlagOutlined';
import ArchiveOutlinedIcon from '@mui/icons-material/ArchiveOutlined';
import ReportGmailerrorredIcon from '@mui/icons-material/ReportGmailerrorred';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import MarkunreadMailboxOutlinedIcon from '@mui/icons-material/MarkunreadMailboxOutlined';
import AttachFileIcon from '@mui/icons-material/AttachFile';
import ReplyIcon from '@mui/icons-material/Reply';
import ReplyAllIcon from '@mui/icons-material/ReplyAll';
import ForwardIcon from '@mui/icons-material/Forward';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import InboxOutlinedIcon from '@mui/icons-material/InboxOutlined';
import DraftsOutlinedIcon from '@mui/icons-material/DraftsOutlined';
import SendOutlinedIcon from '@mui/icons-material/SendOutlined';
import FolderOutlinedIcon from '@mui/icons-material/FolderOutlined';
import MailOutlineIcon from '@mui/icons-material/MailOutline';
import { SecondFactorGate, getMe, loginRedirect, startRefreshTimer, stopRefreshTimer } from '@geeksuite/auth';
import { addImageSender, api, getMessage, listFolders, getSendSetup, listMessages, moveMessage, notJunk, searchMessages, setFlagged, setSeen } from './api.js';
import { createSendClient } from './sendClient.js';
import { createDraftClient } from './draftClient.js';
import { createLocalDrafts } from './localDrafts.js';
import Compose from './Compose.jsx';
import SendProblems from './SendProblems.jsx';
import { dismiss, loadDismissed, problemRows } from './sendProblems.js';
import { addressLine, parseMessageLink, senderName, shortDate } from './format.js';
import { createRequestGuard } from './requestGuard.js';
import MessageBody from './MessageBody.jsx';
import ImagesBar from './ImagesBar.jsx';
import NotificationsDialog from './Notifications.jsx';
import NotificationsNoneIcon from '@mui/icons-material/NotificationsNone';
import ReportProblemOutlinedIcon from '@mui/icons-material/ReportProblemOutlined';
import { AirmailStripe, EmptyState, Stamp } from './Postmark.jsx';
import { SANS, SERIF, useAirmail } from './theme/airmail.js';

const APP = 'mailgeek';

function errorText(err) {
  const s = err?.response?.status;
  if (s === 403 && err.response.data?.error === 'not_owner') return 'This mailbox belongs to someone else.';
  if (s === 502) return 'Could not reach the mail server. Try again.';
  if (s === 503) return 'Sign-in service is busy. Try again in a moment.';
  if (!err?.response) return 'Offline or the server is unreachable.';
  return 'Something went wrong.';
}

/** A failed triage action, in words. 501: the server has no MOVE and we refuse to fake one. */
function triageErrorText(err) {
  const s = err?.response?.status;
  if (s === 501) return "This mail server doesn't support moving messages.";
  if (s === 404) return 'That message is no longer there. Refresh the list.';
  if (s === 409) return 'This mailbox has no folder for that.';
  if (!err?.response) return 'Offline or the server is unreachable.';
  return errorText(err);
}

function Centered({ children }) {
  return <Box sx={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', p: 6 }}>{children}</Box>;
}

const TAP = { width: 44, height: 44 };
const visuallyHidden = { position: 'absolute', top: 0, left: 0, width: 1, height: 1, m: '-1px', p: 0, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap', border: 0 };

/** The suite name set as a letterhead: a small stamp and the serif wordmark. */
function Wordmark() {
  const a = useAirmail();
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: '10px', flex: 1, minWidth: 0 }}>
      <Box aria-hidden sx={{ width: 30, height: 30, flexShrink: 0, borderRadius: '8px', bgcolor: a.accent, color: a.onAccent, display: 'grid', placeItems: 'center' }}>
        <MailOutlineIcon sx={{ fontSize: 18 }} />
      </Box>
      <Typography component="div" noWrap sx={{ fontFamily: SERIF, fontWeight: 700, fontSize: '1.25rem', lineHeight: 1, letterSpacing: '-0.01em' }}>MailGeek</Typography>
    </Box>
  );
}

/** Search box: Enter (or the search key on a phone keyboard) runs it; × clears. */
export function SearchBox({ active, onSearch, onClear }) {
  const a = useAirmail();
  const [text, setText] = React.useState('');
  React.useEffect(() => { if (!active) setText(''); }, [active]);
  const submit = (e) => {
    e.preventDefault();
    const q = text.trim();
    if (q) onSearch(q); else onClear();
  };
  return (
    <Box component="form" role="search" onSubmit={submit} sx={{ px: '16px', pb: '12px' }}>
      <InputBase
        fullWidth type="search" value={text} onChange={(e) => setText(e.target.value)}
        placeholder="Search this folder" inputProps={{ 'aria-label': 'Search this folder', maxLength: 200, enterKeyHint: 'search' }}
        startAdornment={<SearchIcon fontSize="small" sx={{ mr: '8px', color: a.ink2 }} />}
        endAdornment={active ? (
          <IconButton onClick={onClear} aria-label="Clear search" sx={{ ...TAP, mr: '-10px', color: a.ink2 }}><CloseIcon fontSize="small" /></IconButton>
        ) : null}
        sx={{
          height: 44, pl: '14px', pr: '12px', borderRadius: '22px', color: a.ink,
          bgcolor: alpha(a.ink, a.tint.field), border: `1px solid ${alpha(a.ink, 0.1)}`,
          transition: 'background-color 150ms ease, border-color 150ms ease, box-shadow 150ms ease',
          '&.Mui-focused': { bgcolor: a.paper, borderColor: a.accent, boxShadow: `0 0 0 3px ${alpha(a.accent, 0.2)}` },
          '& input': { p: 0, height: '100%' },
          '& input:focus-visible': { outline: 'none' }, // the pill carries the ring
          '& input::placeholder': { color: a.ink2, opacity: 1 },
          '& input::-webkit-search-cancel-button': { display: 'none' },
        }}
      />
    </Box>
  );
}

const folderLabel = (f) => (f.path === 'INBOX' ? 'Inbox' : f.name || f.path);

const FOLDER_ICONS = {
  '\\Inbox': InboxOutlinedIcon,
  '\\Drafts': DraftsOutlinedIcon,
  '\\Sent': SendOutlinedIcon,
  '\\Archive': ArchiveOutlinedIcon,
  '\\Junk': ReportGmailerrorredIcon,
  '\\Trash': DeleteOutlineIcon,
};

/** How many unread, as a filled pill. The label on it clears 4.5:1 in both modes (themeContrast test). */
function UnreadCount({ count }) {
  const a = useAirmail();
  return (
    <Box component="span" aria-label={`${count} unread`} sx={{
      flexShrink: 0, minWidth: 22, height: 22, px: '7px', borderRadius: '11px', display: 'inline-grid', placeItems: 'center',
      bgcolor: a.accent, color: a.onAccent, fontFamily: SANS, fontSize: '0.75rem', fontWeight: 700, lineHeight: 1, letterSpacing: 0,
    }}>{count}</Box>
  );
}

const rise = keyframes({ from: { opacity: 0, transform: 'translateY(6px)' }, to: { opacity: 1, transform: 'none' } });
const riseIn = { animation: `${rise} 180ms cubic-bezier(0.2, 0, 0, 1)`, '@media (prefers-reduced-motion: reduce)': { animation: 'none' } };

/** Rows standing in for a list that is on its way. */
function ListSkeleton() {
  return (
    <Box role="progressbar" aria-label="Loading">
      {[72, 54, 64, 46, 58, 68].map((w, i) => (
        <Box key={i} sx={{ display: 'flex', alignItems: 'center', gap: '12px', px: '16px', height: 68 }}>
          <Skeleton variant="rounded" width={40} height={40} sx={{ borderRadius: '10px', flexShrink: 0 }} />
          <Box sx={{ flex: 1 }}>
            <Skeleton variant="text" width={`${w - 20}%`} sx={{ fontSize: '0.9375rem' }} />
            <Skeleton variant="text" width={`${w}%`} sx={{ fontSize: '0.875rem' }} />
          </Box>
        </Box>
      ))}
    </Box>
  );
}

/** `fabSpace`: leave room under the last row for the phone's New message button. */
export function MessageListView({ folder, folders, onFolder, items, total, loading, error, onOpen, onMore, onRefresh, selectedUid, search, onSearch, onClearSearch, fabSpace = false }) {
  const a = useAirmail();
  const searching = Boolean(search);
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', minHeight: 0, height: '100%', bgcolor: a.paper, color: a.ink }}>
      <Stack direction="row" alignItems="center" sx={{ pl: '16px', pr: '8px', pt: '8px', pb: '4px', gap: '8px' }}>
        <Select
          variant="standard" disableUnderline value={folder} onChange={(e) => onFolder(e.target.value)} inputProps={{ 'aria-label': 'Folder' }}
          renderValue={(value) => {
            const f = folders.find((x) => x.path === value);
            return (
              <Box component="span" sx={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{f ? folderLabel(f) : value}</Box>
                {f?.unseen ? <UnreadCount count={f.unseen} /> : null}
              </Box>
            );
          }}
          MenuProps={{ PaperProps: { sx: { minWidth: 240, mt: '4px' } } }}
          sx={{
            flex: 1, minWidth: 0, color: a.ink, fontFamily: SERIF, fontSize: '1.5rem', fontWeight: 700, letterSpacing: '-0.01em',
            // fontSize is restated: the suite lifts every input to 16px on a phone, and this one is a title.
            '& .MuiSelect-select.MuiInputBase-input': { display: 'flex', alignItems: 'center', minHeight: '44px !important', py: 0, borderRadius: '8px', fontSize: '1.5rem' },
            '& .MuiSelect-select:focus': { backgroundColor: 'transparent' },
            '& .MuiSelect-select:focus-visible': { outline: `2px solid ${a.accent}`, outlineOffset: 2 },
            '& .MuiSelect-icon': { color: a.ink2 },
          }}
        >
          {folders.map((f) => {
            const Icon = (f.path === 'INBOX' ? InboxOutlinedIcon : FOLDER_ICONS[f.specialUse]) || FolderOutlinedIcon;
            return (
              <MenuItem key={f.path} value={f.path} sx={{ gap: '12px', fontSize: '0.9375rem' }}>
                <Icon fontSize="small" sx={{ color: a.ink2 }} />
                <Box component="span" sx={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{folderLabel(f)}</Box>
                {f.unseen ? <UnreadCount count={f.unseen} /> : null}
              </MenuItem>
            );
          })}
        </Select>
        <Tooltip title="Refresh"><span><IconButton onClick={onRefresh} disabled={loading} aria-label="Refresh" sx={{ ...TAP, color: a.ink2 }}><RefreshIcon /></IconButton></span></Tooltip>
      </Stack>
      {onSearch && <SearchBox active={searching} onSearch={onSearch} onClear={onClearSearch} />}
      {searching && !loading && !error && (
        <Typography variant="caption" sx={{ px: '16px', pb: '8px', color: a.ink2, fontSize: '0.75rem' }} role="status">
          {search.total === 0 ? `Nothing matches “${search.query}”.`
            : `${search.total} match${search.total === 1 ? '' : 'es'} for “${search.query}”${search.truncated ? `, newest ${items.length} shown` : ''}.`}
        </Typography>
      )}
      <Box aria-hidden sx={{ height: '1px', bgcolor: a.rule, flexShrink: 0 }} />
      {error && <Alert severity="error" sx={{ m: '12px' }}>{error}</Alert>}
      <List disablePadding sx={{ overflowY: 'auto', flex: 1, overscrollBehavior: 'contain', pb: fabSpace ? 'calc(88px + env(safe-area-inset-bottom))' : 0 }}>
        {items.map((m) => {
          const unread = !m.seen;
          const selected = m.uid === selectedUid;
          return (
            <ListItemButton
              key={m.uid} onClick={() => onOpen(m)} selected={selected}
              sx={{
                m: 0, borderRadius: 0, px: '16px', py: '10px', gap: '12px', minHeight: 68, alignItems: 'center', position: 'relative',
                bgcolor: unread ? alpha(a.accent, a.tint.unread) : 'transparent',
                // The hairline starts where the text does, so the stamps read as one column.
                '&::after': { content: '""', position: 'absolute', left: 68, right: 0, bottom: 0, height: '1px', bgcolor: a.rule },
                '@media (hover: hover)': { '&:hover': { bgcolor: alpha(a.accent, unread ? a.tint.unread + 0.04 : 0.04) } },
                '&.Mui-selected, &.Mui-selected:hover': { bgcolor: alpha(a.accent, a.tint.selected), color: a.ink },
                '&.Mui-selected::before': { content: '""', position: 'absolute', left: 0, top: 0, bottom: 0, width: 3, bgcolor: a.accent },
                '&.Mui-focusVisible': { outline: `2px solid ${a.accent}`, outlineOffset: -2 },
              }}
            >
              <Stamp name={senderName(m.from)} unread={unread} />
              <Box sx={{ minWidth: 0, flex: 1 }}>
                <Stack direction="row" alignItems="baseline" sx={{ gap: '8px' }}>
                  <Typography noWrap sx={{ flex: 1, fontSize: '0.9375rem', lineHeight: 1.4, color: a.ink, fontWeight: unread ? 700 : 400 }}>{senderName(m.from)}</Typography>
                  {m.flagged && <FlagIcon titleAccess="Flagged" sx={{ flexShrink: 0, alignSelf: 'center', fontSize: 16, color: a.red }} />}
                  <Typography sx={{ flexShrink: 0, fontSize: '0.75rem', lineHeight: 1.4, fontVariantNumeric: 'tabular-nums', color: unread ? a.accent : a.ink2, fontWeight: unread ? 700 : 400 }}>{shortDate(m.date)}</Typography>
                </Stack>
                <Typography noWrap sx={{ fontSize: '0.875rem', lineHeight: 1.45, fontWeight: unread ? 600 : 400, color: unread ? a.ink : a.ink2 }}>
                  {m.subject || '(no subject)'}
                </Typography>
                {unread && <Box component="span" sx={visuallyHidden}>Unread</Box>}
              </Box>
            </ListItemButton>
          );
        })}
        {!loading && !error && items.length === 0 && !searching && <EmptyState title="No messages." hint="Nothing has landed in this folder." />}
        {loading && items.length === 0 && <ListSkeleton />}
        {loading && items.length > 0 && <Box sx={{ p: '24px', display: 'grid', placeItems: 'center' }}><CircularProgress size={24} aria-label="Loading" /></Box>}
        {!loading && !searching && items.length < total && (
          <Box sx={{ p: '16px', textAlign: 'center' }}><Button variant="outlined" onClick={onMore} sx={{ minHeight: 44, px: '20px', borderRadius: '22px' }}>Load older</Button></Box>
        )}
      </List>
    </Box>
  );
}

function ActionButton({ label, onClick, disabled, children, color }) {
  return (
    <Tooltip title={label} describeChild>
      <span><IconButton onClick={onClick} disabled={disabled} aria-label={label} sx={{ ...TAP, ...(color && { color }) }}>{children}</IconButton></span>
    </Tooltip>
  );
}

/**
 * The open message. `can` says which moves make sense in this folder:
 * { archive, junk, notJunk, trash }. There is no "delete forever": Trash is a move.
 *
 * `dock` is the phone layout: answering and filing sit in a bar at the bottom,
 * under the thumb, and only Back, read and flag stay at the top. Without it
 * (a wide screen) every action is in the one bar above the letter.
 */
export function MessageReader({ message, loading, error, onBack, showBack, can = {}, busy = false, dock = false, onToggleRead, onToggleFlag, onMove, onNotJunk, onReply, onReplyAll, onForward, onEdit, imagesBusy = false, onShowImages, onAlwaysImages }) {
  const a = useAirmail();
  const answer = message && (
    <>
      {onEdit && <ActionButton label="Edit draft" onClick={onEdit} disabled={busy} color={a.accent}><EditOutlinedIcon /></ActionButton>}
      {onReply && <ActionButton label="Reply" onClick={onReply} color={a.accent}><ReplyIcon /></ActionButton>}
      {onReplyAll && <ActionButton label="Reply all" onClick={onReplyAll}><ReplyAllIcon /></ActionButton>}
      {onForward && <ActionButton label="Forward" onClick={onForward}><ForwardIcon /></ActionButton>}
    </>
  );
  const mark = message && (
    <>
      <ActionButton label={message.seen ? 'Mark unread' : 'Mark read'} onClick={onToggleRead} disabled={busy}>
        {message.seen ? <MarkEmailUnreadOutlinedIcon /> : <MarkEmailReadOutlinedIcon />}
      </ActionButton>
      <ActionButton label={message.flagged ? 'Unflag' : 'Flag'} onClick={onToggleFlag} disabled={busy} color={message.flagged ? a.red : undefined}>
        {message.flagged ? <FlagIcon /> : <FlagOutlinedIcon />}
      </ActionButton>
    </>
  );
  const file = message && (
    <>
      {can.archive && <ActionButton label="Archive" onClick={() => onMove('archive')} disabled={busy}><ArchiveOutlinedIcon /></ActionButton>}
      {can.junk && <ActionButton label="Junk" onClick={() => onMove('junk')} disabled={busy}><ReportGmailerrorredIcon /></ActionButton>}
      {can.notJunk && <ActionButton label="Not junk" onClick={onNotJunk} disabled={busy}><MarkunreadMailboxOutlinedIcon /></ActionButton>}
      {can.trash && <ActionButton label="Trash" onClick={() => onMove('trash')} disabled={busy}><DeleteOutlineIcon /></ActionButton>}
    </>
  );
  const sender = message ? senderName(message.from) : '';
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0, minHeight: 0, height: '100%', bgcolor: a.paper, color: a.ink }}>
      <Stack direction="row" alignItems="center" sx={{ px: '4px', minHeight: 52, flexShrink: 0, gap: '2px', color: a.ink2, borderBottom: `1px solid ${a.rule}` }}>
        {showBack && <IconButton onClick={onBack} aria-label="Back to list" sx={{ ...TAP, color: a.ink }}><ArrowBackIcon /></IconButton>}
        {!dock && answer}
        <Box sx={{ flex: 1 }} />
        {mark}
        {!dock && file}
      </Stack>
      <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto', overscrollBehavior: 'contain', px: { xs: '16px', md: '32px' }, pt: { xs: '16px', md: '24px' }, pb: '16px' }}>
        {loading && <Box sx={{ p: '24px', display: 'grid', placeItems: 'center' }}><CircularProgress size={24} aria-label="Loading" /></Box>}
        {error && <Alert severity="error">{error}</Alert>}
        {message && !loading && (
          <Box sx={{ maxWidth: 820, mx: 'auto', ...riseIn }}>
            <Typography component="h1" sx={{ fontFamily: SERIF, fontWeight: 700, fontSize: { xs: '1.375rem', md: '1.625rem' }, lineHeight: 1.25, letterSpacing: '-0.01em', wordBreak: 'break-word', mb: '16px' }}>
              {message.subject || '(no subject)'}
            </Typography>
            <Stack direction="row" alignItems="flex-start" sx={{ gap: '12px', mb: '16px' }}>
              <Stamp name={sender} />
              <Box sx={{ minWidth: 0, flex: 1 }}>
                <Typography sx={{ fontSize: '0.9375rem', lineHeight: 1.4, wordBreak: 'break-word' }}>
                  <b>{sender}</b>{' '}
                  <Box component="span" sx={{ color: a.ink2, fontSize: '0.8125rem' }}>{message.from?.[0]?.address && message.from[0].name ? `<${message.from[0].address}>` : ''}</Box>
                </Typography>
                <Typography component="div" sx={{ fontSize: '0.8125rem', lineHeight: 1.45, color: a.ink2, wordBreak: 'break-word' }}>
                  To {addressLine(message.to)}{message.cc?.length ? ` · Cc ${addressLine(message.cc)}` : ''}
                </Typography>
                <Typography component="div" sx={{ fontSize: '0.75rem', lineHeight: 1.45, color: a.ink2, fontVariantNumeric: 'tabular-nums' }}>
                  {message.date ? new Date(message.date).toLocaleString() : ''}
                </Typography>
              </Box>
            </Stack>
            {message.remoteImages > 0 && !message.remoteImagesLoaded && (
              <ImagesBar
                count={message.remoteImages}
                sender={message.from?.[0]?.address || ''}
                canAlways={message.canAlwaysLoadImages === true && Boolean(onAlwaysImages)}
                busy={imagesBusy}
                onShow={onShowImages}
                onAlways={onAlwaysImages}
              />
            )}
            {message.attachments?.length > 0 && (
              <Stack direction="row" alignItems="center" sx={{ mb: '12px', gap: '8px', flexWrap: 'wrap', color: a.ink2 }}>
                {message.attachments.map((att, i) => (
                  <Box key={i} sx={{ display: 'inline-flex', alignItems: 'center', gap: '6px', maxWidth: '100%', minHeight: 32, pl: '8px', pr: '12px', border: `1px solid ${a.rule}`, borderRadius: '8px', bgcolor: a.sheet }}>
                    <AttachFileIcon sx={{ fontSize: 16 }} />
                    <Typography noWrap sx={{ fontSize: '0.8125rem', lineHeight: 1.3 }}>{att.filename || 'attachment'}</Typography>
                  </Box>
                ))}
              </Stack>
            )}
            <Box sx={{ borderTop: `1px solid ${a.rule}`, pt: '16px' }}>
              <MessageBody html={message.html} text={message.text} />
            </Box>
          </Box>
        )}
      </Box>
      {dock && message && (
        <Stack direction="row" alignItems="center" justifyContent="space-around" sx={{
          flexShrink: 0, px: '4px', pt: '6px', pb: 'calc(6px + env(safe-area-inset-bottom))', color: a.ink2,
          bgcolor: a.paper, borderTop: `1px solid ${a.rule}`,
        }}>
          {answer}
          {file}
        </Stack>
      )}
    </Box>
  );
}

export function Inbox({ user }) {
  const wide = useMediaQuery('(min-width:900px)');
  const a = useAirmail();
  const [folders, setFolders] = React.useState([{ path: 'INBOX', name: 'INBOX' }]);
  const [folder, setFolder] = React.useState('INBOX');
  const [items, setItems] = React.useState([]);
  const [total, setTotal] = React.useState(0);
  const [page, setPage] = React.useState(1);
  const [listLoading, setListLoading] = React.useState(true);
  const [listError, setListError] = React.useState('');
  const [open, setOpen] = React.useState(null); // { uid }
  const [message, setMessage] = React.useState(null);
  const [msgLoading, setMsgLoading] = React.useState(false);
  const [msgError, setMsgError] = React.useState('');
  const [search, setSearch] = React.useState(null); // { query, total, truncated }
  const [busy, setBusy] = React.useState(false);
  const [imagesBusy, setImagesBusy] = React.useState(false);
  // Folder and UID together: the same UID can exist in two folders.
  const openKey = React.useRef(null);
  openKey.current = open?.uid ? `${folder}\u0000${open.uid}` : null;
  const [toast, setToast] = React.useState('');
  const [sentNote, setSentNote] = React.useState('');
  // Sending: the From choices, or [] when sending is off or unreachable (then
  // no Compose, Reply, Reply all or Forward is shown at all).
  const [identities, setIdentities] = React.useState([]);
  const [compose, setCompose] = React.useState(null); // { key, mode, folder?, uid?, subject? }
  const sendClient = React.useMemo(() => createSendClient(api), []);
  // Drafts (DRAFTS_SPEC §9): only when the server says so. Off → no draft
  // client, no IndexedDB, no status line, no Edit action: today's behaviour.
  const [draftsOn, setDraftsOn] = React.useState(false);
  React.useEffect(() => {
    let alive = true;
    getSendSetup()
      .then((setup) => { if (alive) { setIdentities(setup.identities); setDraftsOn(setup.drafts === true); } })
      .catch(() => alive && setIdentities([]));
    return () => { alive = false; };
  }, []);
  const canSend = identities.length > 0;
  const drafts = React.useMemo(
    () => (draftsOn && canSend ? { client: createDraftClient(api), local: createLocalDrafts() } : null),
    [draftsOn, canSend],
  );
  // Local copies the server never confirmed (§10), offered once when the app opens.
  const [unsaved, setUnsaved] = React.useState([]);
  React.useEffect(() => {
    if (!drafts) return undefined;
    let alive = true;
    drafts.local.all().then((list) => alive && setUnsaved(list));
    return () => { alive = false; };
  }, [drafts]);
  const startCompose = (start) => setCompose({ key: Date.now(), ...start });
  // Sends that need a look (may have gone out, refused, copy not saved). Read
  // when sending is on and again whenever a compose closes.
  const [sendRows, setSendRows] = React.useState([]);
  const [dismissed, setDismissed] = React.useState(() => loadDismissed());
  const [problemsOpen, setProblemsOpen] = React.useState(false);
  const loadSendRows = React.useCallback(() => {
    Promise.resolve().then(() => sendClient.recent()).then((rows) => setSendRows(rows || [])).catch(() => {});
  }, [sendClient]);
  React.useEffect(() => { if (canSend) loadSendRows(); }, [canSend, loadSendRows]);
  const problems = React.useMemo(() => (canSend ? problemRows(sendRows, { dismissed, identities }) : []), [canSend, sendRows, dismissed, identities]);
  const closeCompose = () => {
    const wasDraft = compose?.mode === 'draft';
    setCompose(null);
    loadSendRows();
    // The draft that was open has a new UID now, or is gone (sent, discarded).
    if (wasDraft) { setOpen(null); setMessage(null); loadPage(folder, 1, false); }
  };
  React.useEffect(() => { if (problems.length === 0) setProblemsOpen(false); }, [problems.length]);

  const loadFolders = React.useCallback(async () => {
    try { setFolders(await listFolders()); } catch { /* list shows its own error */ }
  }, []);

  // One guard for everything that fills the list: a slow page or search that
  // finishes after a newer one never overwrites it (Boss, triage gate).
  const listGuard = React.useRef(null);
  if (!listGuard.current) listGuard.current = createRequestGuard();

  const loadPage = React.useCallback(async (f, p, append) => {
    setListLoading(true);
    setListError('');
    try {
      const res = await listGuard.current.run((signal) => listMessages(f, p, signal));
      if (res.stale) return;
      const out = res.value;
      setTotal(out.total);
      setPage(p);
      setItems((prev) => (append ? [...prev, ...out.messages] : out.messages));
      setListLoading(false);
    } catch (err) {
      setListError(errorText(err));
      setListLoading(false);
    }
  }, []);

  React.useEffect(() => { loadFolders(); }, [loadFolders]);
  const [notifOpen, setNotifOpen] = React.useState(false);
  React.useEffect(() => { setOpen(null); setMessage(null); setSearch(null); loadPage(folder, 1, false); }, [folder, loadPage]);

  const runSearch = async (q) => {
    setListLoading(true);
    setListError('');
    setOpen(null);
    setMessage(null);
    try {
      const res = await listGuard.current.run((signal) => searchMessages(folder, q, signal));
      if (res.stale) return;
      const out = res.value;
      setSearch({ query: out.query, total: out.total, truncated: out.truncated });
      setItems(out.messages);
      setTotal(out.messages.length);
      setListLoading(false);
    } catch (err) {
      setSearch({ query: q, total: 0, truncated: false });
      setItems([]);
      setListError(errorText(err));
      setListLoading(false);
    }
  };

  const clearSearch = () => { setSearch(null); setOpen(null); setMessage(null); loadPage(folder, 1, false); };

  const openMessage = async (m) => {
    setOpen({ uid: m.uid });
    setMessage(null);
    setMsgError('');
    setMsgLoading(true);
    try {
      const full = await getMessage(folder, m.uid);
      setMessage(full.seen ? full : { ...full, seen: true });
      if (!full.seen) {
        setSeen(folder, m.uid, true).catch(() => {});
        setItems((prev) => prev.map((x) => (x.uid === m.uid ? { ...x, seen: true } : x)));
      }
    } catch (err) {
      setMsgError(errorText(err));
    } finally {
      setMsgLoading(false);
    }
  };

  // Remote images (INBOX_SPEC §4.2 item 3): refetch this message with them
  // allowed. Read and flag state stay as the reader shows them.
  const loadImages = async ({ always = false } = {}) => {
    const uid = open?.uid;
    const key = `${folder}\u0000${uid}`;
    const address = message?.from?.[0]?.address;
    if (!uid) return;
    setImagesBusy(true);
    try {
      if (always && address) await addImageSender(address);
      const full = await getMessage(folder, uid, { images: true });
      if (openKey.current === key) setMessage((prev) => (prev ? { ...full, seen: prev.seen, flagged: prev.flagged } : prev));
    } catch {
      setToast(always ? 'Could not remember this sender. Try again.' : 'Could not load the images. Try again.');
    } finally {
      setImagesBusy(false);
    }
  };

  // A tapped notification opens /?folder=INBOX&uid=N: open that message once, then tidy the URL.
  const deepLinked = React.useRef(false);
  React.useEffect(() => {
    if (deepLinked.current) return;
    deepLinked.current = true;
    const link = parseMessageLink(window.location.search);
    if (!link) return;
    window.history.replaceState(null, '', '/');
    openMessage({ uid: link.uid });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const patchOpen = (uid, patch) => {
    setItems((prev) => prev.map((x) => (x.uid === uid ? { ...x, ...patch } : x)));
    setMessage((prev) => (prev && prev.uid === uid ? { ...prev, ...patch } : prev));
  };
  const closeReader = () => { setOpen(null); setMessage(null); };

  // One triage write at a time; on failure the screen is left as it was.
  const triage = async (fn) => {
    if (!open || busy) return;
    setBusy(true);
    try {
      await fn(open.uid);
    } catch (err) {
      setToast(triageErrorText(err));
    } finally {
      setBusy(false);
    }
  };
  const removeFromList = (uid) => {
    setItems((prev) => prev.filter((x) => x.uid !== uid));
    setTotal((t) => Math.max(0, t - 1));
    closeReader();
  };

  const toggleRead = () => triage(async (uid) => {
    const next = !message?.seen;
    await setSeen(folder, uid, next);
    patchOpen(uid, { seen: next });
    if (!next) closeReader(); // marking unread leaves the message, as it always has
  });
  const toggleFlag = () => triage(async (uid) => {
    const next = !message?.flagged;
    await setFlagged(folder, uid, next);
    patchOpen(uid, { flagged: next });
  });
  const move = (to) => triage(async (uid) => { await moveMessage(folder, uid, to); removeFromList(uid); });
  const markNotJunk = () => triage(async (uid) => { await notJunk(folder, uid); removeFromList(uid); });

  const special = folders.find((f) => f.path === folder)?.specialUse;
  // In Drafts, with drafts on, a message is edited, not replied to (§8).
  const inDrafts = Boolean(drafts) && special === '\\Drafts';
  const editDraft = async () => {
    setBusy(true);
    try {
      startCompose({ mode: 'draft', draft: await drafts.client.open(folder, open.uid) });
    } catch {
      setToast('Could not open the draft. Try again.');
    } finally {
      setBusy(false);
    }
  };
  const can = {
    archive: special !== '\\Archive',
    junk: special !== '\\Junk',
    notJunk: special === '\\Junk',
    trash: special !== '\\Trash',
  };

  const list = (
    <MessageListView
      folder={folder}
      folders={folders}
      onFolder={setFolder}
      items={items}
      total={total}
      loading={listLoading}
      error={listError}
      onOpen={openMessage}
      onMore={() => loadPage(folder, page + 1, true)}
      onRefresh={() => { loadFolders(); if (search) runSearch(search.query); else loadPage(folder, 1, false); }}
      selectedUid={open?.uid}
      search={search}
      onSearch={runSearch}
      onClearSearch={clearSearch}
      fabSpace={canSend && !wide}
    />
  );
  const reader = (
    <MessageReader
      message={message}
      loading={msgLoading}
      error={msgError}
      showBack={!wide}
      dock={!wide}
      onBack={() => { setOpen(null); setMessage(null); }}
      can={can}
      busy={busy}
      onToggleRead={toggleRead}
      onToggleFlag={toggleFlag}
      onMove={move}
      onNotJunk={markNotJunk}
      onEdit={inDrafts && message ? editDraft : undefined}
      imagesBusy={imagesBusy}
      onShowImages={() => loadImages()}
      onAlwaysImages={() => loadImages({ always: true })}
      onReply={canSend && message && !inDrafts ? () => startCompose({ mode: 'reply', folder, uid: open?.uid, subject: message.subject }) : undefined}
      onReplyAll={canSend && message && !inDrafts ? () => startCompose({ mode: 'all', folder, uid: open?.uid, subject: message.subject }) : undefined}
      onForward={canSend && message && !inDrafts ? () => startCompose({ mode: 'forward', folder, uid: open?.uid, subject: message.subject, message }) : undefined}
    />
  );

  // New message: under the thumb on the phone's list (a floating button), in
  // the top bar everywhere else. Exactly one of the two is ever drawn.
  const fab = canSend && !wide && !open;
  const toastSx = { bottom: { xs: 'calc(88px + env(safe-area-inset-bottom))', md: 24 } };

  return (
    <Box sx={{ height: '100dvh', display: 'flex', flexDirection: 'column', position: 'relative', bgcolor: wide ? a.desk : a.paper, color: a.ink }}>
      <AppBar position="static" color="default" elevation={0} sx={{ bgcolor: a.paper, color: a.ink, backgroundImage: 'none', border: 0, pt: 'env(safe-area-inset-top)', flexShrink: 0 }}>
        <Toolbar disableGutters sx={{ minHeight: '56px !important', pl: '16px', pr: '8px', gap: '4px' }}>
          <Wordmark />
          <Typography noWrap sx={{ display: { xs: 'none', sm: 'block' }, minWidth: 0, mr: '8px', fontSize: '0.8125rem', color: a.ink2 }}>{user?.email || user?.username}</Typography>
          {problems.length > 0 && (
            <Tooltip title="Sending problems">
              <IconButton onClick={() => setProblemsOpen(true)} aria-label={`Sending problems (${problems.length})`} color="warning" sx={TAP}>
                <Badge badgeContent={problems.length} color="warning"><ReportProblemOutlinedIcon /></Badge>
              </IconButton>
            </Tooltip>
          )}
          <Tooltip title="Notifications"><IconButton onClick={() => setNotifOpen(true)} aria-label="Notifications" sx={{ ...TAP, color: a.ink2 }}><NotificationsNoneIcon /></IconButton></Tooltip>
          {canSend && !fab && (wide ? (
            <Button variant="contained" onClick={() => startCompose({ mode: 'new' })} aria-label="New message" startIcon={<EditOutlinedIcon />} sx={{ minHeight: 40, ml: '8px', mr: '8px', px: '16px', borderRadius: '20px', whiteSpace: 'nowrap' }}>
              New message
            </Button>
          ) : (
            <Tooltip title="New message"><IconButton onClick={() => startCompose({ mode: 'new' })} aria-label="New message" sx={{ ...TAP, color: a.accent }}><EditOutlinedIcon /></IconButton></Tooltip>
          ))}
        </Toolbar>
        <AirmailStripe />
      </AppBar>
      <Snackbar open={Boolean(toast)} autoHideDuration={5000} onClose={() => setToast('')} anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }} sx={toastSx}>
        <Alert severity="error" onClose={() => setToast('')} variant="filled" sx={{ width: '100%' }}>{toast}</Alert>
      </Snackbar>
      <Snackbar open={Boolean(sentNote)} autoHideDuration={4000} onClose={() => setSentNote('')} anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }} sx={toastSx}>
        <Alert severity="success" onClose={() => setSentNote('')} variant="filled" sx={{ width: '100%' }}>{sentNote}</Alert>
      </Snackbar>
      {compose && (
        <Compose
          key={compose.key}
          start={compose}
          identities={identities}
          client={sendClient}
          onClose={closeCompose}
          onSent={(out) => { closeCompose(); setSentNote(out.copyPending ? 'Sent. The copy in Sent is still being saved.' : 'Sent.'); }}
          drafts={drafts}
        />
      )}
      {drafts && unsaved.length > 0 && !compose && (
        <Alert
          severity="info"
          sx={{ mx: '12px', mt: '12px', flexShrink: 0 }}
          action={(
            <>
              <Button color="inherit" size="small" onClick={() => { const [record, ...rest] = unsaved; setUnsaved(rest); startCompose({ mode: 'restored', record }); }}>Open</Button>
              <Button color="inherit" size="small" onClick={() => { unsaved.forEach((r) => drafts.local.remove(r.draftId)); setUnsaved([]); }}>Discard</Button>
            </>
          )}
        >
          {unsaved.length} unsaved draft{unsaved.length === 1 ? '' : 's'} from this device
        </Alert>
      )}
      <SendProblems
        open={problemsOpen && problems.length > 0}
        problems={problems}
        onDismiss={(id) => setDismissed(dismiss(id))}
        onClose={() => setProblemsOpen(false)}
      />
      <NotificationsDialog open={notifOpen} onClose={() => setNotifOpen(false)} />
      {wide ? (
        <Box sx={{ flex: 1, minHeight: 0, display: 'grid', gridTemplateColumns: 'minmax(320px, 400px) 1fr' }}>
          <Box sx={{ borderRight: `1px solid ${a.rule}`, minHeight: 0 }}>{list}</Box>
          {/* The desk, with the open letter lying on it. */}
          <Box sx={{ minHeight: 0, minWidth: 0, display: 'flex', p: { md: '16px', lg: '24px' } }}>
            {open ? (
              <Box sx={{ flex: 1, minWidth: 0, display: 'flex', overflow: 'hidden', bgcolor: a.paper, border: `1px solid ${a.rule}`, borderRadius: '12px', boxShadow: a.shadow }}>{reader}</Box>
            ) : (
              <Box sx={{ m: 'auto' }}><EmptyState title="Pick a message." hint="It opens here, beside the list." /></Box>
            )}
          </Box>
        </Box>
      ) : (
        <Box sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>{open ? reader : list}</Box>
      )}
      {fab && (
        <Fab color="primary" aria-label="New message" onClick={() => startCompose({ mode: 'new' })}
          sx={{ position: 'absolute', right: 16, bottom: 'calc(16px + env(safe-area-inset-bottom))' }}>
          <EditOutlinedIcon />
        </Fab>
      )}
    </Box>
  );
}

export default function App() {
  const [state, setState] = React.useState({ phase: 'loading', user: null, error: '' });

  React.useEffect(() => {
    let alive = true;
    getMe()
      .then((user) => {
        if (!alive) return;
        if (!user) { loginRedirect(APP); return; }
        setState({ phase: 'ready', user, error: '' });
        startRefreshTimer();
      })
      .catch((err) => alive && setState({ phase: 'error', user: null, error: err?.message || 'Could not check your session.' }));
    return () => { alive = false; stopRefreshTimer(); };
  }, []);

  if (state.phase === 'loading') return <Centered><CircularProgress aria-label="Loading" /></Centered>;
  if (state.phase === 'error') {
    return (
      <Centered>
        <Stack spacing={3} alignItems="center">
          <Alert severity="error">{state.error}</Alert>
          <Button variant="contained" onClick={() => window.location.reload()}>Try again</Button>
        </Stack>
      </Centered>
    );
  }
  return (
    <SecondFactorGate appName="MailGeek">
      <Inbox user={state.user} />
    </SecondFactorGate>
  );
}
