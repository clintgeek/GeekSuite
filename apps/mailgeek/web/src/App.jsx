/**
 * MailGeek inbox, slice 2: read-only. Phone first: a list, tap → the message,
 * back → the list. Wider screens show both side by side.
 *
 * Look and layout: the Airmail identity, apps/mailgeek/DOCS/DESIGN.md.
 *
 * Suite fit (DOCS/SUITE_FIT_SPEC.md): the frame is the suite's. GeekShell and
 * GeekTopBar (app switcher, account menu, suite theme), GeekToastProvider for
 * toasts, GeekEmptyState / GeekErrorState. What is inside the frame is Airmail.
 *
 * Session: getMe() on load (session only); null → basegeek login. The API
 * calls then hit the passkey gate; <SecondFactorGate> asks for the passkey and
 * the interceptor replays the call.
 */
import React from 'react';
import { createPortal } from 'react-dom';
import {
  Alert, Badge, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Fab, IconButton, InputBase, List, ListItemButton,
  MenuItem, Select, Skeleton, Stack, Tooltip, Typography,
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
import MoveToInboxOutlinedIcon from '@mui/icons-material/MoveToInboxOutlined';
import ReplyIcon from '@mui/icons-material/Reply';
import ReplyAllIcon from '@mui/icons-material/ReplyAll';
import ForwardIcon from '@mui/icons-material/Forward';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import InboxOutlinedIcon from '@mui/icons-material/InboxOutlined';
import DraftsOutlinedIcon from '@mui/icons-material/DraftsOutlined';
import SendOutlinedIcon from '@mui/icons-material/SendOutlined';
import FolderOutlinedIcon from '@mui/icons-material/FolderOutlined';
import MailOutlineIcon from '@mui/icons-material/MailOutline';
import ChecklistIcon from '@mui/icons-material/Checklist';
import { SecondFactorGate, getMe, loginRedirect, logout, startRefreshTimer, stopRefreshTimer } from '@geeksuite/auth';
import { useThemeMode, useUser } from '@geeksuite/user';
import { GeekErrorState, GeekShell, GeekToastProvider, GeekTopBar, useBackToClose, useGeekShell, useGeekToastClearance, useRefetchOnResume, useToast } from '@geeksuite/ui';
import { addImageSender, api, bulkAction, getMessage, listFolders, getSendSetup, listMessages, moveMessage, notJunk, searchMessages, setFlagged, setSeen } from './api.js';
import { createSendClient } from './sendClient.js';
import { createDraftClient } from './draftClient.js';
import { createLocalDrafts } from './localDrafts.js';
import Compose from './Compose.jsx';
import SendProblems from './SendProblems.jsx';
import { dismiss, loadDismissed, problemRows } from './sendProblems.js';
import { addressLine, parseMessageLink, readerDate, rowWho, senderName, shortDate } from './format.js';
import { createRequestGuard } from './requestGuard.js';
import { navOf, navState, planFor } from './historyNav.js';
import { useMailScreen } from './layout.js';
import DockButton from './DockButton.jsx';
import MessageBody from './MessageBody.jsx';
import { whenOverlayEntryGone } from './overlayEntry.js';
import { MOVED_TEXT, undoPlan, undoSummary } from './undo.js';
import Attachments from './Attachments.jsx';
import { SHORTCUT_KEYS, neighbour, shortcutFor } from './shortcuts.js';
import ImagesBar from './ImagesBar.jsx';
import { BulkDock, SelectMark, SelectionBar } from './Selection.jsx';
import { BULK_ACTIONS, bulkErrorText, bulkSummary, goneUids, keptUids } from './bulk.js';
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
/** The list reads itself again this often while on screen, and at most this often on a return to the app. */
export const AUTO_REFRESH_POLL_MS = 60_000;
export const AUTO_REFRESH_MIN_MS = 30_000;

/** The folder was renumbered on the mail server since the list was read: the write was refused whole (READING_SPEC R1). */
const changedUnder = (err) => err?.response?.status === 409 && err.response.data?.error === 'uid_validity_changed';
const FOLDER_CHANGED_TEXT = 'This folder has changed on the mail server. Nothing was changed; the list has been read again.';

function triageErrorText(err) {
  const s = err?.response?.status;
  if (s === 501) return "This mail server doesn't support moving messages.";
  if (s === 404) return 'That message is no longer there. Refresh the list.';
  if (changedUnder(err)) return FOLDER_CHANGED_TEXT;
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
function Wordmark({ compact = false, hidden = false, crowded = false }) {
  const a = useAirmail();
  // `hidden` keeps the slot, so what follows stays at the right-hand end.
  if (hidden) return <Box sx={{ flex: 1, minWidth: 0 }} />;
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: '10px', flex: 1, minWidth: 0 }}>
      {/* `crowded`: one button more than usual in the bar. Under 380px that leaves the 30px mark no room, and it would sit on the next button. */}
      <Box aria-hidden data-mail-mark sx={{ width: 30, height: 30, flexShrink: 0, borderRadius: '8px', bgcolor: a.accent, color: a.onAccent, display: 'grid', placeItems: 'center', ...(crowded && { '@media (max-width: 379.95px)': { display: 'none' } }) }}>
        <MailOutlineIcon sx={{ fontSize: 18 }} />
      </Box>
      <Typography component="div" noWrap sx={{ fontFamily: SERIF, fontWeight: 700, fontSize: '1.25rem', lineHeight: 1, letterSpacing: '-0.01em', ...(compact && visuallyHidden) }}>MailGeek</Typography>
    </Box>
  );
}

