/**
 * The open letter: its actions, its heading, and the frame the letter is shown in.
 * Split out of App.jsx (READING_SPEC, "App.jsx is split first"); nothing here changed.
 */
import React from 'react';
import { Box, Button, ButtonBase, CircularProgress, IconButton, Stack, Tooltip, Typography } from '@mui/material';
import { alpha, keyframes } from '@mui/material/styles';
import AttachFileIcon from '@mui/icons-material/AttachFile';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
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
import OpenInFullIcon from '@mui/icons-material/OpenInFull';
import DriveFileMoveOutlinedIcon from '@mui/icons-material/DriveFileMoveOutlined';
import { GeekErrorState, useGeekToastClearance } from '@geeksuite/ui';
import { addressLine, readerDate, senderName, shortDate } from './format.js';
import DockButton from './DockButton.jsx';
import MessageBody from './MessageBody.jsx';
import LetterFullScreen from './LetterFullScreen.jsx';
import InviteCard from './InviteCard.jsx';
import Attachments from './Attachments.jsx';
import { SHORTCUT_KEYS } from './shortcuts.js';
import ImagesBar from './ImagesBar.jsx';
import { Stamp } from './Postmark.jsx';
import { SERIF, useAirmail } from './theme/airmail.js';
import { TAP } from './shared.js';

