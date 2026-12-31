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
 */import React from 'react';
import { createPortal } from 'react-dom';
import { Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Fab, Typography } from '@mui/material';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import { SecondFactorGate, getMe, loginRedirect, logout, startRefreshTimer, stopRefreshTimer } from '@geeksuite/auth';
import { useUser } from '@geeksuite/user';
import { GeekErrorState, GeekShell, GeekToastProvider, useBackToClose, useGeekShell, useGeekToastClearance, useRefetchOnResume, useToast } from '@geeksuite/ui';
import { addImageSender, api, bulkAction, createFolder, emptyTrash, saveSignature, unsubscribe as unsubscribeLetter, findPeople, getFeatures, getMessage, getThread, listThreads, listFolders, getSendSetup, listMessages, moveMessage, notJunk, searchMessages, setFlagged, setSeen } from './api.js';
import { byFolder, firstToRead, letterUids, noThreads, rowOfThread, rowsOutcome } from './threads.js';
import { canFor, newResults, rowsOfResults, searchedAlone } from './results.js';
import { createSendClient } from './sendClient.js';
import { createDraftClient } from './draftClient.js';
import { createLocalDrafts } from './localDrafts.js';
import Compose from './Compose.jsx';
import SendProblems from './SendProblems.jsx';
import { dismiss, loadDismissed, problemRows } from './sendProblems.js';
import { parseMessageLink, senderName } from './format.js';
import { createRequestGuard } from './requestGuard.js';
import { useMailScreen } from './layout.js';
import { whenOverlayEntryGone } from './overlayEntry.js';
import { undoSend } from './undoSend.js';
import { MOVED_TEXT, targetKey, undoPlan, undoSummary } from './undo.js';
import MoveMenu, { folderLabel } from './MoveMenu.jsx';
import AskFirst from './AskFirst.jsx';
import { neighbour } from './shortcuts.js';
import { BULK_ACTIONS, bulkActionOf, bulkErrorText, bulkSummary, goneUids, keptUids, moveToFolder } from './bulk.js';
import NotificationsDialog from './Notifications.jsx';
import { AirmailStripe, EmptyState } from './Postmark.jsx';
import { useAirmail } from './theme/airmail.js';
import { MessageListView, SearchBox } from './MessageList.jsx';
import { MessageReader, ReaderActions } from './Reader.jsx';
import MailTopBar from './MailTopBar.jsx';
import { useHistoryNav } from './useHistoryNav.js';
import { useShortcutKeys } from './useShortcutKeys.js';

