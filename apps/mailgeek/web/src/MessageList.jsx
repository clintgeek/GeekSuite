/**
 * The list pane: the folder title (a menu), the search field, and the rows.
 * Split out of App.jsx (READING_SPEC, "App.jsx is split first"); nothing here changed.
 */
import React from 'react';
import { Alert, Box, Button, ButtonBase, CircularProgress, IconButton, InputBase, List, ListItemButton, MenuItem, Select, Skeleton, Stack, Tooltip, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import SearchIcon from '@mui/icons-material/Search';
import CloseIcon from '@mui/icons-material/Close';
import RefreshIcon from '@mui/icons-material/Refresh';
import AttachFileIcon from '@mui/icons-material/AttachFile';
import FlagIcon from '@mui/icons-material/Flag';
import ArchiveOutlinedIcon from '@mui/icons-material/ArchiveOutlined';
import ReportGmailerrorredIcon from '@mui/icons-material/ReportGmailerrorred';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import InboxOutlinedIcon from '@mui/icons-material/InboxOutlined';
import DraftsOutlinedIcon from '@mui/icons-material/DraftsOutlined';
import SendOutlinedIcon from '@mui/icons-material/SendOutlined';
import FolderOutlinedIcon from '@mui/icons-material/FolderOutlined';
import ChecklistIcon from '@mui/icons-material/Checklist';
import DeleteSweepOutlinedIcon from '@mui/icons-material/DeleteSweepOutlined';
import { GeekErrorState, useBackToClose } from '@geeksuite/ui';
import { rowWho, shortDate, threadWho } from './format.js';
import { whenOverlayEntryGone } from './overlayEntry.js';
import { BulkDock, SelectMark, SelectionBar } from './Selection.jsx';
import { EmptyState, Stamp } from './Postmark.jsx';
import { SANS, SERIF, useAirmail } from './theme/airmail.js';
import { TAP, visuallyHidden } from './shared.js';
import { PULL_AT, useListGestures } from './useListGestures.js';
import { folderLabel } from './MoveMenu.jsx';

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
        placeholder="Search your mail" inputProps={{ 'aria-label': 'Search your mail', maxLength: 200, enterKeyHint: 'search' }}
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
export function MessageListView({ folder, folders, onFolder, items, total, loading, error, onOpen, onMore, onRefresh, selectedUid, search, onClearSearch, fabSpace = false, selection, scrollMemory, showRecipients = false, focusUid, snippets = false, stale = false, self, searchWide = true, onScope, onMoreResults, moreBusy = false, swipe = null, onSwipe, onEmpty, onTrashRow }) {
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
  // Swipe a row to file it, pull the list down to refresh it (DAILY_USE_SPEC D6, D7).
  // Rows do not swipe while picking, nor in search results, which may be another folder's.
  const gestures = useListGestures({
    scroller,
    swipe: picking || searching ? null : swipe,
    onSwipe: (uid, action) => { const row = items.find((m) => String(m.uid) === uid); return row && onSwipe ? onSwipe(row, action) : null; },
    onRefresh: picking ? undefined : onRefresh,
    refreshing: loading,
  });
  const SWIPE_LOOK = { archive: { Icon: ArchiveOutlinedIcon, text: 'Archive', color: a.accent, ink: a.onAccent }, trash: { Icon: DeleteOutlineIcon, text: 'Trash', color: a.red, ink: a.onAccent } };
  const pullShown = gestures.pulling ? PULL_AT : gestures.pull;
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
        {onEmpty && !searching && total > 0 && (
          <Tooltip title="Empty Trash"><span><IconButton onClick={onEmpty} disabled={loading} aria-label="Empty Trash" sx={{ ...TAP, color: a.ink2 }}><DeleteSweepOutlinedIcon /></IconButton></span></Tooltip>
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
      {/* Where the search looks (READING_SPEC R4). Not in Spam or Trash: a search there is of that folder alone. */}
      {searching && search.choice && onScope && (
        <Stack direction="row" role="group" aria-label="Where to search" sx={{ px: '16px', pb: '8px', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
          {[[true, 'All mail'], [false, 'This folder']].map(([wide, label]) => {
            const on = searchWide === wide;
            return (
              <ButtonBase key={label} onClick={() => { if (!on) onScope(wide); }} aria-pressed={on} disabled={loading}
                sx={{ minHeight: 44, px: '16px', borderRadius: '22px', fontSize: '0.8125rem', fontWeight: on ? 700 : 400, color: on ? a.accent : a.ink2,
                  border: `1px solid ${on ? a.accent : a.rule}`, bgcolor: on ? alpha(a.accent, 0.08) : 'transparent',
                  '&.Mui-focusVisible': { outline: `2px solid ${a.accent}`, outlineOffset: 2 } }}>
                {label}
              </ButtonBase>
            );
          })}
          {search.narrowed && !loading && (
            <Typography role="status" sx={{ flexBasis: '100%', fontSize: '0.75rem', lineHeight: 1.4, color: a.ink2 }}>
              Only this folder was searched: the rest of your mail is still being read in.
            </Typography>
          )}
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
      {/* The pull's spinner: it follows the finger down and stays while the refresh runs. */}
      {pullShown > 0 && (
        <Box aria-hidden data-pull sx={{ position: 'relative', height: 0, zIndex: 2, pointerEvents: 'none' }}>
          <Box sx={{
            position: 'absolute', left: '50%', top: 0, width: 36, height: 36, ml: '-18px', borderRadius: '50%', display: 'grid', placeItems: 'center',
            bgcolor: a.paper, border: `1px solid ${a.rule}`, boxShadow: '0 2px 8px rgba(0,0,0,0.18)',
            transform: `translateY(${Math.round(pullShown) - 28}px)`, opacity: Math.min(1, pullShown / PULL_AT),
          }}>
            <CircularProgress size={18} {...(gestures.pulling ? null : { variant: 'determinate', value: Math.min(100, (pullShown / PULL_AT) * 100) })} />
          </Box>
        </Box>
      )}
      <List ref={scroller} {...gestures.handlers} onKeyDown={onListKey} onScroll={scrollMemory ? (e) => { scrollMemory.current = e.currentTarget.scrollTop; } : undefined} disablePadding sx={{ overflowY: 'auto', flex: 1, overscrollBehavior: 'contain', pb: fabSpace && !picking ? 'calc(88px + env(safe-area-inset-bottom))' : 0 }}>
        {items.map((m) => {
          const unread = !m.seen;
          const selected = m.uid === selectedUid;
          const picked = Boolean(selection?.selected.has(m.uid));
          const lit = selected || picked;
          // A conversation row (it has `people`) names everyone in it; a letter row names its sender.
          // A search result from another folder says which (READING_SPEC R4), and one from Sent or Drafts names who it went to.
          const from = m.at ? folders.find((f) => f.path === m.at.folder) : null;
          const elsewhere = m.at && m.at.folder !== folder ? (from ? folderLabel(from) : m.at.folder) : '';
          const toThem = m.at ? (from?.specialUse === '\\Sent' || from?.specialUse === '\\Drafts') : showRecipients;
          const { text: who, name: whoName } = m.people && !toThem ? threadWho(m, self) : rowWho(m, toThem);
          return (
            // The row is the stamp (which picks the message) and the rest (which opens it).
            // The grounds and the hairline belong to the row, so the two read as one.
            <Box
              component="li" key={m.uid} data-swipe={m.uid}
              sx={{
                display: 'flex', alignItems: 'stretch', position: 'relative', listStyle: 'none', overflow: 'hidden',
                // Up and down is the page's; sideways is the row's (D6).
                touchAction: 'pan-y',
                // The hairline starts where the text does, so the stamps read as one column.
                '&::after': { content: '""', position: 'absolute', left: 68, right: 0, bottom: 0, height: '1px', bgcolor: a.rule, pointerEvents: 'none', zIndex: 1 },
                ...(selected && { '&::before': { content: '""', position: 'absolute', left: 0, top: 0, bottom: 0, width: 3, bgcolor: a.accent, pointerEvents: 'none', zIndex: 1 } }),
              }}
            >
              {/* The ground a swiped row uncovers: what letting go will do. */}
              {gestures.ground && gestures.ground.uid === String(m.uid) && (() => {
                const look = SWIPE_LOOK[gestures.ground.action];
                if (!look) return null;
                const right = gestures.ground.dir === 'right';
                return (
                  <Box aria-hidden data-ground={gestures.ground.action} sx={{
                    position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: right ? 'flex-start' : 'flex-end', gap: '8px', px: '20px',
                    bgcolor: look.color, color: look.ink, fontSize: '0.875rem', fontWeight: 700, opacity: gestures.ground.armed ? 1 : 0.6,
                  }}>
                    <look.Icon />{look.text}
                  </Box>
                );
              })()}
              {/* What slides: the whole row, on the list's own paper so the ground shows only where it has left. */}
              <Box data-slide sx={{
                display: 'flex', alignItems: 'stretch', flex: 1, minWidth: 0, position: 'relative', bgcolor: a.paper,
                backgroundImage: lit || unread ? `linear-gradient(${alpha(a.accent, lit ? a.tint.selected : a.tint.unread)}, ${alpha(a.accent, lit ? a.tint.selected : a.tint.unread)})` : 'none',
              }}>
              {selection && (
                <SelectMark
                  tabIndex={-1}
                  checked={picked} disabled={selection.busy} name={whoName} unread={unread}
                  label={`Select: ${who}, ${m.subject || '(no subject)'}`}
                  onToggle={() => selection.onToggle(m.uid)}
                />
              )}
              <ListItemButton
                onClick={() => { if (gestures.swipedJustNow()) return; if (picking) selection.onToggle(m.uid); else onOpen(m); }} selected={selected} disabled={picking && selection.busy}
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
                    <Typography noWrap sx={{ flex: 1, fontSize: '0.9375rem', lineHeight: 1.4, color: a.ink, fontWeight: unread ? 700 : 400 }}>
                      {who}
                      {/* How many letters the conversation holds, when more than one. */}
                      {m.count > 1 && <Box component="span" data-count aria-label={`${m.count} letters`} sx={{ ml: '6px', fontSize: '0.75rem', fontWeight: 400, color: a.ink2, fontVariantNumeric: 'tabular-nums' }}>{m.count}</Box>}
                    </Typography>
                    {elsewhere && <Box component="span" data-elsewhere sx={{ flexShrink: 0, maxWidth: '35%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: '0.75rem', lineHeight: 1.4, color: a.ink2, border: `1px solid ${a.rule}`, borderRadius: '4px', px: '6px' }}>{elsewhere}</Box>}
                    {m.hasAttachments && <AttachFileIcon data-clip titleAccess="Has attachments" sx={{ flexShrink: 0, alignSelf: 'center', fontSize: 14, color: a.ink2 }} />}
                    {m.flagged && <FlagIcon titleAccess="Flagged" sx={{ flexShrink: 0, alignSelf: 'center', fontSize: 16, color: a.red }} />}
                    <Typography sx={{ flexShrink: 0, fontSize: '0.75rem', lineHeight: 1.4, fontVariantNumeric: 'tabular-nums', color: unread ? a.accent : a.ink2, fontWeight: unread ? 700 : 400 }}>{shortDate(m.date)}</Typography>
                  </Stack>
                  <Typography noWrap sx={{ fontSize: '0.875rem', lineHeight: 1.45, fontWeight: unread ? 600 : 400, color: unread ? a.ink : a.ink2 }}>
                    {m.subject || '(no subject)'}
                    {/* The first words of the letter, in whatever room the subject leaves (a long subject leaves none). */}
                    {snippets === true && m.snippet ? (
                      <Box component="span" data-snippet sx={{ fontWeight: 400, color: a.ink2 }}>
                        <Box component="span" aria-hidden sx={{ mx: '6px', opacity: 0.6 }}>·</Box>{m.snippet}
                      </Box>
                    ) : null}
                  </Typography>
                  {/* A narrow row has no room beside the subject: the first words get a line of their own. */}
                  {snippets === 'line' && m.snippet ? (
                    <Typography noWrap data-snippet sx={{ fontSize: '0.8125rem', lineHeight: 1.45, color: a.ink2 }}>{m.snippet}</Typography>
                  ) : null}
                  {unread && <Box component="span" sx={visuallyHidden}>Unread</Box>}
                </Box>
              </ListItemButton>
              {/* With a mouse: Trash on the row under the pointer, where the date is, as other mail does it.
                  Not for touch (a swipe does it there) and not a tab stop (# or Delete does it from the keys). */}
              {onTrashRow && !picking && !searching && (
                <Tooltip title="Trash">
                  <IconButton
                    data-row-trash tabIndex={-1} size="small" aria-label={`Trash: ${who}, ${m.subject || '(no subject)'}`}
                    onClick={() => onTrashRow(m)}
                    sx={{
                      display: 'none', position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', zIndex: 2,
                      width: 36, height: 36, color: a.ink2, bgcolor: a.paper, border: `1px solid ${a.rule}`,
                      opacity: 0, transition: 'opacity 150ms',
                      '@media (hover: hover) and (pointer: fine)': {
                        display: 'inline-flex',
                        'li:hover > [data-slide] > &, &:focus-visible': { opacity: 1 },
                        '&:hover': { bgcolor: a.paper, color: a.red, borderColor: a.red },
                      },
                    }}
                  >
                    <DeleteOutlineIcon fontSize="small" />
                  </IconButton>
                </Tooltip>
              )}
              </Box>
            </Box>
          );
        })}
        {/* Everything in the list is a list item, the notes at its foot too (F32). */}
        {!loading && !error && items.length === 0 && !searching && <Box component="li" sx={{ listStyle: 'none' }}><EmptyState title="No messages." hint="Nothing has landed in this folder." /></Box>}
        {!loading && !error && items.length === 0 && searching && <Box component="li" sx={{ listStyle: 'none' }}><EmptyState title="Nothing matches." hint="Search looks in this folder only." /></Box>}
        {loading && items.length === 0 && <Box component="li" sx={{ listStyle: 'none' }}><ListSkeleton /></Box>}
        {loading && items.length > 0 && <Box component="li" sx={{ listStyle: 'none', p: '24px', display: 'grid', placeItems: 'center' }}><CircularProgress size={24} aria-label="Loading" /></Box>}
        {!loading && searching && search.scope === 'all' && search.truncated && onMoreResults && (
          <Box component="li" sx={{ listStyle: 'none', p: '16px', textAlign: 'center' }}><Button variant="outlined" onClick={onMoreResults} disabled={moreBusy} sx={{ minHeight: 44, px: '20px', borderRadius: '22px' }}>Load more</Button></Box>
        )}
        {!loading && !searching && items.length < total && (
          <Box component="li" sx={{ listStyle: 'none', p: '16px', textAlign: 'center' }}><Button variant="outlined" onClick={onMore} sx={{ minHeight: 44, px: '20px', borderRadius: '22px' }}>Load older</Button></Box>
        )}
      </List>
      {picking && !selection.dockAtTop && dock}
    </Box>
  );
}