const rise = keyframes({ from: { opacity: 0, transform: 'translateY(6px)' }, to: { opacity: 1, transform: 'none' } });
const riseIn = { animation: `${rise} 180ms cubic-bezier(0.2, 0, 0, 1)`, '@media (prefers-reduced-motion: reduce)': { animation: 'none' } };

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
export function ReaderActions({ message, show = ['answer', 'mark', 'file'], labeled = false, can = {}, busy = false, onToggleRead, onToggleFlag, onMove, onMoveTo, onNotJunk, onReply, onReplyAll, onForward, onEdit }) {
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
          {/* Any folder (DAILY_USE_SPEC D1). */}
          {onMoveTo && <B label="Move to a folder" text="Move" onClick={onMoveTo} disabled={busy}><DriveFileMoveOutlinedIcon /></B>}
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

/**
 * The letters of a conversation that are not open: a line each (who, the first
 * words, when). One that was unread when the conversation was opened is bold.
 * Pressing one opens it in place of the letter that is open.
 */
/** More folded letters than this in one run, and the middle of the run is folded again into one line. */
export const FOLD_RUN = 4;

function FoldedLetters({ letters: all, self, busy, onShow, sx }) {
  const a = useAirmail();
  // A long run shows its first and its last letter, and one line for the rest.
  const [open, setOpen] = React.useState(false);
  const run = all.map((l) => `${l.folder}:${l.uid}`).join(',');
  React.useEffect(() => { setOpen(false); }, [run]);
  const hidden = !open && all.length > FOLD_RUN ? all.length - 2 : 0;
  const letters = hidden ? [all[0], { more: hidden }, all[all.length - 1]] : all;
  return (
    <Stack component="ul" aria-label="Other letters in this conversation" sx={{ listStyle: 'none', p: 0, m: 0, border: `1px solid ${a.rule}`, borderRadius: '8px', overflow: 'hidden', ...sx }}>
      {letters.map((l, i) => {
        if (l.more) {
          return (
            <Box component="li" key="more" sx={{ borderTop: `1px solid ${a.rule}` }}>
              <ButtonBase onClick={() => setOpen(true)} data-folded-more
                sx={{ display: 'flex', width: '100%', justifyContent: 'flex-start', minHeight: 44, px: '12px', fontSize: '0.8125rem', lineHeight: 1.4, color: a.accent, fontWeight: 600,
                  '&.Mui-focusVisible': { outline: `2px solid ${a.accent}`, outlineOffset: -2 }, '@media (hover: hover)': { '&:hover': { bgcolor: alpha(a.accent, 0.04) } } }}>
                {`Show ${l.more} more letters`}
              </ButtonBase>
            </Box>
          );
        }
        const who = l.from?.[0] || {};
        const name = self?.has(String(who.address || '').toLowerCase()) ? 'me' : (who.name || who.address || '(no sender)');
        return (
          <Box component="li" key={`${l.folder}:${l.uid}`} sx={{ borderTop: i > 0 ? `1px solid ${a.rule}` : 0 }}>
            <ButtonBase onClick={() => onShow?.(l)} disabled={busy || !onShow} data-folded={l.uid}
              aria-label={`Open the letter from ${name}, ${shortDate(l.date)}`}
              sx={{ display: 'flex', width: '100%', alignItems: 'center', gap: '8px', minHeight: 48, px: '12px', py: '8px', textAlign: 'left', color: a.ink, lineHeight: 1.4,
                '&.Mui-focusVisible': { outline: `2px solid ${a.accent}`, outlineOffset: -2 }, '@media (hover: hover)': { '&:hover': { bgcolor: alpha(a.accent, 0.04) } } }}>
              <Typography component="span" noWrap sx={{ flexShrink: 0, maxWidth: '40%', fontSize: '0.875rem', lineHeight: 1.4, fontWeight: l.seen ? 400 : 700 }}>{name}</Typography>
              <Typography component="span" noWrap sx={{ flex: 1, minWidth: 0, fontSize: '0.8125rem', lineHeight: 1.4, color: a.ink2 }}>{l.snippet || ''}</Typography>
              {l.hasAttachments && <AttachFileIcon titleAccess="Has attachments" sx={{ flexShrink: 0, fontSize: 14, color: a.ink2 }} />}
              <Typography component="span" sx={{ flexShrink: 0, fontSize: '0.75rem', color: a.ink2, fontVariantNumeric: 'tabular-nums' }}>{shortDate(l.date)}</Typography>
            </ButtonBase>
          </Box>
        );
      })}
    </Stack>
  );
}

export function MessageReader({ message, loading, error, onRetry, onBack, showBack, can = {}, busy = false, dock = false, topRow = true, fit = true, onToggleRead, onToggleFlag, onMove, onMoveTo, onNotJunk, onReply, onReplyAll, onForward, onEdit, imagesBusy = false, onShowImages, onAlwaysImages, onNotice, onUnsubscribe, unsubscribeBusy = false, focusTitle = false, thread = null, self, onShowLetter, letterBusy = false }) {
  const a = useAirmail();
  const actions = { message, can, busy, onToggleRead, onToggleFlag, onMove, onMoveTo, onNotJunk, onReply, onReplyAll, onForward, onEdit };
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
  // One HTML letter over the whole screen (R6). Another letter is not it.
  const [full, setFull] = React.useState(false);
  const fullOf = message && !loading ? `${message.folder}/${message.uid}` : null;
  React.useEffect(() => { setFull(false); }, [fullOf]);
  React.useEffect(() => { setAllTo(false); }, [shownUid]);
  const manyTo = message ? (message.to?.length || 0) + (message.cc?.length || 0) > RECIPIENTS_SHOWN : false;
  // A conversation (READING_SPEC R2): one letter is open, the rest are folded
  // to a line each, the earlier ones above it and the later ones below. One at
  // a time, because a letter's frame cannot be measured from outside its
  // sandbox: the open one gets the pane, as a single letter always has.
  const letters = thread?.messages?.length > 1 ? thread.messages : [];
  const openAt = message ? letters.findIndex((l) => l.uid === message.uid && (!message.folder || l.folder === message.folder)) : -1;
  const earlier = openAt >= 0 ? letters.slice(0, openAt) : [];
  const later = openAt >= 0 ? letters.slice(openAt + 1) : [];
  // Opening another letter of the conversation brings its heading to the top.
  const letterTop = React.useRef(null);
  const shownFolder = message && !loading ? message.folder : null;
  const firstShown = React.useRef(true);
  React.useEffect(() => {
    if (shownUid == null) { firstShown.current = true; return; }
    if (letters.length > 1 && !(firstShown.current && earlier.length === 0)) letterTop.current?.scrollIntoView?.({ block: 'start' });
    firstShown.current = false;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownUid, shownFolder]);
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
      <Box ref={scrollBox} tabIndex={0} role="region" aria-label="Letter" sx={{ flex: 1, minHeight: 0, overflowY: 'auto', overscrollBehavior: 'contain', '&:focus-visible': { outline: `2px solid ${a.accent}`, outlineOffset: -2 }, px: { xs: '16px', md: '32px' }, pt: { xs: '16px', md: '24px' }, pb: '16px' }}>
        {loading && <Box sx={{ p: '24px', display: 'grid', placeItems: 'center' }}><CircularProgress size={24} aria-label="Loading" /></Box>}
        {error && !loading && <GeekErrorState title="Could not open this message." description={error} onRetry={onRetry} />}
        {message && !loading && (
          <Box sx={{ maxWidth: 820, mx: 'auto', ...riseIn }}>
            <Typography component="h1" ref={title} tabIndex={-1} sx={{ '&:focus': { outline: 'none' }, fontFamily: SERIF, fontWeight: 700, fontSize: { xs: '1.375rem', md: '1.625rem' }, lineHeight: 1.25, letterSpacing: '-0.01em', wordBreak: 'break-word', mb: '16px' }}>
              {message.subject || '(no subject)'}
            </Typography>
            {earlier.length > 0 && <FoldedLetters letters={earlier} self={self} busy={letterBusy} onShow={onShowLetter} sx={{ mb: '16px' }} />}
            <Stack ref={letterTop} direction="row" alignItems="flex-start" sx={{ gap: '12px', mb: '16px', scrollMarginTop: '8px' }}>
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
                {/* The list's own way off it (DAILY_USE_SPEC D3). Nothing happens without this tap. */}
                {message.unsubscribe && onUnsubscribe && (
                  <Button size="small" onClick={onUnsubscribe} disabled={unsubscribeBusy} sx={{ minHeight: 44, my: '-8px', ml: '-8px', px: '8px', fontSize: '0.8125rem' }}>
                    Unsubscribe
                  </Button>
                )}
              </Box>
              {message.html && (
                <Tooltip title="Full screen" describeChild>
                  <IconButton onClick={() => setFull(true)} aria-label="Full screen" sx={{ ...TAP, color: a.ink2, mt: '-8px', mr: '-8px', flexShrink: 0 }}><OpenInFullIcon fontSize="small" /></IconButton>
                </Tooltip>
              )}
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
            {/* The invite's own nameless calendar part is the card below, not a file to keep (D4). A named .ics stays. */}
            <Attachments folder={message.folder} uid={message.uid} onError={onNotice}
              files={message.invite ? (message.attachments || []).filter((f) => f.filename || !/^text\/calendar/i.test(f.contentType || '')) : message.attachments} />
            <Box sx={{ borderTop: `1px solid ${a.rule}`, pt: '16px' }}>
              <InviteCard invite={message.invite} />
              <MessageBody html={message.html} text={message.text} height={fit && paneHeight ? Math.max(200, paneHeight - FRAME_GAP) : undefined} />
            </Box>
            {later.length > 0 && <FoldedLetters letters={later} self={self} busy={letterBusy} onShow={onShowLetter} sx={{ mt: '16px' }} />}
          </Box>
        )}
      </Box>
      {message?.html && !loading && <LetterFullScreen open={full} onClose={() => setFull(false)} subject={message.subject} html={message.html} />}
      {dock && message && <ReaderDock actions={actions} />}
    </Box>
  );
}
