/**
 * MailGeek inbox, slice 2: read-only. Phone first: a list, tap → the message,
 * back → the list. Wider screens show both side by side.
 *
 * Session: getMe() on load (session only); null → basegeek login. The API
 * calls then hit the passkey gate; <SecondFactorGate> asks for the passkey and
 * the interceptor replays the call.
 */
import React from 'react';
import {
  Alert, AppBar, Badge, Box, Button, CircularProgress, Divider, IconButton, List, ListItemButton,
  InputAdornment, MenuItem, Select, Snackbar, Stack, TextField, Toolbar, Tooltip, Typography, useMediaQuery,
} from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import CloseIcon from '@mui/icons-material/Close';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import RefreshIcon from '@mui/icons-material/Refresh';
import MarkEmailUnreadIcon from '@mui/icons-material/MarkEmailUnread';
import MarkEmailReadIcon from '@mui/icons-material/MarkEmailRead';
import FlagIcon from '@mui/icons-material/Flag';
import FlagOutlinedIcon from '@mui/icons-material/FlagOutlined';
import ArchiveOutlinedIcon from '@mui/icons-material/ArchiveOutlined';
import ReportGmailerrorredIcon from '@mui/icons-material/ReportGmailerrorred';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import MarkunreadMailboxOutlinedIcon from '@mui/icons-material/MarkunreadMailboxOutlined';
import ImageNotSupportedIcon from '@mui/icons-material/ImageNotSupported';
import AttachFileIcon from '@mui/icons-material/AttachFile';
import ReplyIcon from '@mui/icons-material/Reply';
import ReplyAllIcon from '@mui/icons-material/ReplyAll';
import ForwardIcon from '@mui/icons-material/Forward';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import { SecondFactorGate, getMe, loginRedirect, startRefreshTimer, stopRefreshTimer } from '@geeksuite/auth';
import { api, getMessage, listFolders, getSendSetup, listMessages, moveMessage, notJunk, searchMessages, setFlagged, setSeen } from './api.js';
import { createSendClient } from './sendClient.js';
import { createDraftClient } from './draftClient.js';
import { createLocalDrafts } from './localDrafts.js';
import Compose from './Compose.jsx';
import SendProblems from './SendProblems.jsx';
import { dismiss, loadDismissed, problemRows } from './sendProblems.js';
import { addressLine, parseMessageLink, senderName, shortDate } from './format.js';
import { createRequestGuard } from './requestGuard.js';
import MessageBody from './MessageBody.jsx';
import NotificationsDialog from './Notifications.jsx';
import NotificationsNoneIcon from '@mui/icons-material/NotificationsNone';
import ReportProblemOutlinedIcon from '@mui/icons-material/ReportProblemOutlined';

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

/** Search box: Enter (or the search key on a phone keyboard) runs it; × clears. */
export function SearchBox({ active, onSearch, onClear }) {
  const [text, setText] = React.useState('');
  React.useEffect(() => { if (!active) setText(''); }, [active]);
  const submit = (e) => {
    e.preventDefault();
    const q = text.trim();
    if (q) onSearch(q); else onClear();
  };
  return (
    <Box component="form" role="search" onSubmit={submit} sx={{ px: 3, pb: 2 }}>
      <TextField
        size="small" fullWidth type="search" value={text} onChange={(e) => setText(e.target.value)}
        placeholder="Search this folder" inputProps={{ 'aria-label': 'Search this folder', maxLength: 200, enterKeyHint: 'search' }}
        InputProps={{
          startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>,
          endAdornment: active ? (
            <InputAdornment position="end">
              <IconButton size="small" onClick={onClear} aria-label="Clear search"><CloseIcon fontSize="small" /></IconButton>
            </InputAdornment>
          ) : null,
        }}
      />
    </Box>
  );
}