/** Search box: Enter (or the search key on a phone keyboard) runs it; × clears. */
export function SearchBox({ active, onSearch, onClear, autoFocus = false, onEscape, sx, query = '' }) {
  const a = useAirmail();
  // `query`: what is being searched when the field is drawn again over a
  // search already showing (the phone's field after Back from a letter).
  const [text, setText] = React.useState(query);
  React.useEffect(() => { if (!active) setText(''); }, [active]);
  const submit = (e) => {
    e.preventDefault();
    const q = text.trim();
    if (q) onSearch(q); else onClear();
  };
  // The X empties the field. It ends a search only if one is showing: with
  // nothing searched there is nothing to undo, and the owner's "clear" would
  // close the open letter and reload the list for no reason (Gemmy #5132).
  const clear = () => { setText(''); if (active) onClear(); };
  return (
    <Box component="form" role="search" onSubmit={submit} sx={sx}>
      <InputBase
        fullWidth type="search" value={text} onChange={(e) => setText(e.target.value)} autoFocus={autoFocus}
        onKeyDown={onEscape ? (e) => { if (e.key === 'Escape') { e.stopPropagation(); onEscape(); } } : undefined}
        placeholder="Search this folder" inputProps={{ 'aria-label': 'Search this folder', maxLength: 200, enterKeyHint: 'search' }}
        startAdornment={<SearchIcon fontSize="small" sx={{ mr: '8px', color: a.ink2 }} />}
        endAdornment={(active || text.length > 0) ? (
          <IconButton onClick={clear} aria-label="Clear search" sx={{ ...TAP, mr: '-10px', color: a.ink2 }}><CloseIcon fontSize="small" /></IconButton>
        ) : null}
        sx={{
          height: 44, pl: '14px', pr: '12px', borderRadius: '22px', color: a.ink,
          bgcolor: alpha(a.ink, a.tint.field), border: `1px solid ${a.border}`,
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

const folderLabel = (f) => {
  if (f.path === 'INBOX') return 'Inbox';
  if (f.specialUse === '\\Junk') return 'Spam';
  return f.name || f.path;
};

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
    <Box component="span" role="img" aria-label={`${count} unread`} sx={{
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

/**
 * `fabSpace`: leave room under the last row for the phone's New message button.
 *
 * `selection` turns on picking several messages (without it the list is as it
 * always was): { active, selected: Set<uid>, busy, can, readNext, flagNext,
 * onStart, onToggle(uid), onAll, onNone, onDone, onAction(kind), dockRef, dockAtTop }. A row's
 * stamp picks it; while `active`, so does the row itself, and nothing opens.
 */
export function MessageListView({ folder, folders, onFolder, items, total, loading, error, onOpen, onMore, onRefresh, selectedUid, search, onClearSearch, fabSpace = false, selection, scrollMemory, showRecipients = false, focusUid, snippets = false, stale = false }) {
  const a = useAirmail();
  // The folder menu is a layer over the list, so the phone's Back closes it
  // and does not leave the app (F1). While it is open it holds one history
  // entry. Picking a folder closes the menu first and changes folder once
  // that entry is gone: the mailbox's own history then follows the change
  // from the entry it knows, not from the menu's.
  const [foldersOpen, setFoldersOpen] = React.useState(false);
  useBackToClose(foldersOpen, () => setFoldersOpen(false));
  // One change waiting at a time; a second pick replaces the first, and
  // nothing fires once the list is gone (Gemmy #5245).
  const pendingFolder = React.useRef(null);
  React.useEffect(() => () => { pendingFolder.current?.(); pendingFolder.current = null; }, []);
  const pickFolder = (value) => {
    setFoldersOpen(false);
    pendingFolder.current?.();
    pendingFolder.current = null;
    if (value === folder) return;
    // With the menu closed (a key on the closed box) there is no entry to
    // wait for, and whenOverlayEntryGone runs the change at once.
    pendingFolder.current = whenOverlayEntryGone(() => { pendingFolder.current = null; onFolder(value); });
  };
  // On a phone the list leaves the screen while a letter is open. It comes back
  // where it was: the place is kept as it scrolls and put back when it returns.
  const scroller = React.useRef(null);
  // One tab stop for the whole list (F16): the row last focused, else the
  // open letter's, else the first. Up and Down move between rows, Home and End
  // jump, Enter opens and Space picks. The stamps stay clickable but leave the
  // tab order: fifty rows were a hundred stops before the letter.
  const [cursorUid, setCursorUid] = React.useState(() => focusUid?.current ?? null);
  const has = (uid) => uid != null && items.some((m) => m.uid === uid);
  const stopUid = has(cursorUid) ? cursorUid : has(selectedUid) ? selectedUid : items[0]?.uid;
  const onListKey = (e) => {
    const row = e.target.closest?.('[data-row]');
    if (!row || e.altKey || e.ctrlKey || e.metaKey) return;
    const rows = [...e.currentTarget.querySelectorAll('[data-row]')];
    const at = rows.indexOf(row);
    const to = e.key === 'ArrowDown' ? at + 1 : e.key === 'ArrowUp' ? at - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : null;
    if (to == null) return;
    e.preventDefault();
    rows[Math.max(0, Math.min(rows.length - 1, to))]?.focus();
  };
  React.useLayoutEffect(() => {
    if (scrollMemory && scroller.current && scrollMemory.current > 0) scroller.current.scrollTop = scrollMemory.current;
    // Back from a letter on a phone: focus returns to the row it was opened from (F16).
    if (focusUid && focusUid.current != null) {
      scroller.current?.querySelector(`[data-row="${focusUid.current}"]`)?.focus({ preventScroll: true });
      focusUid.current = null;
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const folderNow = folders.find((x) => x.path === folder);
  const searching = Boolean(search);
  const picking = Boolean(selection?.active);
  // The actions sit under the thumb on a phone, and under the count on a wide
  // screen, where the foot of the list is where toasts land.
  const dock = picking && (
    <BulkDock
      count={selection.selected.size} busy={selection.busy} can={selection.can} top={Boolean(selection.dockAtTop)}
      readNext={selection.readNext} flagNext={selection.flagNext} onAction={selection.onAction} dockRef={selection.dockRef}
    />
  );
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', minHeight: 0, height: '100%', bgcolor: a.paper, color: a.ink }}>
      {/* The folder title is a menu, so the list gets a heading of its own for screen readers (F32). */}
      <Typography component="h2" sx={visuallyHidden}>{searching ? 'Search results' : `${folderNow ? folderLabel(folderNow) : folder} messages`}</Typography>
      {picking ? (
        <SelectionBar
          count={selection.selected.size} shown={items.length} total={total} searching={searching} busy={selection.busy}
          onAll={selection.onAll} onNone={selection.onNone} onDone={selection.onDone}
        />
      ) : (
      <Stack direction="row" alignItems="center" sx={{ pl: '16px', pr: '8px', pt: '8px', pb: '4px', gap: '8px' }}>
        <Select
          variant="standard" disableUnderline value={folder} onChange={(e) => pickFolder(e.target.value)} inputProps={{ 'aria-label': 'Folder' }}
          open={foldersOpen} onOpen={() => setFoldersOpen(true)} onClose={() => setFoldersOpen(false)}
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
        {selection && items.length > 0 && (
          <Tooltip title="Select messages"><IconButton onClick={selection.onStart} aria-label="Select messages" sx={{ ...TAP, color: a.ink2 }}><ChecklistIcon /></IconButton></Tooltip>
        )}
        <Tooltip title="Refresh"><span><IconButton onClick={onRefresh} disabled={loading} aria-label="Refresh" sx={{ ...TAP, color: a.ink2 }}><RefreshIcon /></IconButton></span></Tooltip>
      </Stack>
      )}
      {/* The search field itself is in the top bar; what it found, and the way out, stay with the list. */}
      {searching && !loading && !error && (
        <Stack direction="row" alignItems="center" sx={{ pl: '16px', pr: '8px', pb: '4px', gap: '4px' }}>
          <Typography variant="caption" sx={{ flex: 1, minWidth: 0, color: a.ink2, fontSize: '0.75rem' }} role="status">
            {search.total === 0 ? `No matches for “${search.query}”.`
              : `${search.total} match${search.total === 1 ? '' : 'es'} for “${search.query}”${search.truncated ? `, newest ${items.length} shown` : ''}.`}
          </Typography>
          {onClearSearch && <IconButton onClick={onClearSearch} aria-label="Clear search" sx={{ ...TAP, color: a.ink2 }}><CloseIcon fontSize="small" /></IconButton>}
        </Stack>
      )}
      {picking && selection.dockAtTop && dock}
      <Box aria-hidden sx={{ height: '1px', bgcolor: a.rule, flexShrink: 0 }} />
      {/* Saved mail, shown while the mail server is out of reach: said once, quietly (READING_SPEC R1). */}
      {stale && !error && (
        <Typography role="status" data-stale sx={{ px: '16px', py: '8px', fontSize: '0.75rem', lineHeight: 1.4, color: a.ink2, borderBottom: `1px solid ${a.rule}` }}>
          Showing saved mail. The mail server can&rsquo;t be reached.
        </Typography>
      )}
      {/* With mail on screen a failure is a note above it; it never hides what is already loaded. */}
      {error && items.length > 0 && <Alert severity="error" sx={{ m: '12px' }}>{error}</Alert>}
      {error && items.length === 0 && !loading && (
        <GeekErrorState title="Could not load this folder." description={error} onRetry={onRefresh} />
      )}
      <List ref={scroller} onKeyDown={onListKey} onScroll={scrollMemory ? (e) => { scrollMemory.current = e.currentTarget.scrollTop; } : undefined} disablePadding sx={{ overflowY: 'auto', flex: 1, overscrollBehavior: 'contain', pb: fabSpace && !picking ? 'calc(88px + env(safe-area-inset-bottom))' : 0 }}>
        {items.map((m) => {
          const unread = !m.seen;
          const selected = m.uid === selectedUid;
          const picked = Boolean(selection?.selected.has(m.uid));
          const lit = selected || picked;
          const { text: who, name: whoName } = rowWho(m, showRecipients);
          return (
            // The row is the stamp (which picks the message) and the rest (which opens it).
            // The grounds and the hairline belong to the row, so the two read as one.
            <Box
              component="li" key={m.uid}
              sx={{
                display: 'flex', alignItems: 'stretch', position: 'relative', listStyle: 'none',
                bgcolor: lit ? alpha(a.accent, a.tint.selected) : unread ? alpha(a.accent, a.tint.unread) : 'transparent',
                // The hairline starts where the text does, so the stamps read as one column.
                '&::after': { content: '""', position: 'absolute', left: 68, right: 0, bottom: 0, height: '1px', bgcolor: a.rule, pointerEvents: 'none' },
                ...(selected && { '&::before': { content: '""', position: 'absolute', left: 0, top: 0, bottom: 0, width: 3, bgcolor: a.accent, pointerEvents: 'none' } }),
              }}
            >
              {selection && (
                <SelectMark
                  tabIndex={-1}
                  checked={picked} disabled={selection.busy} name={whoName} unread={unread}
                  label={`Select: ${who}, ${m.subject || '(no subject)'}`}
                  onToggle={() => selection.onToggle(m.uid)}
                />
              )}
              <ListItemButton
                onClick={() => (picking ? selection.onToggle(m.uid) : onOpen(m))} selected={selected} disabled={picking && selection.busy}
                data-row={m.uid} tabIndex={m.uid === stopUid ? 0 : -1} onFocus={() => setCursorUid(m.uid)}
                // Space picks the message; Enter (and a click) opens it.
                onKeyUp={selection && !picking ? (e) => { if (e.key === ' ' && e.target === e.currentTarget) { e.preventDefault(); selection.onToggle(m.uid); } } : undefined}
                sx={{
                  m: 0, borderRadius: 0, pl: selection ? 0 : '16px', pr: '16px', py: '10px', gap: '12px', minHeight: 68, minWidth: 0, flex: 1, alignItems: 'center',
                  bgcolor: 'transparent',
                  '@media (hover: hover)': { '&:hover': { bgcolor: alpha(a.accent, 0.04) } },
                  '&.Mui-selected, &.Mui-selected:hover': { bgcolor: 'transparent', color: a.ink },
                  '&.Mui-focusVisible': { outline: `2px solid ${a.accent}`, outlineOffset: -2, bgcolor: 'transparent' },
                  '&.Mui-disabled': { opacity: 1 },
                }}
              >
                {!selection && <Stamp name={whoName} unread={unread} />}
                <Box sx={{ minWidth: 0, flex: 1 }}>
                  <Stack direction="row" alignItems="baseline" sx={{ gap: '8px' }}>
                    <Typography noWrap sx={{ flex: 1, fontSize: '0.9375rem', lineHeight: 1.4, color: a.ink, fontWeight: unread ? 700 : 400 }}>{who}</Typography>
                    {m.flagged && <FlagIcon titleAccess="Flagged" sx={{ flexShrink: 0, alignSelf: 'center', fontSize: 16, color: a.red }} />}
                    <Typography sx={{ flexShrink: 0, fontSize: '0.75rem', lineHeight: 1.4, fontVariantNumeric: 'tabular-nums', color: unread ? a.accent : a.ink2, fontWeight: unread ? 700 : 400 }}>{shortDate(m.date)}</Typography>
                  </Stack>
                  <Typography noWrap sx={{ fontSize: '0.875rem', lineHeight: 1.45, fontWeight: unread ? 600 : 400, color: unread ? a.ink : a.ink2 }}>
                    {m.subject || '(no subject)'}
                    {/* The first words of the letter, in whatever room the subject leaves (a long subject leaves none). */}
                    {snippets && m.snippet ? (
                      <Box component="span" data-snippet sx={{ fontWeight: 400, color: a.ink2 }}>
                        <Box component="span" aria-hidden sx={{ mx: '6px', opacity: 0.6 }}>·</Box>{m.snippet}
                      </Box>
                    ) : null}
                  </Typography>
                  {unread && <Box component="span" sx={visuallyHidden}>Unread</Box>}
                </Box>
              </ListItemButton>
            </Box>
          );
        })}
        {/* Everything in the list is a list item, the notes at its foot too (F32). */}
        {!loading && !error && items.length === 0 && !searching && <Box component="li" sx={{ listStyle: 'none' }}><EmptyState title="No messages." hint="Nothing has landed in this folder." /></Box>}
        {!loading && !error && items.length === 0 && searching && <Box component="li" sx={{ listStyle: 'none' }}><EmptyState title="Nothing matches." hint="Search looks in this folder only." /></Box>}
        {loading && items.length === 0 && <Box component="li" sx={{ listStyle: 'none' }}><ListSkeleton /></Box>}
        {loading && items.length > 0 && <Box component="li" sx={{ listStyle: 'none', p: '24px', display: 'grid', placeItems: 'center' }}><CircularProgress size={24} aria-label="Loading" /></Box>}
        {!loading && !searching && items.length < total && (
          <Box component="li" sx={{ listStyle: 'none', p: '16px', textAlign: 'center' }}><Button variant="outlined" onClick={onMore} sx={{ minHeight: 44, px: '20px', borderRadius: '22px' }}>Load older</Button></Box>
        )}
      </List>
      {picking && !selection.dockAtTop && dock}
    </Box>
  );
}

/** `keys`: the keyboard shortcut for this action, shown in the tooltip and told to assistive tech. */
function ActionButton({ label, onClick, disabled, children, color, keys }) {
  return (
    <Tooltip title={keys ? `${label} (${keys})` : label} describeChild>
      <span><IconButton onClick={onClick} disabled={disabled} aria-label={label} aria-keyshortcuts={keys || undefined} sx={{ ...TAP, ...(color && { color }) }}>{children}</IconButton></span>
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
// The scroll box's top and bottom padding plus the frame's border.
const FRAME_GAP = 48;
/** More recipients than this and the reader folds the line (F18). */
const RECIPIENTS_SHOWN = 3;

/** The inner height of `ref`'s element while `on`, kept current on resize. */
function usePaneHeight(ref, on) {
  const [h, setH] = React.useState(0);
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!on || !el) { setH(0); return undefined; }
    const read = () => setH(el.clientHeight);
    read();
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(read) : null;
    ro?.observe(el);
    window.addEventListener('resize', read);
    return () => { ro?.disconnect(); window.removeEventListener('resize', read); };
  }, [ref, on]);
  return h;
}

/**
 * The buttons for the open message, in three groups: `answer` (edit, reply,
 * reply all, forward), `mark` (read, flag) and `file` (archive, junk, trash).
 * `show` picks the groups; `labeled` draws them as dock buttons with a word
 * under each icon. One source, so the letter's own bar, the phone's dock and
 * the top bar can never offer different things.
 */
export function ReaderActions({ message, show = ['answer', 'mark', 'file'], labeled = false, can = {}, busy = false, onToggleRead, onToggleFlag, onMove, onNotJunk, onReply, onReplyAll, onForward, onEdit }) {
  const a = useAirmail();
  if (!message) return null;
  const B = labeled ? DockButton : ActionButton;
  const has = (group) => show.includes(group);
  return (
    <>
      {has('answer') && (
        <>
          {onEdit && <B label="Edit draft" text="Edit" onClick={onEdit} disabled={busy} color={a.accent}><EditOutlinedIcon /></B>}
          {onReply && <B label="Reply" text="Reply" onClick={onReply} color={a.accent} keys={SHORTCUT_KEYS.reply}><ReplyIcon /></B>}
          {onReplyAll && <B label="Reply all" text="Reply all" onClick={onReplyAll}><ReplyAllIcon /></B>}
          {onForward && <B label="Forward" text="Forward" onClick={onForward}><ForwardIcon /></B>}
        </>
      )}
      {has('mark') && (
        <>
          <B label={message.seen ? 'Mark unread' : 'Mark read'} text={message.seen ? 'Unread' : 'Read'} onClick={onToggleRead} disabled={busy}>
            {message.seen ? <MarkEmailUnreadOutlinedIcon /> : <MarkEmailReadOutlinedIcon />}
          </B>
          <B label={message.flagged ? 'Unflag' : 'Flag'} text={message.flagged ? 'Unflag' : 'Flag'} onClick={onToggleFlag} disabled={busy} color={message.flagged ? a.red : undefined}>
            {message.flagged ? <FlagIcon /> : <FlagOutlinedIcon />}
          </B>
        </>
      )}
      {has('file') && (
        <>
          {can.archive && <B label="Archive" text="Archive" onClick={() => onMove('archive')} disabled={busy} keys={SHORTCUT_KEYS.archive}><ArchiveOutlinedIcon /></B>}
          {can.junk && <B label="Spam" text="Spam" onClick={() => onMove('junk')} disabled={busy}><ReportGmailerrorredIcon /></B>}
          {can.notJunk && <B label="Not spam" text="Not spam" onClick={onNotJunk} disabled={busy}><MarkunreadMailboxOutlinedIcon /></B>}
          {can.inbox && <B label="Move to Inbox" text="Inbox" onClick={() => onMove('inbox')} disabled={busy}><MoveToInboxOutlinedIcon /></B>}
          {can.trash && <B label="Trash" text="Trash" onClick={() => onMove('trash')} disabled={busy} keys={SHORTCUT_KEYS.trash}><DeleteOutlineIcon /></B>}
        </>
      )}
    </>
  );
}

/**
 * Where the letter's buttons go:
 *   topRow (a wide screen)   every action in one bar above the letter
 *   dock (a phone, upright)  answering and filing in a labeled bar at the foot,
 *                            under the thumb. Read and flag are then in the
 *                            top bar (the owner passes topRow={false}); left
 *                            alone, they keep a row here.
 *   neither (a phone on its side) the owner draws all of them in the top bar,
 *                            so the letter keeps the little height there is.
 */
/**
 * The letter's actions at the foot of a phone. Toasts stay above it: one that
 * says "Archived. Undo" must not cover Reply and Archive on the next letter.
 */
function ReaderDock({ actions }) {
  const a = useAirmail();
  const ref = React.useRef(null);
  useGeekToastClearance(ref, true);
  return (
    <Stack ref={ref} direction="row" alignItems="center" justifyContent="space-around" role="toolbar" aria-label="Actions for this message" sx={{
      flexShrink: 0, px: '4px', gap: '2px', pt: '4px', pb: 'calc(4px + env(safe-area-inset-bottom))', color: a.ink2,
      bgcolor: a.paper, borderTop: `1px solid ${a.rule}`,
    }}>
      <ReaderActions {...actions} show={['answer', 'file']} labeled />
    </Stack>
  );
}

export function MessageReader({ message, loading, error, onRetry, onBack, showBack, can = {}, busy = false, dock = false, topRow = true, fit = true, onToggleRead, onToggleFlag, onMove, onNotJunk, onReply, onReplyAll, onForward, onEdit, imagesBusy = false, onShowImages, onAlwaysImages, onNotice, focusTitle = false }) {
  const a = useAirmail();
  const actions = { message, can, busy, onToggleRead, onToggleFlag, onMove, onNotJunk, onReply, onReplyAll, onForward, onEdit };
  const sender = message ? senderName(message.from) : '';
  // The letter's frame is sized to the pane it is in, whatever the layout:
  // the header scrolls away, then the frame fills the pane and scrolls alone.
  // A guess from the screen's height was too tall for the pane under the list
  // and for a phone on its side, and scrolled the pane and the frame at once.
  const scrollBox = React.useRef(null);
  const paneHeight = usePaneHeight(scrollBox, fit);
  // Where the letter fills the screen, opening it moves focus to its subject,
  // so a keyboard or a screen reader starts at the letter and not at <body> (F16).
  const title = React.useRef(null);
  const shownUid = message && !loading ? message.uid : null;
  React.useEffect(() => {
    if (focusTitle && shownUid != null) title.current?.focus({ preventScroll: true });
  }, [focusTitle, shownUid]);
  // A long To and Cc list is held to two lines until asked for (F18).
  const [allTo, setAllTo] = React.useState(false);
  React.useEffect(() => { setAllTo(false); }, [shownUid]);
  const manyTo = message ? (message.to?.length || 0) + (message.cc?.length || 0) > RECIPIENTS_SHOWN : false;
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0, minHeight: 0, height: '100%', bgcolor: a.paper, color: a.ink }}>
      {topRow && (
        <Stack direction="row" alignItems="center" sx={{ px: '4px', minHeight: 52, flexShrink: 0, gap: '2px', color: a.ink2, borderBottom: `1px solid ${a.rule}` }}>
          {showBack && <IconButton onClick={onBack} aria-label="Back to list" sx={{ ...TAP, color: a.ink }}><ArrowBackIcon /></IconButton>}
          {!dock && <ReaderActions {...actions} show={['answer']} />}
          <Box sx={{ flex: 1 }} />
          <ReaderActions {...actions} show={['mark']} />
          {!dock && <ReaderActions {...actions} show={['file']} />}
        </Stack>
      )}
      <Box ref={scrollBox} sx={{ flex: 1, minHeight: 0, overflowY: 'auto', overscrollBehavior: 'contain', px: { xs: '16px', md: '32px' }, pt: { xs: '16px', md: '24px' }, pb: '16px' }}>
        {loading && <Box sx={{ p: '24px', display: 'grid', placeItems: 'center' }}><CircularProgress size={24} aria-label="Loading" /></Box>}
        {error && !loading && <GeekErrorState title="Could not open this message." description={error} onRetry={onRetry} />}
        {message && !loading && (
          <Box sx={{ maxWidth: 820, mx: 'auto', ...riseIn }}>
            <Typography component="h1" ref={title} tabIndex={-1} sx={{ '&:focus': { outline: 'none' }, fontFamily: SERIF, fontWeight: 700, fontSize: { xs: '1.375rem', md: '1.625rem' }, lineHeight: 1.25, letterSpacing: '-0.01em', wordBreak: 'break-word', mb: '16px' }}>
              {message.subject || '(no subject)'}
            </Typography>
            <Stack direction="row" alignItems="flex-start" sx={{ gap: '12px', mb: '16px' }}>
              <Stamp name={sender} />
              <Box sx={{ minWidth: 0, flex: 1 }}>
                <Typography sx={{ fontSize: '0.9375rem', lineHeight: 1.4, wordBreak: 'break-word' }}>
                  <b>{sender}</b>{' '}
                  <Box component="span" sx={{ color: a.ink2, fontSize: '0.8125rem' }}>{message.from?.[0]?.address && message.from[0].name ? `<${message.from[0].address}>` : ''}</Box>
                </Typography>
                <Typography component="div" id="reader-recipients" sx={{
                  fontSize: '0.8125rem', lineHeight: 1.45, color: a.ink2, wordBreak: 'break-word',
                  ...(manyTo && !allTo && { display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: 2, overflow: 'hidden' }),
                }}>
                  To {addressLine(message.to)}{message.cc?.length ? ` · Cc ${addressLine(message.cc)}` : ''}
                </Typography>
                {manyTo && (
                  <Button size="small" onClick={() => setAllTo((v) => !v)} aria-expanded={allTo} aria-controls="reader-recipients"
                    sx={{ minHeight: 44, my: '-8px', ml: '-8px', px: '8px', fontSize: '0.8125rem' }}>
                    {allTo ? 'Show fewer' : `Show all ${(message.to?.length || 0) + (message.cc?.length || 0)} recipients`}
                  </Button>
                )}
                <Typography component="div" sx={{ fontSize: '0.75rem', lineHeight: 1.45, color: a.ink2, fontVariantNumeric: 'tabular-nums' }}>
                  {readerDate(message.date)}
                </Typography>
              </Box>
            </Stack>
            {/* Once the letter's own pictures show, the bar is noise (Chef #4800). */}
            {message.remoteImages > 0 && !message.remoteImagesLoaded && !(message.inlineImages > 0) && (
              <ImagesBar
                count={message.remoteImages}
                sender={message.from?.[0]?.address || ''}
                canAlways={message.canAlwaysLoadImages === true && Boolean(onAlwaysImages)}
                busy={imagesBusy}
                onShow={onShowImages}
                onAlways={onAlwaysImages}
              />
            )}
            <Attachments folder={message.folder} uid={message.uid} files={message.attachments} onError={onNotice} />
            <Box sx={{ borderTop: `1px solid ${a.rule}`, pt: '16px' }}>
              <MessageBody html={message.html} text={message.text} height={fit && paneHeight ? Math.max(200, paneHeight - FRAME_GAP) : undefined} />
            </Box>
          </Box>
        )}
      </Box>
      {dock && message && <ReaderDock actions={actions} />}
    </Box>
  );
}

const iconSx = { fontSize: 20 };

function accountName(user) {
  return user?.displayName || user?.name || user?.username || user?.email?.split('@')[0] || '';
}

/**
 * The suite top bar, with MailGeek's own controls in its slots (SUITE_FIT_SPEC §3).
 *
 *   desktop:       wordmark · search · problems, notifications, New message · theme, switcher, account
 *   phone, list:   wordmark · search toggle, problems · switcher, account (notifications, theme and sign out in its menu)
 *   phone, reader: Back · stamp · read, flag · problems, New message · switcher, account
 *   phone on its side, reader: Back · every action for the letter · problems · switcher, account
 *     (the letter then has no bar of its own: the screen is too short for three)
 *
 * On a phone the search toggle swaps the wordmark for the field; Back or
 * clearing brings the wordmark back. The theme toggle folds into the account
 * menu by itself below the shell's breakpoint.
 */
function MailTopBar({ user, reading, composeInBar = false, readerActions = null, readerFull = false, fabShown = false, problemCount, onProblems, onNotifications, canSend, onCompose, search, onSearch, onClearSearch, onBack, onSignOut }) {
  const a = useAirmail();
  const { isMobile } = useGeekShell();
  const { theme: mode, toggleTheme } = useThemeMode();
  const [searchOpen, setSearchOpen] = React.useState(false);
  const searching = Boolean(search);
  const phoneSearch = isMobile && !reading && (searchOpen || searching);

  // Closing phone search hands focus back to the toggle, a new element by then.
  const toggleRef = React.useRef(null);
  const wasSearching = React.useRef(phoneSearch);
  React.useEffect(() => {
    if (wasSearching.current && !phoneSearch && isMobile && !reading) toggleRef.current?.focus();
    wasSearching.current = phoneSearch;
  }, [phoneSearch, isMobile, reading]);

  // A search that ends by any road (the X, Back, a change of folder) takes the phone's field with it.
  const wasActive = React.useRef(searching);
  React.useEffect(() => {
    if (wasActive.current && !searching) setSearchOpen(false);
    wasActive.current = searching;
  }, [searching]);

  const closeSearch = () => { setSearchOpen(false); if (searching) onClearSearch(); };
  const field = (props) => (
    <SearchBox active={searching} query={search?.query || ''} onSearch={onSearch} onClear={() => { setSearchOpen(false); onClearSearch(); }} {...props} />
  );

  const problemsButton = problemCount > 0 && (
    <Tooltip title="Sending problems">
      <IconButton onClick={onProblems} aria-label={`Sending problems (${problemCount})`} color="warning" sx={TAP}>
        <Badge badgeContent={problemCount} color="warning"><ReportProblemOutlinedIcon /></Badge>
      </IconButton>
    </Tooltip>
  );
  const name = accountName(user);
  const account = {
    name: name || undefined,
    secondary: user?.email && user.email !== name ? user.email : undefined,
    initials: (name || 'M').charAt(0).toUpperCase(),
    extraItems: isMobile
      ? [{ id: 'notifications', label: 'Notifications', icon: <NotificationsNoneIcon sx={iconSx} />, onClick: onNotifications }]
      : undefined,
    onSignOut,
  };

  let leading;
  let mobileActions = null;
  if (phoneSearch) {
    leading = <IconButton onClick={closeSearch} aria-label="Close search" sx={{ ...TAP, ml: '-8px', color: a.ink }}><ArrowBackIcon /></IconButton>;
  } else if (reading) {
    // One pane and a letter in it. `reading` follows the mailbox's own layout,
    // not the shell's breakpoint: a big phone on its side is wider than that
    // breakpoint and still shows one pane, so it needs Back here too.
    leading = <IconButton onClick={onBack} aria-label="Back to list" sx={{ ...TAP, ml: '-8px', color: a.ink }}><ArrowBackIcon /></IconButton>;
    mobileActions = (
      <>
        {readerActions}
        {problemsButton}
        {!readerFull && canSend && <Tooltip title="New message"><IconButton onClick={onCompose} aria-label="New message" sx={{ ...TAP, color: a.accent }}><EditOutlinedIcon /></IconButton></Tooltip>}
      </>
    );
  } else {
    mobileActions = (
      <>
        <Tooltip title="Search"><IconButton ref={toggleRef} onClick={() => setSearchOpen(true)} aria-label="Search mail" aria-expanded="false" sx={{ ...TAP, color: a.ink2 }}><SearchIcon /></IconButton></Tooltip>
        {problemsButton}
        {composeInBar && canSend && <Tooltip title="New message"><IconButton onClick={onCompose} aria-label="New message" sx={{ ...TAP, color: a.accent }}><EditOutlinedIcon /></IconButton></Tooltip>}
      </>
    );
  }

  return (
    <GeekTopBar
      elevation={0}
      currentApp={APP}
      leading={leading}
      // The field takes focus when the person opens it, not when it comes back with results
      // already showing: that would raise the keyboard over them and take focus from the row (Gemmy #5536).
      title={phoneSearch ? field({ autoFocus: !searching, onEscape: closeSearch }) : <Wordmark compact={reading} hidden={reading && readerFull} crowded={reading && problemCount > 0} />}
      search={isMobile || reading ? undefined : field({ sx: { maxWidth: 520, mx: 'auto' } })}
      themeMode={mode}
      onThemeToggle={toggleTheme}
      actions={reading ? mobileActions : (
        <>
          {problemsButton}
          <Tooltip title="Notifications"><IconButton onClick={onNotifications} aria-label="Notifications" sx={{ ...TAP, color: a.ink2 }}><NotificationsNoneIcon /></IconButton></Tooltip>
          {/* Not while the list's floating button is on screen: one New message at a time. */}
          {canSend && !fabShown && (
            <Button variant="contained" onClick={onCompose} aria-label="New message" startIcon={<EditOutlinedIcon />} sx={{ minHeight: 44, mx: '4px', px: '16px', borderRadius: '20px', whiteSpace: 'nowrap' }}>
              New message
            </Button>
          )}
        </>
      )}
      mobileActions={mobileActions}
      account={account}
      sx={{
        bgcolor: a.paper, color: a.ink, backgroundImage: 'none', boxShadow: 'none', border: 0,
        '& .MuiToolbar-root': { pl: '16px', pr: '8px', gap: '4px' },
        '& [data-geek-topbar="theme"], & [data-geek-topbar="switcher"]': { color: a.ink2 },
        // The field takes the width while phone search is open.
        ...(phoneSearch ? { '& [data-geek-topbar="switcher"], & [data-geek-topbar="account"]': { display: 'none' } } : null),
      }}
    />
  );
}

/**
 * The mailbox. It owns the state the top bar shows, so it draws the bar
 * itself, into the slot the shell holds for it (`barSlot`).
 */
function Mailbox({ user, barSlot }) {
  // Phone: one pane at a time. Stacked (portrait, wide enough) and side by
  // side both keep the list and the letter on screen, and act as one: the
  // letter's actions in its own bar, New message in the top bar.
  const mailScreen = useMailScreen();
  const { layout } = mailScreen;
  const wide = layout !== 'phone';
  // One pane on a screen too short for a bar above the letter and a dock below it.
  const short = !wide && mailScreen.short;
  const stacked = layout === 'stacked';
  const a = useAirmail();
  const { isMobile: barIsMobile } = useGeekShell();
  const { notify, dismiss: dismissToast } = useToast();
  const toastError = (text) => notify(text, { tone: 'error', duration: 5000 });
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
  // Which numbering the rows on screen belong to (the folder's UIDVALIDITY, as
  // the list that filled them said). Set exactly where the rows are set; every
  // read and write of one of those rows sends it along, and the server refuses
  // a write if the folder has been renumbered since (READING_SPEC R1). null:
  // the server named none, and calls go out as they always did.
  const listValidity = React.useRef(null);
  const stamp = () => (listValidity.current ? [listValidity.current] : []);
  // The list on screen is saved mail: the mail server could not be reached.
  const [stale, setStale] = React.useState(false);
  const [search, setSearch] = React.useState(null); // { query, total, truncated }
  const searchingNow = Boolean(search);
  const searchNow = React.useRef(search);
  searchNow.current = search;
  const [busy, setBusy] = React.useState(false);
  const [imagesBusy, setImagesBusy] = React.useState(false);
  // Picking several messages in the list. The UIDs are this folder's: the
  // selection ends with the folder and with a search, and drops whatever a
  // reload no longer shows.
  const [selecting, setSelecting] = React.useState(false);
  const [selected, setSelected] = React.useState(() => new Set());
  const [bulkBusy, setBulkBusy] = React.useState(false);
  React.useEffect(() => {
    const inbox = folders.find((f) => f.path === 'INBOX');
    const unread = Number(inbox?.unseen) || 0;
    document.title = unread > 0 ? `(${unread}) MailGeek` : 'MailGeek';
    return () => { document.title = 'MailGeek'; };
  }, [folders]);
  const dockRef = React.useRef(null);
  const folderNow = React.useRef(folder);
  folderNow.current = folder;
  const stopSelecting = React.useCallback(() => { setSelecting(false); setSelected((prev) => (prev.size ? new Set() : prev)); }, []);
  React.useEffect(() => {
    setSelected((prev) => {
      if (prev.size === 0) return prev;
      const shown = new Set(items.map((m) => m.uid));
      const next = new Set([...prev].filter((uid) => shown.has(uid)));
      return next.size === prev.size ? prev : next;
    });
  }, [items]);
  // Folder and UID together: the same UID can exist in two folders.
  const openKey = React.useRef(null);
  openKey.current = open?.uid ? `${folder}\u0000${open.uid}` : null;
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
  const [discardUnsaved, setDiscardUnsaved] = React.useState(false);
  useBackToClose(discardUnsaved && unsaved.length > 0, () => setDiscardUnsaved(false));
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
    // Closed by a button, the compose still holds its history entry for a
    // moment: the letter under it closes once that entry is gone, so the
    // mailbox steps back once, from its own entry (Gemmy #5245).
    if (wasDraft) {
      pendingReaderClose.current?.();
      pendingReaderClose.current = whenOverlayEntryGone(() => { pendingReaderClose.current = null; setOpen(null); setMessage(null); loadPage(folder, 1, false, { fresh: true }); });
    }
  };
  const pendingReaderClose = React.useRef(null);
  React.useEffect(() => () => { pendingReaderClose.current?.(); pendingReaderClose.current = null; }, []);
  React.useEffect(() => { if (problems.length === 0) setProblemsOpen(false); }, [problems.length]);

  const loadFolders = React.useCallback(async () => {
    try { setFolders(await listFolders()); } catch { /* list shows its own error */ }
  }, []);

  // One guard for everything that fills the list: a slow page or search that
  // finishes after a newer one never overwrites it (Boss, triage gate).
  const listGuard = React.useRef(null);
  if (!listGuard.current) listGuard.current = createRequestGuard();

  // A load the person asked for is under way. A ref, set before the request
  // starts: the quiet refresh reads it at once, not after React's next
  // commit, so it can never slip in and supersede such a load (which would
  // leave the spinner up: a superseded load does not clear it) (Gemmy #5470).
  const fgLoading = React.useRef(false);
  // Counts every change the app itself makes to the rows on screen (a letter
  // marked read, a flag, a move). A quiet read that was already on its way
  // when one happened is older than the screen and is dropped (Gemmy #5470).
  const localEdits = React.useRef(0);
  const touchList = () => { localEdits.current += 1; };
  // Restarts the quiet refresh's clock after a read the person made themselves.
  const markFresh = React.useRef(null);

  const loadPage = React.useCallback(async (f, p, append, { fresh = false } = {}) => {
    fgLoading.current = true;
    setListLoading(true);
    setListError('');
    try {
      const res = await listGuard.current.run((signal) => listMessages(f, p, signal, ...(fresh ? [{ fresh: true }] : [])));
      if (res.stale) return;
      const out = res.value;
      // An older page that comes back under another numbering cannot be joined
      // to the rows on screen: the folder is read again from the top.
      if (append && listValidity.current && out.uidValidity && out.uidValidity !== listValidity.current) {
        loadPageAgain.current(f);
        return;
      }
      fgLoading.current = false;
      listValidity.current = out.uidValidity || null;
      setStale(out.stale === true);
      setTotal(out.total);
      setPage(p);
      setItems((prev) => (append ? [...prev, ...out.messages] : out.messages));
      setListLoading(false);
      if (p === 1 && !append) markFresh.current?.();
    } catch (err) {
      fgLoading.current = false;
      setListError(errorText(err));
      setListLoading(false);
    }
  }, []);

  const loadPageAgain = React.useRef(() => {});
  loadPageAgain.current = (f) => loadPage(f, 1, false);
  React.useEffect(() => { loadFolders(); }, [loadFolders]);
  const [notifOpen, setNotifOpen] = React.useState(false);
  const listScroll = React.useRef(0);
  React.useEffect(() => { listScroll.current = 0; listValidity.current = null; setStale(false); setOpen(null); setMessage(null); setSearch(null); stopSelecting(); loadPage(folder, 1, false); }, [folder, loadPage, stopSelecting]);

  const runSearch = async (q) => {
    fgLoading.current = true;
    setListLoading(true);
    setListError('');
    setOpen(null);
    setMessage(null);
    stopSelecting();
    listScroll.current = 0;
    try {
      const res = await listGuard.current.run((signal) => searchMessages(folder, q, signal));
      if (res.stale) return;
      fgLoading.current = false;
      const out = res.value;
      setSearch({ query: out.query, total: out.total, truncated: out.truncated });
      listValidity.current = out.uidValidity || null;
      setStale(false);
      setItems(out.messages);
      setTotal(out.messages.length);
      setListLoading(false);
    } catch (err) {
      fgLoading.current = false;
      setSearch({ query: q, total: 0, truncated: false });
      setItems([]);
      setListError(errorText(err));
      setListLoading(false);
    }
  };

  const clearSearch = () => { setSearch(null); setOpen(null); setMessage(null); stopSelecting(); listScroll.current = 0; loadPage(folder, 1, false); };

  const openMessage = async (m) => {
    setOpen({ uid: m.uid });
    setMessage(null);
    setMsgError('');
    setMsgLoading(true);
    try {
      const full = await getMessage(folder, m.uid, ...stamp().map((uidValidity) => ({ uidValidity })));
      setMessage(full.seen ? full : { ...full, seen: true });
      if (!full.seen) {
        touchList();
        // The folder's unread count follows once the server has the change (F5: the pill stayed at 3 after reading).
        setSeen(folder, m.uid, true, ...stamp()).then(() => loadFolders()).catch(() => {});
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
      const full = await getMessage(folder, uid, { images: true, ...(listValidity.current ? { uidValidity: listValidity.current } : null) });
      if (openKey.current === key) setMessage((prev) => (prev ? { ...full, seen: prev.seen, flagged: prev.flagged } : prev));
    } catch {
      toastError(always ? 'Could not remember this sender. Try again.' : 'Could not load the images. Try again.');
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
    touchList();
    setItems((prev) => prev.map((x) => (x.uid === uid ? { ...x, ...patch } : x)));
    setMessage((prev) => (prev && prev.uid === uid ? { ...prev, ...patch } : prev));
  };
  const closeReader = () => { setOpen(null); setMessage(null); };
  // The row a phone's letter was opened from: the list takes focus back there.
  const focusUid = React.useRef(null);
  if (open?.uid != null) focusUid.current = open.uid;

  // Back and forward (Chef #4832; see historyNav.js). The screen leads: when
  // the app opens or closes a layer, the history follows; when the user goes
  // back or forward, the screen follows the entry they land on.
  const screenNow = React.useRef(null);
  screenNow.current = { folder, uid: open?.uid ?? null, selecting, searching: Boolean(search) };
  const itemsNow = React.useRef(items);
  itemsNow.current = items;
  // The popstate listener is added once; it calls today's handlers, not the first render's.
  const navActions = React.useRef(null);
  navActions.current = { closeReader, openMessage, stopSelecting, clearSearch };
  // Set while the app itself steps back; the entry it lands on is then
  // rewritten to what the screen shows, never acted on.
  const steppingBack = React.useRef(false);
  const stepBack = (by) => { steppingBack.current = true; window.history.go(-by); };
  React.useEffect(() => {
    // Mark the entry the app opened on as the list (depth 0), unless it is
    // already ours (a reload keeps it: the effect below then steps back).
    if (!navOf(window.history.state)) window.history.replaceState({ ...(window.history.state || {}), ...navState(screenNow.current, 0) }, '');
  }, []);
  React.useEffect(() => {
    if (steppingBack.current) return;
    const want = screenNow.current;
    const current = navOf(window.history.state) || { ...want, uid: null, selecting: false, searching: false, depth: 0 };
    const plan = planFor(current, want);
    if (plan.kind === 'push') window.history.pushState(navState(want, plan.depth), '');
    else if (plan.kind === 'replace') window.history.replaceState({ ...(window.history.state || {}), ...navState(want, plan.depth) }, '');
    else if (plan.kind === 'back') stepBack(plan.by);
  }, [folder, open?.uid, selecting, searchingNow]);
  React.useEffect(() => {
    const onPop = (e) => {
      const at = navOf(e.state);
      const shown = screenNow.current;
      if (steppingBack.current) {
        steppingBack.current = false;
        window.history.replaceState({ ...(e.state || {}), ...navState(shown, at ? at.depth : 0) }, '');
        return;
      }
      if (!at) return;
      // An entry an overlay holds (a compose, a menu, a dialog: the suite's
      // back stack marks it) is not the mailbox's to act on. It carries a copy
      // of the mailbox's state from when the overlay opened, which may be
      // stale, and the back stack closes or steps past it by itself: acting
      // here too would step twice (Gemmy #5215).
      if (Array.isArray(e.state?.__geekBack) && e.state.__geekBack.length > 0) return;
      // An entry from another folder, or a letter no longer in the list
      // (moved, deleted): it cannot be shown, so step past it.
      if (at.folder !== shown.folder || (at.uid != null && at.uid !== shown.uid && !itemsNow.current.some((m) => m.uid === at.uid))) {
        stepBack(1);
        return;
      }
      const act = navActions.current;
      // Back off a search's entry ends the search (F15); the letter and the
      // selection it held end with it. Forward never brings a search back:
      // what it found is gone.
      if (!at.searching && shown.searching) { act.clearSearch(); return; }
      if (at.searching && !shown.searching) { stepBack(1); return; }
      // A selection is never brought back by Forward: its picks are gone.
      if (!at.selecting && shown.selecting) act.stopSelecting();
      // Nor is it brought back by Forward onto its entry: step back off it (Gemmy #4856).
      if (at.selecting && !shown.selecting) { stepBack(1); return; }
      if (at.uid == null) { if (shown.uid != null) act.closeReader(); }
      else if (at.uid !== shown.uid) act.openMessage({ uid: at.uid });
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // One triage write at a time; on failure the screen is left as it was.
  const triageBusy = React.useRef(false);
  const triage = async (fn) => {
    if (!open || busy || triageBusy.current) return;
    triageBusy.current = true;
    setBusy(true);
    try {
      await fn(open.uid);
    } catch (err) {
      toastError(triageErrorText(err));
      if (changedUnder(err)) rereadAfterChange();
    } finally {
      triageBusy.current = false;
      setBusy(false);
    }
  };
  const nextLoadedAfterRemoval = (uid, removed) => {
    const current = itemsNow.current;
    const at = current.findIndex((item) => item.uid === uid);
    if (at < 0) return null;
    return current.slice(at + 1).find((item) => !removed.has(item.uid))
      || [...current.slice(0, at)].reverse().find((item) => !removed.has(item.uid))
      || null;
  };
  const removeFromList = (uid, { openNext = true, removed = new Set([uid]) } = {}) => {
    const next = openNext ? nextLoadedAfterRemoval(uid, removed) : null;
    touchList();
    setItems((prev) => prev.filter((x) => x.uid !== uid));
    setTotal((t) => Math.max(0, t - 1));
    if (next) {
      setOpen({ uid: next.uid });
      setMessage(null);
      openMessage(next);
    } else {
      closeReader();
    }
  };

  // A write was refused because the folder was renumbered: the rows on screen
  // name letters by numbers that no longer hold. Read the folder again.
  const rereadAfterChange = () => {
    closeReader();
    stopSelecting();
    loadFolders();
    if (searchNow.current?.query) runSearch(searchNow.current.query); else loadPage(folderNow.current, 1, false, { fresh: true });
  };

  const toggleRead = () => triage(async (uid) => {
    const next = !message?.seen;
    await setSeen(folder, uid, next, ...stamp());
    loadFolders();
    patchOpen(uid, { seen: next });
    if (!next) closeReader(); // marking unread leaves the message, as it always has
  });
  const toggleFlag = () => triage(async (uid) => {
    const next = !message?.flagged;
    await setFlagged(folder, uid, next, ...stamp());
    patchOpen(uid, { flagged: next });
  });
  // A move is said, and can be taken back from the toast that says it when
  // the mail server told us where the messages are now (undo.js). Taking it
  // back is one more move; there is no undo of the undo.
  const undoBusy = React.useRef(false);
  const undoMove = async (plan, from) => {
    if (undoBusy.current) return;
    undoBusy.current = true;
    try {
      const out = await bulkAction(plan.folder, plan.uids, { action: 'move', to: plan.to, ...(plan.uidValidity ? { uidValidity: plan.uidValidity } : null) });
      const said = undoSummary(plan.uids.length, out);
      notify(said.text, said.failed ? { tone: 'error', duration: 7000 } : { tone: 'success' });
    } catch (err) {
      const said = bulkErrorText(err);
      // The folder was rebuilt since the move: its numbers may name other letters now, so nothing was moved.
      if (err?.response?.data?.error === 'uid_validity_changed') toastError('Could not undo: that folder has changed since. Nothing was moved; the messages are where the move put them.');
      else toastError(`Could not undo. ${said.text}`);
    } finally {
      undoBusy.current = false;
      // Show what the server has now, in whichever of the two folders is on screen.
      loadFolders();
      const here = folderNow.current;
      if (here === from || here === plan.folder) {
        if (searchNow.current?.query) runSearch(searchNow.current.query); else loadPage(here, 1, false);
      }
    }
  };
  const sayMoved = (text, from, moved, out, tone = { tone: 'success' }) => {
    const plan = undoPlan(folders.find((f) => f.path === from), moved, out);
    if (!plan) { notify(text, tone); return; }
    const toast = {};
    toast.id = notify(text, {
      tone: tone.tone, // an Undo gets the suite's longer life, not the caller's
      action: <Button color="inherit" size="small" onClick={() => { dismissToast(toast.id); undoMove(plan, from); }} sx={{ fontWeight: 700, minHeight: 36 }}>Undo</Button>,
    });
  };
  const move = (to) => triage(async (uid) => {
    const from = folder;
    const out = await moveMessage(from, uid, to, ...stamp());
    removeFromList(uid);
    loadFolders();
    sayMoved(MOVED_TEXT[to] || 'Moved.', from, [uid], out);
  });
  const markNotJunk = () => triage(async (uid) => {
    const from = folder;
    const out = await notJunk(from, uid, ...stamp());
    removeFromList(uid);
    loadFolders();
    sayMoved(MOVED_TEXT.notJunk, from, [uid], out);
  });

  const toggleSelected = (uid) => {
    if (bulkBusy) return;
    setSelecting(true);
    setSelected((prev) => {
      const next = new Set(prev);
      if (!next.delete(uid)) next.add(uid);
      return next;
    });
  };

  // One action on everything picked. The folder and the UIDs are fixed before
  // the call: an answer that comes back after a folder change is still said,
  // and changes nothing on the screen it no longer belongs to. Only what the
  // server says was done is shown as done; what failed stays picked.
  const runBulk = async (kind) => {
    const action = BULK_ACTIONS[kind];
    if (!action || bulkBusy || selected.size === 0) return;
    const from = folder;
    const wasSearch = search?.query;
    const uids = [...selected].sort((x, y) => x - y);
    setBulkBusy(true);
    try {
      const out = await bulkAction(from, uids, listValidity.current ? { ...action.body, uidValidity: listValidity.current } : action.body);
      touchList();
      if (folderNow.current === from) {
        const done = new Set(out.done);
        const drop = new Set(action.moves ? [...out.done, ...goneUids(out.failed)] : goneUids(out.failed));
        const movedOpen = action.moves && open?.uid != null && drop.has(open.uid);
        const nextAfterBulk = movedOpen && wide ? nextLoadedAfterRemoval(open.uid, drop) : null;
        if (action.patch && done.size > 0) {
          setItems((prev) => prev.map((x) => (done.has(x.uid) ? { ...x, ...action.patch } : x)));
          setMessage((prev) => (prev && done.has(prev.uid) ? { ...prev, ...action.patch } : prev));
        }
        if (drop.size > 0) {
          setItems((prev) => prev.filter((x) => !drop.has(x.uid)));
          setTotal((t) => Math.max(0, t - drop.size));
          if (movedOpen) {
            if (nextAfterBulk) {
              setOpen({ uid: nextAfterBulk.uid });
              setMessage(null);
              openMessage(nextAfterBulk);
            } else {
              closeReader();
            }
          } else {
            setOpen((prev) => (prev && drop.has(prev.uid) ? null : prev));
            setMessage((prev) => (prev && drop.has(prev.uid) ? null : prev));
          }
        }
        if (action.moves) {
          const kept = keptUids(out.failed);
          if (kept.length > 0) setSelected(new Set(kept)); else stopSelecting();
        }
      }
      loadFolders();
      const said = bulkSummary(kind, out);
      const tone = said.failed ? { tone: 'error', duration: 7000 } : { tone: 'success' };
      if (action.moves) sayMoved(said.text, from, out.done, out, tone); else notify(said.text, tone);
    } catch (err) {
      const said = bulkErrorText(err);
      if (changedUnder(err)) {
        toastError(FOLDER_CHANGED_TEXT);
        if (folderNow.current === from) rereadAfterChange();
      } else if (!said.unknown) {
        toastError(`${said.text} Nothing was changed.`);
      } else {
        // The call may have gone through in part: show what the server has now.
        toastError(`${said.text} Some messages may have changed, so the list was reloaded.`);
        if (folderNow.current === from) {
          loadFolders();
          if (wasSearch) runSearch(wasSearch); else loadPage(from, 1, false);
        }
      }
    } finally {
      setBulkBusy(false);
    }
  };

  // The mailbox keeps itself fresh (F5): when the person comes back to the
  // app, and once a minute while it is on screen, the first page and the
  // unread counts are read again, quietly: no spinner, no jump, the open
  // letter left alone. It stands back whenever a fresh list would get in
  // the way (Gemmy #4965 "M6"): while picking messages, while a search is
  // showing, while an action or a load is running, and once older pages are
  // loaded. The same test is made again when the answer arrives, so a list
  // read before a tap never lands after it.
  const quietOk = React.useRef(() => false);
  quietOk.current = () => !selecting && !search && !busy && !bulkBusy && !undoBusy.current && !fgLoading.current && !listLoading && !listError && page === 1
    && (typeof document === 'undefined' || document.visibilityState !== 'hidden');
  const refreshQuietly = async () => {
    if (!quietOk.current()) return;
    const from = folderNow.current;
    const edits = localEdits.current;
    loadFolders();
    try {
      const res = await listGuard.current.run((signal) => listMessages(from, 1, signal));
      if (res.stale || folderNow.current !== from || !quietOk.current() || localEdits.current !== edits) return;
      listValidity.current = res.value.uidValidity || null;
      setStale(res.value.stale === true);
      setTotal(res.value.total);
      setItems(res.value.messages);
    } catch { /* a quiet read that fails says nothing: the list on screen stays */ }
  };
  markFresh.current = useRefetchOnResume(refreshQuietly, { minIntervalMs: AUTO_REFRESH_MIN_MS, pollMs: AUTO_REFRESH_POLL_MS });

  const special = folders.find((f) => f.path === folder)?.specialUse;
  // In Drafts, with drafts on, a message is edited, not replied to (§8).
  const inDrafts = Boolean(drafts) && special === '\\Drafts';
  const editDraft = async () => {
    setBusy(true);
    try {
      startCompose({ mode: 'draft', draft: await drafts.client.open(folder, open.uid) });
    } catch {
      toastError('Could not open the draft. Try again.');
    } finally {
      setBusy(false);
    }
  };
  const can = {
    // A draft is not filed or reported, and your own sent mail is not spam (F14).
    archive: special !== '\\Archive' && special !== '\\Drafts',
    junk: special !== '\\Junk' && special !== '\\Sent' && special !== '\\Drafts',
    notJunk: special === '\\Junk',
    // Out of Trash or Archive, back to the Inbox (F3). Spam has "Not spam" for that.
    inbox: special === '\\Trash' || special === '\\Archive',
    trash: special !== '\\Trash',
  };

  const picked = items.filter((m) => selected.has(m.uid));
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
      // Refresh asks the server to look at the mail server first (READING_SPEC R1).
      onRefresh={() => { if (search) { loadFolders(); runSearch(search.query); } else { loadPage(folder, 1, false, { fresh: true }).then(loadFolders); } }}
      stale={stale}
      selectedUid={open?.uid}
      search={search}
      // Where the top bar shows the phone's search field, that field's X is the way out; a second one 90px under it is noise (F15).
      onClearSearch={barIsMobile ? undefined : clearSearch}
      fabSpace={canSend && !wide}
      focusUid={wide ? undefined : focusUid}
      scrollMemory={listScroll}
      showRecipients={special === '\\Sent' || special === '\\Drafts'}
      // Previews where a row has the room: not in the phone's one narrow pane.
      snippets={wide}
      selection={{
        active: selecting,
        selected,
        busy: bulkBusy,
        can,
        readNext: picked.some((m) => !m.seen) || picked.length === 0 ? 'read' : 'unread',
        flagNext: picked.length > 0 && picked.every((m) => m.flagged) ? 'unflag' : 'flag',
        onStart: () => setSelecting(true),
        onToggle: toggleSelected,
        onAll: () => { if (!bulkBusy) setSelected(new Set(items.map((m) => m.uid))); },
        onNone: () => { if (!bulkBusy) setSelected(new Set()); },
        onDone: stopSelecting,
        onAction: runBulk,
        dockRef,
        dockAtTop: wide,
      }}
    />
  );
  // What can be done with the open letter. The reader draws these on a wide
  // screen; on a phone the top bar takes read and flag, or (held sideways) all of them.
  const letterActions = {
    can,
    busy,
    onToggleRead: toggleRead,
    onToggleFlag: toggleFlag,
    onMove: move,
    onNotJunk: markNotJunk,
    onEdit: inDrafts && message ? editDraft : undefined,
    onReply: canSend && message && !inDrafts ? () => startCompose({ mode: 'reply', folder, uid: open?.uid, subject: message.subject, message }) : undefined,
    onReplyAll: canSend && message && !inDrafts ? () => startCompose({ mode: 'all', folder, uid: open?.uid, subject: message.subject, message }) : undefined,
    onForward: canSend && message && !inDrafts ? () => startCompose({ mode: 'forward', folder, uid: open?.uid, subject: message.subject, message }) : undefined,
  };
  // Keyboard shortcuts (shortcuts.js says when a key is left alone). Next and
  // previous open the neighbouring letter exactly as a click on its row does,
  // so the history gets what a click gives it: one entry for the first letter,
  // the same entry rewritten for each one after. Reply, archive and trash are
  // the open letter's own buttons, and do nothing until that letter is on
  // screen. While picking messages, or with a write under way, keys rest.
  const keyActions = React.useRef(null);
  keyActions.current = {
    next: () => neighbour(items, open?.uid ?? null, 1),
    prev: () => neighbour(items, open?.uid ?? null, -1),
    ready: Boolean(open && message && message.uid === open.uid && !msgLoading),
    // Nor while the list is loading: after a folder change the rows on hand are the old folder's (Gemmy #5536).
    idle: !selecting && !busy && !bulkBusy && !compose && !listLoading,
    reply: letterActions.onReply,
    archive: can.archive ? () => move('archive') : null,
    trash: can.trash ? () => move('trash') : null,
    openMessage,
  };
  React.useEffect(() => {
    const onKey = (e) => {
      const action = shortcutFor(e);
      const now = keyActions.current;
      if (!action || !now.idle) return;
      if (action === 'next' || action === 'prev') {
        const to = now[action]();
        if (!to) return;
        e.preventDefault();
        now.openMessage(to);
        // The row comes into view, and takes focus when focus was in the list (or nowhere).
        window.requestAnimationFrame(() => {
          const row = document.querySelector(`[data-row="${to.uid}"]`);
          if (!row) return;
          row.scrollIntoView?.({ block: 'nearest' });
          const at = document.activeElement;
          if (!at || at === document.body || at.hasAttribute?.('data-row')) row.focus({ preventScroll: true });
        });
        return;
      }
      if (!now.ready || !now[action]) return;
      e.preventDefault();
      now[action]();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const reader = (
    <MessageReader
      message={message}
      loading={msgLoading}
      error={msgError}
      onRetry={() => openMessage({ uid: open?.uid })}
      dock={!wide && !short}
      topRow={wide}
      focusTitle={!wide}
      {...letterActions}
      imagesBusy={imagesBusy}
      onShowImages={() => loadImages()}
      onNotice={toastError}
      onAlwaysImages={() => loadImages({ always: true })}
    />
  );

  // New message: under the thumb on the phone's list (a floating button), in
  // the top bar everywhere else. Exactly one of the two is ever drawn.
  const fab = canSend && !wide && !open && !selecting;
  // Toasts rise above the floating button while it is on screen.
  const fabRef = React.useRef(null);
  useGeekToastClearance(fabRef, fab);
  // And above the bulk actions while those are at the foot of the phone's list.
  useGeekToastClearance(dockRef, selecting && !wide && !open);

  const signOut = async () => {
    stopRefreshTimer();
    await logout();
    loginRedirect(APP);
  };

  return (
    <>
      {barSlot && createPortal(
        <MailTopBar
          user={user}
          reading={Boolean(open) && !wide}
          composeInBar={stacked}
          readerActions={open && !wide ? <ReaderActions message={message} show={short ? ['answer', 'mark', 'file'] : ['mark']} {...letterActions} /> : null}
          readerFull={short}
          fabShown={fab}
          problemCount={problems.length}
          onProblems={() => setProblemsOpen(true)}
          onNotifications={() => setNotifOpen(true)}
          canSend={canSend}
          onCompose={() => startCompose({ mode: 'new' })}
          search={search}
          onSearch={runSearch}
          onClearSearch={clearSearch}
          onBack={closeReader}
          onSignOut={signOut}
        />,
        barSlot,
      )}
      <Box sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', position: 'relative', bgcolor: wide ? a.desk : a.paper, color: a.ink, pl: 'env(safe-area-inset-left)', pr: 'env(safe-area-inset-right)' }}>
      <AirmailStripe />
      {compose && (
        <Compose
          key={compose.key}
          start={compose}
          identities={identities}
          client={sendClient}
          onClose={closeCompose}
          onSent={(out) => { closeCompose(); notify(out.copyPending ? 'Sent. The copy in Sent is still being saved.' : 'Sent.', { tone: 'success' }); }}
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
              {/* These exist nowhere else, so one tap never removes them (F11). */}
              <Button color="inherit" size="small" onClick={() => setDiscardUnsaved(true)}>{unsaved.length > 1 ? 'Discard all' : 'Discard'}</Button>
            </>
          )}
        >
          {unsaved.length} unsaved draft{unsaved.length === 1 ? '' : 's'} from this device
        </Alert>
      )}
      <Dialog open={discardUnsaved && unsaved.length > 0} onClose={() => setDiscardUnsaved(false)} aria-labelledby="discard-unsaved-title">
        <DialogTitle id="discard-unsaved-title">{unsaved.length === 1 ? 'Discard this unsaved draft?' : `Discard ${unsaved.length} unsaved drafts?`}</DialogTitle>
        <DialogContent>
          <Typography variant="body2">
            {unsaved.length === 1 ? 'It exists only on this device.' : 'They exist only on this device.'} Once discarded, {unsaved.length === 1 ? 'it' : 'they'} cannot be brought back.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDiscardUnsaved(false)}>Keep</Button>
          <Button color="error" onClick={() => { unsaved.forEach((r) => drafts.local.remove(r.draftId)); setUnsaved([]); setDiscardUnsaved(false); }}>
            {unsaved.length === 1 ? 'Discard draft' : `Discard ${unsaved.length} drafts`}
          </Button>
        </DialogActions>
      </Dialog>
      <SendProblems
        open={problemsOpen && problems.length > 0}
        problems={problems}
        onDismiss={(id) => setDismissed(dismiss(id))}
        onClose={() => setProblemsOpen(false)}
      />
      <NotificationsDialog open={notifOpen} onClose={() => setNotifOpen(false)} />
      {wide ? (
        <Box
          data-layout={layout}
          sx={stacked
            // Upright, the list has the whole screen until a letter is open (F26).
            ? { flex: 1, minHeight: 0, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gridTemplateRows: open ? 'minmax(240px, 40%) minmax(0, 1fr)' : 'minmax(0, 1fr)' }
            : { flex: 1, minHeight: 0, display: 'grid', gridTemplateColumns: 'minmax(320px, 400px) 1fr' }}
        >
          {/* The same two boxes in both: turning the screen moves them, it does not rebuild them. */}
          <Box sx={{ minHeight: 0, ...(stacked ? (open ? { borderBottom: `1px solid ${a.rule}` } : null) : { borderRight: `1px solid ${a.rule}` }) }}>{list}</Box>
          {/* The desk, with the open letter lying on it. */}
          {(open || !stacked) && (
          <Box sx={{ minHeight: 0, minWidth: 0, display: 'flex', p: stacked ? '12px' : { md: '16px', lg: '24px' } }}>
            {open ? (
              <Box sx={{ flex: 1, minWidth: 0, display: 'flex', overflow: 'hidden', bgcolor: a.paper, border: `1px solid ${a.rule}`, borderRadius: '12px', boxShadow: a.shadow }}>{reader}</Box>
            ) : items.length > 0 ? (
              // Not beside an empty or failed list: that already says what there is to say.
              <Box sx={{ m: 'auto' }}><EmptyState title="Pick a message." hint="It opens here, beside the list." /></Box>
            ) : null}
          </Box>
          )}
        </Box>
      ) : (
        <Box sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>{open ? reader : list}</Box>
      )}
      {fab && (
        <Fab ref={fabRef} color="primary" aria-label="New message" onClick={() => startCompose({ mode: 'new' })}
          sx={{ position: 'absolute', right: 'calc(16px + env(safe-area-inset-right))', bottom: 'calc(16px + env(safe-area-inset-bottom))' }}>
          <EditOutlinedIcon />
        </Fab>
      )}
      </Box>
    </>
  );
}

/**
 * The suite frame around the mailbox: GeekShell with a top bar and no nav
 * (folders stay in the list header), and the suite's toasts inside it so they
 * follow the shell. The bar's slot is handed to the mailbox, which fills it.
 */
export function Inbox({ user }) {
  const [barSlot, setBarSlot] = React.useState(null);
  return (
    <GeekShell topBar={<Box ref={setBarSlot} data-mail-topbar sx={{ flexShrink: 0 }} />}>
      <GeekToastProvider>
        <Mailbox user={user} barSlot={barSlot} />
      </GeekToastProvider>
    </GeekShell>
  );
}

export default function App() {
  const [state, setState] = React.useState({ phase: 'loading', user: null, error: '' });
  const { bootstrap } = useUser();

  React.useEffect(() => {
    let alive = true;
    getMe()
      .then((user) => {
        if (!alive) return;
        if (!user) { loginRedirect(APP); return; }
        setState({ phase: 'ready', user, error: '' });
        startRefreshTimer();
        // The suite account: where the theme setting lives. Without it the
        // theme still follows the suite cookie.
        bootstrap().catch(() => {});
      })
      .catch((err) => alive && setState({ phase: 'error', user: null, error: err?.message || '' }));
    return () => { alive = false; stopRefreshTimer(); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (state.phase === 'loading') return <Centered><CircularProgress aria-label="Loading" /></Centered>;
  if (state.phase === 'error') {
    return (
      <Centered>
        <GeekErrorState title="Could not check your session." error={state.error} onRetry={() => window.location.reload()} />
      </Centered>
    );
  }
  return (
    <SecondFactorGate appName="MailGeek">
      <Inbox user={state.user} />
    </SecondFactorGate>
  );
}