// The pieces live in their own files; tests and callers still find them here.
export { MessageListView, SearchBox, MessageReader, ReaderActions };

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
  // Conversations (READING_SPEC R2): on when the server says so. A folder is
  // then listed as conversations, except Drafts (a draft is edited, not read)
  // and search results (which are letters).
  const threadsOnNow = React.useRef(false);
  const foldersNow = React.useRef(folders);
  foldersNow.current = folders;
  // Asked once, by the first list that is read, which waits for the answer:
  // the folder is then drawn once, as what it is, not as letters and then
  // again as conversations. No answer means off.
  const featuresAsked = React.useRef(null);
  const featuresKnown = () => {
    if (!featuresAsked.current) {
      featuresAsked.current = Promise.resolve().then(() => getFeatures())
        .then((f) => { threadsOnNow.current = f?.threads === true; })
        .catch(() => {});
    }
    return featuresAsked.current;
  };
  // The open conversation: { id, rowUid, messages } (its letters, oldest first), or null for a letter on its own.
  const [thread, setThread] = React.useState(null);
  const [letterBusy, setLetterBusy] = React.useState(false);
  const self = React.useMemo(() => new Set(identities.map((i) => String(i.address || '').toLowerCase())), [identities]);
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
  const composeNow = React.useRef(null);
  composeNow.current = compose;
  // Undo send (DAILY_USE_SPEC D8): while a sent letter waits, a toast offers
  // the way back. One wait at a time; whatever it says next replaces it.
  const holdToast = React.useRef(null);
  const onComposeHold = (h) => {
    if (holdToast.current != null) { dismissToast(holdToast.current); holdToast.current = null; }
    if (!h) return;
    holdToast.current = h.undo
      ? notify('Sending…', {
        duration: h.ms + 1500,
        action: <Button color="inherit" size="small" onClick={h.undo} sx={{ fontWeight: 700, minHeight: 36, '@media (pointer: coarse)': { minHeight: 44 } }}>Undo</Button>,
      })
      : notify('Sending…', { duration: 20000 });
  };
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
      const res = await listGuard.current.run((signal) => fetchList.current(f, p, signal, fresh));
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

  // One folder page, as conversations where there are any to show, else as
  // letters. Both come back in the one shape the list is drawn from.
  const fetchList = React.useRef(null);
  fetchList.current = async (f, p, signal, fresh = false) => {
    const opts = fresh ? [{ fresh: true }] : [];
    await featuresKnown();
    const special = foldersNow.current.find((x) => x.path === f)?.specialUse;
    if (threadsOnNow.current && special !== '\\Drafts') {
      try {
        const out = await listThreads(f, p, signal, ...opts);
        return { total: out.total, messages: (out.threads || []).map(rowOfThread), uidValidity: out.uidValidity, stale: out.stale };
      } catch (err) {
        if (!noThreads(err)) throw err;
      }
    }
    return listMessages(f, p, signal, ...opts);
  };
  const loadPageAgain = React.useRef(() => {});
  loadPageAgain.current = (f) => loadPage(f, 1, false);
  React.useEffect(() => { loadFolders(); }, [loadFolders]);
  const [notifOpen, setNotifOpen] = React.useState(false);
  const listScroll = React.useRef(0);
  React.useEffect(() => { listScroll.current = 0; listValidity.current = null; setStale(false); setOpen(null); setMessage(null); setSearch(null); stopSelecting(); loadPage(folder, 1, false); }, [folder, loadPage, stopSelecting]);

  // Search looks in all mail unless "This folder" is chosen (READING_SPEC R4).
  const [searchWide, setSearchWide] = React.useState(true);
  const searchWideNow = React.useRef(true);
  searchWideNow.current = searchWide;
  const resultKeys = React.useRef(0); // keys handed out to this search's rows
  const resultsRead = React.useRef(0); // results the server has sent for it
  const [moreBusy, setMoreBusy] = React.useState(false);
  const runSearch = async (q, { wide = searchWideNow.current } = {}) => {
    fgLoading.current = true;
    setListLoading(true);
    setListError('');
    setOpen(null);
    setMessage(null);
    stopSelecting();
    listScroll.current = 0;
    try {
      const res = await listGuard.current.run((signal) => searchMessages(folder, q, signal, ...(wide ? [{ scope: 'all' }] : [])));
      if (res.stale) return;
      fgLoading.current = false;
      const out = res.value;
      const all = out.scope === 'all';
      const alone = searchedAlone(foldersNow.current.find((f) => f.path === folder)?.specialUse);
      // `narrowed`: all mail was asked for and could not be searched yet, so this is the folder alone.
      setSearch({ query: out.query, total: out.total, truncated: out.truncated, scope: all ? 'all' : 'folder', choice: !alone, narrowed: wide && !all && !alone });
      // All-mail rows each know their own folder and numbering; a folder's rows share the list's.
      listValidity.current = all ? null : (out.uidValidity || null);
      resultKeys.current = all ? out.messages.length : 0;
      resultsRead.current = out.messages.length;
      setStale(false);
      setItems(all ? rowsOfResults(out.messages) : out.messages);
      setTotal(out.messages.length);
      setListLoading(false);
    } catch (err) {
      fgLoading.current = false;
      setSearch({ query: q, total: 0, truncated: false, scope: 'folder', choice: false, narrowed: false });
      setItems([]);
      setListError(errorText(err));
      setListLoading(false);
    }
  };

  // The next 50 results of an all-mail search, added under the ones on screen.
  const moreResults = async () => {
    const now = searchNow.current;
    if (!now || now.scope !== 'all' || !now.truncated || moreBusy) return;
    setMoreBusy(true);
    try {
      const out = await searchMessages(folder, now.query, undefined, { scope: 'all', offset: resultsRead.current });
      if (searchNow.current !== now || out.scope !== 'all') return;
      const rows = rowsOfResults(out.messages, resultKeys.current);
      resultKeys.current += out.messages.length;
      resultsRead.current += out.messages.length;
      const next = [...itemsNow.current, ...newResults(itemsNow.current, rows)];
      setItems(next);
      setTotal(next.length);
      setSearch({ ...now, total: out.total, truncated: out.truncated });
    } catch (err) {
      toastError(errorText(err));
    } finally {
      setMoreBusy(false);
    }
  };
  const setScope = (wide) => {
    setSearchWide(wide);
    if (searchNow.current?.query) runSearch(searchNow.current.query, { wide });
  };
  const clearSearch = () => { setSearch(null); setOpen(null); setMessage(null); stopSelecting(); listScroll.current = 0; loadPage(folder, 1, false); };

  // The same action on letters that may sit in several folders: one call per folder, each under that folder's numbering.
  const onLetters = (letters, body) => Promise.all(byFolder(letters).map((g) => bulkAction(g.folder, g.uids, g.uidValidity ? { ...body, uidValidity: g.uidValidity } : body)));
  const fullLetter = (l) => getMessage(l.folder, l.uid, ...(l.uidValidity ? [{ uidValidity: l.uidValidity }] : []));

  // A conversation row: read its letters, open the first unread one (else the
  // newest), and count the whole conversation as read, since it is now on screen.
  const openThread = async (row) => {
    setOpen({ uid: row.uid });
    setMessage(null);
    setThread(null);
    setMsgError('');
    setMsgLoading(true);
    try {
      const t = await getThread(row.threadId, folder);
      const first = firstToRead(t.messages);
      const full = await fullLetter(first);
      setThread({ id: t.id, rowUid: row.uid, messages: t.messages });
      // `placed`: this letter knows its own folder and numbering; the list's are not assumed for it.
      setMessage({ ...full, folder: first.folder, uid: first.uid, uidValidity: first.uidValidity, placed: true, seen: true });
      const unread = t.messages.filter((l) => !l.seen);
      if (unread.length > 0) {
        touchList();
        onLetters(unread, { action: 'seen', seen: true }).then(() => loadFolders()).catch(() => {});
        setItems((prev) => prev.map((x) => (x.uid === row.uid ? { ...x, seen: true } : x)));
      }
    } catch (err) {
      setMsgError(errorText(err));
    } finally {
      setMsgLoading(false);
    }
  };
  // Another letter of the open conversation takes the place of the one that is open.
  const showLetter = async (l) => {
    if (letterBusy) return;
    setLetterBusy(true);
    try {
      const full = await fullLetter(l);
      setMessage({ ...full, folder: l.folder, uid: l.uid, uidValidity: l.uidValidity, placed: true, seen: true, flagged: l.flagged ?? full.flagged });
    } catch (err) {
      toastError(errorText(err));
    } finally {
      setLetterBusy(false);
    }
  };

  // A result of an all-mail search: the letter, from the folder it is in. With
  // conversations on it opens in its conversation, at that letter; what is
  // done there is done to the letter on screen (a result is a letter).
  const openResult = async (row) => {
    const at = row.at;
    setOpen({ uid: row.uid });
    setMessage(null);
    setThread(null);
    setMsgError('');
    setMsgLoading(true);
    try {
      const full = await fullLetter(at);
      let t = null;
      if (threadsOnNow.current && row.threadId) { try { t = await getThread(row.threadId, at.folder); } catch { t = null; } }
      if (t?.messages?.length > 1 && t.messages.some((l) => l.folder === at.folder && l.uid === at.uid)) setThread({ id: t.id, rowUid: row.uid, messages: t.messages, single: true });
      setMessage({ ...full, folder: at.folder, uid: at.uid, uidValidity: at.uidValidity, placed: true, seen: true });
      if (!full.seen) {
        touchList();
        setSeen(at.folder, at.uid, true, ...(at.uidValidity ? [at.uidValidity] : [])).then(() => loadFolders()).catch(() => {});
        setItems((prev) => prev.map((x) => (x.uid === row.uid ? { ...x, seen: true } : x)));
      }
    } catch (err) {
      setMsgError(errorText(err));
    } finally {
      setMsgLoading(false);
    }
  };

  const openMessage = async (given) => {
    // Back, a shortcut key and Retry name a row by its key alone: the row itself says what it is.
    const m = given.conversation || given.at ? given : (itemsNow.current.find((x) => x.uid === given.uid && (x.conversation || x.at)) || given);
    if (m.conversation) { openThread(m); return; }
    if (m.at) { openResult(m); return; }
    setThread(null);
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
    // In a conversation the letter on screen may be another folder's: it knows its own place.
    const inThread = Boolean(message?.placed);
    const uid = inThread ? message.uid : open?.uid;
    const at = inThread ? message.folder : folder;
    const validity = inThread ? message.uidValidity : listValidity.current;
    const key = `${folder}\u0000${open?.uid}`;
    const address = message?.from?.[0]?.address;
    if (!uid) return;
    setImagesBusy(true);
    try {
      if (always && address) await addImageSender(address);
      const full = await getMessage(at, uid, { images: true, ...(validity ? { uidValidity: validity } : null) });
      if (openKey.current === key) setMessage((prev) => (prev && (!inThread || (prev.uid === uid && prev.folder === at)) ? { ...full, folder: prev.folder ?? full.folder, uidValidity: prev.uidValidity, seen: prev.seen, flagged: prev.flagged } : prev));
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
  const closeReader = () => { setOpen(null); setMessage(null); setThread(null); };
  // The conversation counts only while its own row is the one that is open.
  const activeThread = thread && open && thread.rowUid === open.uid ? thread : null;
  const openRow = () => itemsNow.current.find((x) => x.uid === open?.uid) || null;
  // The letter on screen is acted on by itself, where it is: a search result (not a conversation row).
  const single = Boolean(message?.placed && (!activeThread || activeThread.single));
  const ownValidity = () => (message?.uidValidity ? [message.uidValidity] : []);
  const isRowsLetter = (row) => Boolean(row?.at && message && row.at.folder === message.folder && row.at.uid === message.uid);
  const patchSingle = (patch) => {
    const row = openRow();
    touchList();
    if (isRowsLetter(row)) setItems((prev) => prev.map((x) => (x.uid === row.uid ? { ...x, ...patch } : x)));
    setThread((prev) => (prev && message ? { ...prev, messages: prev.messages.map((l) => (l.folder === message.folder && l.uid === message.uid ? { ...l, ...patch } : l)) } : prev));
    setMessage((prev) => (prev ? { ...prev, ...patch } : prev));
  };
  // The letter on screen was moved away. If it was the result itself, its row
  // goes; if it was another letter of its conversation, the result comes back.
  const afterSingleMove = () => {
    const row = openRow();
    if (!row || isRowsLetter(row)) { if (row) removeFromList(row.uid); else closeReader(); return; }
    const gone = { folder: message.folder, uid: message.uid };
    setThread((prev) => (prev ? { ...prev, messages: prev.messages.filter((l) => !(l.folder === gone.folder && l.uid === gone.uid)) } : prev));
    showLetter(row.at);
  };
  // The row a phone's letter was opened from: the list takes focus back there.
  const focusUid = React.useRef(null);
  if (open?.uid != null) focusUid.current = open.uid;

  // Back and forward (Chef #4832): the screen leads and the history follows; see useHistoryNav.js.
  const itemsNow = React.useRef(items);
  itemsNow.current = items;
  useHistoryNav({ folder, uid: open?.uid ?? null, selecting, searching: Boolean(search) }, items, { closeReader, openMessage, stopSelecting, clearSearch });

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
    if (single) {
      const next = !message.seen;
      await setSeen(message.folder, message.uid, next, ...ownValidity());
      loadFolders();
      patchSingle({ seen: next });
      if (!next) closeReader();
      return;
    }
    if (activeThread) {
      // The whole conversation, wherever its letters are.
      const next = !(openRow()?.seen ?? message?.seen);
      await onLetters(activeThread.messages, { action: 'seen', seen: next });
      loadFolders();
      touchList();
      setItems((prev) => prev.map((x) => (x.uid === uid ? { ...x, seen: next } : x)));
      setMessage((prev) => (prev ? { ...prev, seen: next } : prev));
      if (!next) closeReader();
      return;
    }
    const next = !message?.seen;
    await setSeen(folder, uid, next, ...stamp());
    loadFolders();
    patchOpen(uid, { seen: next });
    if (!next) closeReader(); // marking unread leaves the message, as it always has
  });
  const toggleFlag = () => triage(async (uid) => {
    if (single) {
      const next = !message.flagged;
      await setFlagged(message.folder, message.uid, next, ...ownValidity());
      patchSingle({ flagged: next });
      return;
    }
    if (activeThread && message) {
      // Flag: the letter on screen. Unflag: every flagged letter, so the row's flag really goes.
      const next = !message.flagged;
      const flagged = activeThread.messages.filter((l) => l.flagged || (l.uid === message.uid && l.folder === message.folder));
      if (next) await setFlagged(message.folder, message.uid, true, ...(message.uidValidity ? [message.uidValidity] : []));
      else await onLetters(flagged, { action: 'flag', flagged: false });
      touchList();
      const mark = (l) => (next ? (l.uid === message.uid && l.folder === message.folder ? { ...l, flagged: true } : l) : { ...l, flagged: false });
      setThread((prev) => (prev ? { ...prev, messages: prev.messages.map(mark) } : prev));
      setItems((prev) => prev.map((x) => (x.uid === uid ? { ...x, flagged: next } : x)));
      setMessage((prev) => (prev ? { ...prev, flagged: next } : prev));
      return;
    }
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
      const out = await bulkAction(plan.folder, plan.uids, { action: 'move', ...(plan.to ? { to: plan.to } : { toFolder: plan.toFolder }), ...(plan.uidValidity ? { uidValidity: plan.uidValidity } : null) });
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
      // A search may show either folder's letters wherever it is run from.
      if (searchNow.current?.query) runSearch(searchNow.current.query);
      else if (here === from || here === plan.folder) loadPage(here, 1, false);
    }
  };
  const sayMoved = (text, from, moved, out, tone = { tone: 'success' }) => {
    const plan = undoPlan(folders.find((f) => f.path === from), moved, out);
    if (!plan) { notify(text, tone); return; }
    const toast = {};
    toast.id = notify(text, {
      tone: tone.tone, // an Undo gets the suite's longer life, not the caller's
      action: <Button color="inherit" size="small" onClick={() => { dismissToast(toast.id); undoMove(plan, from); }} sx={{ fontWeight: 700, minHeight: 36, '@media (pointer: coarse)': { minHeight: 44 } }}>Undo</Button>,
    });
  };
  // A conversation row is moved as its letters in this folder, in one call
  // (never the copies in Sent or elsewhere). All or nothing on screen: if any
  // letter stayed, the row stays and the list is read again.
  const moveRow = async (row, kind, text) => {
    const from = folder;
    const body = bulkActionOf(kind).body;
    const out = await bulkAction(from, letterUids([row]), listValidity.current ? { ...body, uidValidity: listValidity.current } : body);
    loadFolders();
    if (keptUids(out.failed).length > 0) {
      toastError(bulkSummary(kind, out).text);
      closeReader();
      loadPage(from, 1, false);
      if (out.done.length > 0) sayMoved(text, from, out.done, out, { tone: 'error' });
      return;
    }
    removeFromList(row.uid);
    sayMoved(text, from, out.done, out);
  };
  // `to`: one of the four the server names itself ('archive', 'trash', …), or
  // `{ folder, label }`: any other folder, by its path (DAILY_USE_SPEC D1).
  const move = (to) => triage(async (uid) => {
    const said = typeof to === 'string' ? (MOVED_TEXT[to] || 'Moved.') : `Moved to ${to.label}.`;
    if (single) {
      const from = message.folder;
      const moved = message.uid;
      const out = await moveMessage(from, moved, to, ...ownValidity());
      loadFolders();
      afterSingleMove();
      sayMoved(said, from, [moved], out);
      return;
    }
    const row = openRow();
    if (row?.conversation) { await moveRow(row, typeof to === 'string' ? to : moveToFolder(to.folder, to.label), said); return; }
    const from = folder;
    const out = await moveMessage(from, uid, to, ...stamp());
    removeFromList(uid);
    loadFolders();
    sayMoved(said, from, [uid], out);
  });
  // "Move to…": which is asked about ('letter' or 'selection'), and the pick.
  const [moveAsk, setMoveAsk] = React.useState(null);
  const moveFrom = moveAsk === 'letter' && single ? message.folder : folder;
  const pickMoveFolder = (f) => {
    const asked = moveAsk;
    setMoveAsk(null);
    // A folder the server has its own name for is moved to by that name, as its button would.
    const key = targetKey(f);
    const to = key || { folder: f.path, label: folderLabel(f) };
    if (asked === 'letter') move(to);
    else if (asked === 'selection') runBulk(key || moveToFolder(f.path, folderLabel(f)));
  };
  const makeFolder = async (name) => {
    const made = await createFolder(name);
    loadFolders();
    return { path: made.path, name: made.name || name, specialUse: null };
  };
  const markNotJunk = () => triage(async (uid) => {
    if (single) {
      const from = message.folder;
      const moved = message.uid;
      const out = await notJunk(from, moved, ...ownValidity());
      loadFolders();
      afterSingleMove();
      sayMoved(MOVED_TEXT.notJunk, from, [moved], out);
      return;
    }
    const row = openRow();
    if (row?.conversation) { await moveRow(row, 'notJunk', MOVED_TEXT.notJunk); return; }
    const from = folder;
    const out = await notJunk(from, uid, ...stamp());
    removeFromList(uid);
    loadFolders();
    sayMoved(MOVED_TEXT.notJunk, from, [uid], out);
  });

  // A row swiped away in the list (DAILY_USE_SPEC D6): the same move as the
  // letter's own button, for a row that need not be the open one. Only what
  // the server says moved leaves the screen.
  const swipeRow = async (row, kind) => {
    const action = BULK_ACTIONS[kind];
    if (!action?.moves || busy || bulkBusy || triageBusy.current) return;
    triageBusy.current = true;
    const from = folder;
    try {
      const uids = row.conversation ? letterUids([row]) : [row.uid];
      const answer = await bulkAction(from, uids, listValidity.current ? { ...action.body, uidValidity: listValidity.current } : action.body);
      const out = row.conversation ? rowsOutcome([row], answer) : answer;
      loadFolders();
      if (!out.done.includes(row.uid)) {
        toastError(bulkSummary(kind, out).text);
        if (folderNow.current === from) loadPage(from, 1, false);
        if (answer.done.length > 0) sayMoved(MOVED_TEXT[kind], from, answer.done, answer, { tone: 'error' });
        return;
      }
      if (folderNow.current === from) {
        if (open?.uid === row.uid) removeFromList(row.uid, { openNext: wide });
        else { touchList(); setItems((prev) => prev.filter((x) => x.uid !== row.uid)); setTotal((t) => Math.max(0, t - 1)); }
      }
      sayMoved(MOVED_TEXT[kind], from, answer.done, answer);
    } catch (err) {
      toastError(triageErrorText(err));
      if (changedUnder(err)) rereadAfterChange();
    } finally {
      triageBusy.current = false;
    }
  };

  // Empty Trash (DAILY_USE_SPEC D2): the one thing here that deletes mail, so it asks first.
  const [emptyAsk, setEmptyAsk] = React.useState(false);
  const [emptying, setEmptying] = React.useState(false);
  const letters = (n) => `${n} letter${n === 1 ? '' : 's'}`;
  const emptyNow = async () => {
    const from = folder;
    setEmptying(true);
    try {
      const out = await emptyTrash(from);
      const text = out.left > 0 ? `${letters(out.deleted)} deleted. ${out.left} could not be and ${out.left === 1 ? 'is' : 'are'} still in Trash.` : `${letters(out.deleted)} deleted.`;
      notify(text, out.left > 0 ? { tone: 'error', duration: 7000 } : { tone: 'success' });
    } catch (err) {
      const s = err?.response?.status;
      toastError(s === 501 ? "This mail server can't empty a folder safely, so nothing was deleted." : s === 400 ? 'Only Trash can be emptied. Nothing was deleted.' : `Could not empty Trash. ${errorText(err)}`);
    } finally {
      setEmptying(false);
      setEmptyAsk(false);
      loadFolders();
      if (folderNow.current === from) { closeReader(); stopSelecting(); loadPage(from, 1, false, { fresh: true }); }
    }
  };

  // Unsubscribe (D3). One click: the server tells the sender, after a yes.
  // By mail: a letter to the list's address, for the person to send. By link:
  // the list's own page, opened like any link in a letter.
  const [unsubAsk, setUnsubAsk] = React.useState(null); // the letter asked about
  const [unsubBusy, setUnsubBusy] = React.useState(false);
  const unsubWay = (m) => {
    const u = m?.unsubscribe;
    if (!u) return null;
    if (u.oneClick) return 'click';
    if (u.mailto?.address && canSend) return 'mail';
    return u.link ? 'link' : null;
  };
  const askUnsubscribe = () => {
    const way = unsubWay(message);
    if (way === 'click') setUnsubAsk({ folder: message.folder ?? folder, uid: message.uid, uidValidity: message.uidValidity || ((message.folder ?? folder) === folder ? listValidity.current : null), who: senderName(message.from) });
    else if (way === 'mail') startCompose({ mode: 'new', to: message.unsubscribe.mailto.address, subject: message.unsubscribe.mailto.subject || 'unsubscribe' });
    else if (way === 'link') window.open(message.unsubscribe.link, '_blank', 'noopener,noreferrer');
  };
  const unsubscribeNow = async () => {
    const at = unsubAsk;
    setUnsubBusy(true);
    try {
      await unsubscribeLetter(at.folder, at.uid, ...(at.uidValidity ? [at.uidValidity] : []));
      notify(`Unsubscribed from ${at.who}.`, { tone: 'success' });
    } catch (err) {
      const code = err?.response?.data?.error;
      toastError(code === 'unsubscribe_failed' || code === 'bad_unsubscribe_address' ? `${at.who} did not accept the request. You are still subscribed.` : `Could not unsubscribe. ${errorText(err)}`);
    } finally {
      setUnsubBusy(false);
      setUnsubAsk(null);
    }
  };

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
    const action = bulkActionOf(kind);
    if (!action || bulkBusy || selected.size === 0) return;
    const from = folder;
    const wasSearch = search?.query;
    // A picked conversation stands for its letters in this folder.
    const rows = items.filter((m) => selected.has(m.uid));
    const threaded = rows.some((r) => r.conversation);
    const uids = threaded ? letterUids(rows) : [...selected].sort((x, y) => x - y);
    setBulkBusy(true);
    try {
      const answer = await bulkAction(from, uids, listValidity.current ? { ...action.body, uidValidity: listValidity.current } : action.body);
      // What follows is about rows on screen; the Undo is about the letters themselves.
      const out = threaded ? rowsOutcome(rows, answer) : answer;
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
      if (action.moves) sayMoved(said.text, from, answer.done, answer, tone); else notify(said.text, tone);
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
      const res = await listGuard.current.run((signal) => fetchList.current(from, 1, signal));
      if (res.stale || folderNow.current !== from || !quietOk.current() || localEdits.current !== edits) return;
      listValidity.current = res.value.uidValidity || null;
      setStale(res.value.stale === true);
      setTotal(res.value.total);
      setItems(res.value.messages);
    } catch { /* a quiet read that fails says nothing: the list on screen stays */ }
  };
  markFresh.current = useRefetchOnResume(refreshQuietly, { minIntervalMs: AUTO_REFRESH_MIN_MS, pollMs: AUTO_REFRESH_POLL_MS });

  const special = folders.find((f) => f.path === folder)?.specialUse;
  // Where the letter on screen is: a placed one may be another folder's.
  const letterAt = () => (message?.placed ? { folder: message.folder, uid: message.uid } : { folder, uid: open?.uid });
  const editDraft = async () => {
    setBusy(true);
    try {
      const at = letterAt();
      startCompose({ mode: 'draft', draft: await drafts.client.open(at.folder, at.uid) });
    } catch {
      toastError('Could not open the draft. Try again.');
    } finally {
      setBusy(false);
    }
  };
  const can = canFor(special);
  // How many Empty Trash would delete: the folder's own count when the server gave one.
  const trashCount = folders.find((f) => f.path === folder)?.messages ?? total;
  // A search result from another folder gets that folder's actions (READING_SPEC R4).
  const letterSpecial = single ? folders.find((f) => f.path === message.folder)?.specialUse : special;
  const letterCan = single ? canFor(letterSpecial) : can;
  // In Drafts, with drafts on, a message is edited, not replied to (§8).
  const letterIsDraft = Boolean(drafts) && letterSpecial === '\\Drafts';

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
      searchWide={searchWide}
      onScope={setScope}
      onMoreResults={moreResults}
      moreBusy={moreBusy}
      // Where the top bar shows the phone's search field, that field's X is the way out; a second one 90px under it is noise (F15).
      onClearSearch={barIsMobile ? undefined : clearSearch}
      fabSpace={canSend && !wide}
      focusUid={wide ? undefined : focusUid}
      scrollMemory={listScroll}
      self={self}
      showRecipients={special === '\\Sent' || special === '\\Drafts'}
      // Previews: beside the subject where a row has the room, on a line of their own on a phone.
      snippets={wide ? true : 'line'}
      // Swipe right to archive, left to trash, where the folder has them. Sent and Drafts have neither (D6).
      onEmpty={special === '\\Trash' ? () => setEmptyAsk(true) : undefined}
      swipe={special === '\\Sent' || special === '\\Drafts' ? null : { right: can.archive ? 'archive' : null, left: can.trash ? 'trash' : null }}
      onSwipe={swipeRow}
      // With a mouse, a row under the pointer has its own Trash. A draft is discarded from its letter, not filed.
      onTrashRow={can.trash && special !== '\\Drafts' ? (row) => swipeRow(row, 'trash') : undefined}
      // All-mail results are opened one at a time: a pick across folders has no one folder to act in.
      selection={search?.scope === 'all' ? null : {
        active: selecting,
        selected,
        busy: bulkBusy,
        can: { ...can, moveTo: true },
        readNext: picked.some((m) => !m.seen) || picked.length === 0 ? 'read' : 'unread',
        flagNext: picked.length > 0 && picked.every((m) => m.flagged) ? 'unflag' : 'flag',
        onStart: () => setSelecting(true),
        onToggle: toggleSelected,
        onAll: () => { if (!bulkBusy) setSelected(new Set(items.map((m) => m.uid))); },
        onNone: () => { if (!bulkBusy) setSelected(new Set()); },
        onDone: stopSelecting,
        onAction: (kind) => (kind === 'moveTo' ? setMoveAsk('selection') : runBulk(kind)),
        dockRef,
        dockAtTop: wide,
      }}
    />
  );
  // What can be done with the open letter. The reader draws these on a wide
  // screen; on a phone the top bar takes read and flag, or (held sideways) all of them.
  // Where the letter on screen is: in a conversation it may be another folder's.
  // People offered under a recipient line (READING_SPEC R3). Asked for when typed, never at draw time.
  const suggestPeople = React.useCallback((q) => findPeople(q), []);
  const letterActions = {
    can: letterCan,
    busy,
    onToggleRead: toggleRead,
    onToggleFlag: toggleFlag,
    onMove: move,
    onMoveTo: message && !letterIsDraft ? () => setMoveAsk('letter') : undefined,
    onNotJunk: markNotJunk,
    onEdit: letterIsDraft && message ? editDraft : undefined,
    onReply: canSend && message && !letterIsDraft ? () => startCompose({ mode: 'reply', ...letterAt(), subject: message.subject, message }) : undefined,
    onReplyAll: canSend && message && !letterIsDraft ? () => startCompose({ mode: 'all', ...letterAt(), subject: message.subject, message }) : undefined,
    onForward: canSend && message && !letterIsDraft ? () => startCompose({ mode: 'forward', ...letterAt(), subject: message.subject, message }) : undefined,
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
    ready: Boolean(open && message && (message.placed || message.uid === open.uid) && !msgLoading),
    // Nor while the list is loading: after a folder change the rows on hand are the old folder's (Gemmy #5536).
    idle: !selecting && !busy && !bulkBusy && !compose && !listLoading,
    reply: letterActions.onReply,
    archive: letterCan.archive ? () => move('archive') : null,
    trash: letterCan.trash ? () => move('trash') : null,
    openMessage,
  };
  useShortcutKeys(keyActions);

  const reader = (
    <MessageReader
      message={message}
      loading={msgLoading}
      error={msgError}
      onRetry={() => openMessage({ uid: open?.uid })}
      dock={!wide && !short}
      topRow={wide}
      focusTitle={!wide}
      thread={activeThread}
      self={self}
      onShowLetter={showLetter}
      letterBusy={letterBusy}
      {...letterActions}
      imagesBusy={imagesBusy}
      onShowImages={() => loadImages()}
      onNotice={toastError}
      onUnsubscribe={unsubWay(message) ? askUnsubscribe : undefined}
      unsubscribeBusy={unsubBusy}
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
      <MoveMenu open={Boolean(moveAsk)} folders={folders} from={moveFrom} onPick={pickMoveFolder} onCreate={makeFolder} onClose={() => setMoveAsk(null)}
        title={moveAsk === 'selection' ? `Move ${selected.size} to` : 'Move to'} />
      <AskFirst open={emptyAsk} busy={emptying} danger onYes={emptyNow} onNo={() => setEmptyAsk(false)}
        title="Empty Trash?" yes={`Delete ${letters(trashCount)}`}>
        {`Delete all ${letters(trashCount)} in Trash for good? This cannot be undone.`}
      </AskFirst>
      <AskFirst open={Boolean(unsubAsk)} busy={unsubBusy} onYes={unsubscribeNow} onNo={() => setUnsubAsk(null)}
        title="Unsubscribe?" yes="Unsubscribe">
        {`MailGeek will tell ${unsubAsk?.who || 'the sender'} to stop sending you this list.`}
      </AskFirst>
      {compose && (
        <Compose
          key={compose.key}
          start={compose}
          identities={identities}
          client={sendClient}
          onClose={closeCompose}
          // A letter that went after another compose took its place closes nothing: that compose is not it.
          onSent={(out) => { onComposeHold(null); if (composeNow.current?.key === compose.key) closeCompose(); else loadSendRows(); notify(out.copyPending ? 'Sent. The copy in Sent is still being saved.' : 'Sent.', { tone: 'success' }); }}
          undoMs={undoSend.ms}
          // The signature is kept on the server, per identity (D5); every compose after this one starts with the new one.
          onSignature={async (id, text) => {
            const who = identities.find((i) => i.id === id);
            const out = await saveSignature(who.address, text);
            const saved = typeof out?.signature === 'string' ? out.signature : text;
            setIdentities((prev) => prev.map((i) => (i.id === id ? { ...i, signature: saved } : i)));
            return saved;
          }}
          onHold={onComposeHold}
          drafts={drafts}
          suggest={suggestPeople}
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