export function MessageListView({ folder, folders, onFolder, items, total, loading, error, onOpen, onMore, onRefresh, selectedUid, search, onSearch, onClearSearch }) {
  const searching = Boolean(search);
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', minHeight: 0, height: '100%' }}>
      <Stack direction="row" alignItems="center" spacing={2} sx={{ px: 3, py: 2 }}>
        <Select size="small" value={folder} onChange={(e) => onFolder(e.target.value)} sx={{ flex: 1, minWidth: 0 }} inputProps={{ 'aria-label': 'Folder' }}>
          {folders.map((f) => (
            <MenuItem key={f.path} value={f.path}>
              {f.path === 'INBOX' ? 'Inbox' : f.name || f.path}{f.unseen ? ` (${f.unseen})` : ''}
            </MenuItem>
          ))}
        </Select>
        <Tooltip title="Refresh"><span><IconButton onClick={onRefresh} disabled={loading} aria-label="Refresh"><RefreshIcon /></IconButton></span></Tooltip>
      </Stack>
      {onSearch && <SearchBox active={searching} onSearch={onSearch} onClear={onClearSearch} />}
      {searching && !loading && !error && (
        <Typography variant="caption" color="text.secondary" sx={{ px: 3, pb: 2 }} role="status">
          {search.total === 0 ? `Nothing matches “${search.query}”.`
            : `${search.total} match${search.total === 1 ? '' : 'es'} for “${search.query}”${search.truncated ? `, newest ${items.length} shown` : ''}.`}
        </Typography>
      )}
      <Divider />
      {error && <Alert severity="error" sx={{ m: 3 }}>{error}</Alert>}
      <List disablePadding sx={{ overflowY: 'auto', flex: 1 }}>
        {items.map((m) => (
          <ListItemButton key={m.uid} onClick={() => onOpen(m)} selected={m.uid === selectedUid} divider sx={{ alignItems: 'flex-start', py: 3, minHeight: 64 }}>
            <Box sx={{ minWidth: 0, flex: 1 }}>
              <Stack direction="row" spacing={2} alignItems="baseline">
                <Typography noWrap sx={{ flex: 1, fontWeight: m.seen ? 400 : 700 }}>{senderName(m.from)}</Typography>
                {m.flagged && <FlagIcon fontSize="inherit" color="error" titleAccess="Flagged" sx={{ flexShrink: 0, alignSelf: 'center' }} />}
                <Typography variant="caption" color="text.secondary" sx={{ flexShrink: 0 }}>{shortDate(m.date)}</Typography>
              </Stack>
              <Typography noWrap variant="body2" sx={{ fontWeight: m.seen ? 400 : 600 }} color={m.seen ? 'text.secondary' : 'text.primary'}>
                {m.subject || '(no subject)'}
              </Typography>
            </Box>
          </ListItemButton>
        ))}
        {!loading && !error && items.length === 0 && !searching && (
          <Typography color="text.secondary" sx={{ p: 6, textAlign: 'center' }}>No messages.</Typography>
        )}
        {loading && <Box sx={{ p: 6, display: 'grid', placeItems: 'center' }}><CircularProgress size={24} aria-label="Loading" /></Box>}
        {!loading && !searching && items.length < total && (
          <Box sx={{ p: 4, textAlign: 'center' }}><Button onClick={onMore}>Load older</Button></Box>
        )}
      </List>
    </Box>
  );
}

const TAP = { width: 44, height: 44 };

function ActionButton({ label, onClick, disabled, children }) {
  return (
    <Tooltip title={label} describeChild>
      <span><IconButton onClick={onClick} disabled={disabled} aria-label={label} sx={TAP}>{children}</IconButton></span>
    </Tooltip>
  );
}

/**
 * The open message. `can` says which moves make sense in this folder:
 * { archive, junk, notJunk, trash }. There is no "delete forever": Trash is a move.
 */
export function MessageReader({ message, loading, error, onBack, showBack, can = {}, busy = false, onToggleRead, onToggleFlag, onMove, onNotJunk, onReply, onReplyAll, onForward, onEdit }) {
  return (
    <Box sx={{ p: 3, minWidth: 0 }}>
      <Stack direction="row" alignItems="center" spacing={0.5} sx={{ mb: 2 }}>
        {showBack && <IconButton onClick={onBack} aria-label="Back to list" sx={TAP}><ArrowBackIcon /></IconButton>}
        <Box sx={{ flex: 1 }} />
        {message && (
          <>
            {onEdit && <ActionButton label="Edit draft" onClick={onEdit} disabled={busy}><EditOutlinedIcon /></ActionButton>}
            {onReply && <ActionButton label="Reply" onClick={onReply}><ReplyIcon /></ActionButton>}
            {onReplyAll && <ActionButton label="Reply all" onClick={onReplyAll}><ReplyAllIcon /></ActionButton>}
            {onForward && <ActionButton label="Forward" onClick={onForward}><ForwardIcon /></ActionButton>}
            <ActionButton label={message.seen ? 'Mark unread' : 'Mark read'} onClick={onToggleRead} disabled={busy}>
              {message.seen ? <MarkEmailUnreadIcon /> : <MarkEmailReadIcon />}
            </ActionButton>
            <ActionButton label={message.flagged ? 'Unflag' : 'Flag'} onClick={onToggleFlag} disabled={busy}>
              {message.flagged ? <FlagIcon color="error" /> : <FlagOutlinedIcon />}
            </ActionButton>
            {can.archive && <ActionButton label="Archive" onClick={() => onMove('archive')} disabled={busy}><ArchiveOutlinedIcon /></ActionButton>}
            {can.junk && <ActionButton label="Junk" onClick={() => onMove('junk')} disabled={busy}><ReportGmailerrorredIcon /></ActionButton>}
            {can.notJunk && <ActionButton label="Not junk" onClick={onNotJunk} disabled={busy}><MarkunreadMailboxOutlinedIcon /></ActionButton>}
            {can.trash && <ActionButton label="Trash" onClick={() => onMove('trash')} disabled={busy}><DeleteOutlineIcon /></ActionButton>}
          </>
        )}
      </Stack>
      {loading && <Box sx={{ p: 6, display: 'grid', placeItems: 'center' }}><CircularProgress size={24} aria-label="Loading" /></Box>}
      {error && <Alert severity="error">{error}</Alert>}
      {message && !loading && (
        <>
          <Typography variant="h6" component="h1" sx={{ wordBreak: 'break-word', mb: 2 }}>{message.subject || '(no subject)'}</Typography>
          <Typography variant="body2" sx={{ wordBreak: 'break-word' }}><b>{senderName(message.from)}</b> {message.from?.[0]?.address && message.from[0].name ? `<${message.from[0].address}>` : ''}</Typography>
          <Typography variant="caption" color="text.secondary" component="div" sx={{ wordBreak: 'break-word' }}>
            To {addressLine(message.to)}{message.cc?.length ? ` · Cc ${addressLine(message.cc)}` : ''}
          </Typography>
          <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 3 }}>
            {message.date ? new Date(message.date).toLocaleString() : ''}
          </Typography>
          {message.blockedImages > 0 && (
            <Alert icon={<ImageNotSupportedIcon fontSize="inherit" />} severity="info" sx={{ mb: 3 }}>
              {message.blockedImages} image{message.blockedImages === 1 ? '' : 's'} blocked. Loading images comes in a later update.
            </Alert>
          )}
          {message.attachments?.length > 0 && (
            <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 3, color: 'text.secondary' }}>
              <AttachFileIcon fontSize="small" />
              <Typography variant="caption">{message.attachments.map((a) => a.filename || 'attachment').join(', ')}</Typography>
            </Stack>
          )}
          <MessageBody html={message.html} text={message.text} />
        </>
      )}
    </Box>
  );
}

export function Inbox({ user }) {
  const wide = useMediaQuery('(min-width:900px)');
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
    />
  );
  const reader = (
    <MessageReader
      message={message}
      loading={msgLoading}
      error={msgError}
      showBack={!wide}
      onBack={() => { setOpen(null); setMessage(null); }}
      can={can}
      busy={busy}
      onToggleRead={toggleRead}
      onToggleFlag={toggleFlag}
      onMove={move}
      onNotJunk={markNotJunk}
      onEdit={inDrafts && message ? editDraft : undefined}
      onReply={canSend && message && !inDrafts ? () => startCompose({ mode: 'reply', folder, uid: open?.uid, subject: message.subject }) : undefined}
      onReplyAll={canSend && message && !inDrafts ? () => startCompose({ mode: 'all', folder, uid: open?.uid, subject: message.subject }) : undefined}
      onForward={canSend && message && !inDrafts ? () => startCompose({ mode: 'forward', folder, uid: open?.uid, subject: message.subject, message }) : undefined}
    />
  );

  return (
    <Box sx={{ height: '100dvh', display: 'flex', flexDirection: 'column' }}>
      <AppBar position="static" color="default" elevation={0} sx={{ borderBottom: 1, borderColor: 'divider' }}>
        <Toolbar variant="dense" sx={{ gap: 2 }}>
          <Typography variant="subtitle1" component="div" sx={{ fontWeight: 700, flex: 1 }}>MailGeek</Typography>
          <Typography variant="caption" color="text.secondary" noWrap>{user?.email || user?.username}</Typography>
          {problems.length > 0 && (
            <Tooltip title="Sending problems">
              <IconButton onClick={() => setProblemsOpen(true)} aria-label={`Sending problems (${problems.length})`} color="warning">
                <Badge badgeContent={problems.length} color="warning"><ReportProblemOutlinedIcon /></Badge>
              </IconButton>
            </Tooltip>
          )}
          {canSend && <Tooltip title="New message"><IconButton onClick={() => startCompose({ mode: 'new' })} aria-label="New message"><EditOutlinedIcon /></IconButton></Tooltip>}
          <Tooltip title="Notifications"><IconButton edge="end" onClick={() => setNotifOpen(true)} aria-label="Notifications"><NotificationsNoneIcon /></IconButton></Tooltip>
        </Toolbar>
      </AppBar>
      <Snackbar open={Boolean(toast)} autoHideDuration={5000} onClose={() => setToast('')} anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}>
        <Alert severity="error" onClose={() => setToast('')} variant="filled" sx={{ width: '100%' }}>{toast}</Alert>
      </Snackbar>
      <Snackbar open={Boolean(sentNote)} autoHideDuration={4000} onClose={() => setSentNote('')} anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}>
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
          sx={{ borderRadius: 0 }}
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
        <Box sx={{ flex: 1, minHeight: 0, display: 'grid', gridTemplateColumns: 'minmax(300px, 380px) 1fr' }}>
          <Box sx={{ borderRight: 1, borderColor: 'divider', minHeight: 0 }}>{list}</Box>
          <Box sx={{ overflowY: 'auto', minHeight: 0 }}>{open ? reader : (
            <Typography color="text.secondary" sx={{ p: 8, textAlign: 'center' }}>Pick a message.</Typography>
          )}</Box>
        </Box>
      ) : (
        <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>{open ? reader : list}</Box>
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
