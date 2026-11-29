/**
 * PenRow — one task, Red Pen style (DOCS/SIMPLE_PLAN.md § "A task row",
 * Identity items 3–6).
 *
 *   [margin]  [□]  words #tag #tag                       9am
 *
 * - The margin carries one proofreader's mark: a red bar on a task that is
 *   important (one flag since 2026-11-29: priority 1, or the old `!` kind).
 *   The old Medium / Low bars and the `?` `>` `<` glyphs are no longer drawn.
 *   A plain task shows nothing there.
 * - Notes (`-`) and events (`@`) are written down, not ticked (D4): the
 *   checkbox's place holds their glyph instead, and nothing can mark them done.
 * - The square is the checkbox. Ticking it fills it in neutral ink (D7: done is
 *   not an alarm) and the red strike is drawn through the words (penMarks.js)
 *   while the row settles; the words then grey.
 * - Right-hand side: the time, "tomorrow", a weekday — grey — or, when it is
 *   late, red words ("2 days late"). A time that has passed today says
 *   "9am · passed" in the same grey (2026-11-29: it was bold red, and by
 *   afternoon most of the list was red). A ↻ marks a repeat, a bell a time
 *   that will buzz on this device.
 * - Tapping the words opens the inline editor below the row.
 * - Any device that has a hover-capable pointer (`any-hover`, so a tablet with
 *   a trackpad counts): done / tomorrow / pick-a-date buttons appear on hover
 *   or keyboard focus, and take the time's place while they show. Touch:
 *   swipe right for done, left for tomorrow, a long swipe left to pick a date
 *   (hooks/useSwipe.js). A finished row has no left swipe.
 * - PRIVATE tasks (2026-10-01, context/PrivacyContext.jsx; masked on EVERY
 *   device since D5). The words, tags and note are NOT RENDERED until revealed: the row shows an
 *   eye-slash and an ink redaction bar, one button whose accessible name is
 *   "Private task, hidden. Activate to show." — nothing to select, copy, read
 *   aloud or catch in a screenshot. Click / Enter / Space reveals that task in
 *   place; the eye-slash before the words then hides it again. An open editor
 *   is revealed while open, and blurred while the window is away. The square,
 *   the priority mark, the kind glyph and the date stay, so the list still
 *   reads.
 */
import { memo, useEffect, useId, useRef } from 'react';
import { Reorder, useDragControls } from 'framer-motion';
import { Box, ButtonBase, IconButton, Tooltip, useMediaQuery } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import { ArrowRight, Bell, CalendarDays, Check, EyeOff, GripVertical, Repeat } from 'lucide-react';
import { useReducedMotion } from '@geeksuite/ui';
import { penOf } from '../../theme/pen';
import { STRIKE_MS, TICK_PATH, redactionWidth, srOnly, strikeImage } from './penMarks';
import useSwipe from '../../hooks/useSwipe';
import { isCheckable } from './penKinds';
import { isDone, isImportant, whenLabel } from '../../utils/penViews';
import { dueDayStart, hasDueTime } from '../../utils/dueDate';
import { describeRepeat } from '../../utils/repeats';
import { isRepeating } from './editorForm';
import { HIDDEN_LABEL, PRIVATE_LABEL, usePrivacy } from '../../context/PrivacyContext';

const KIND = {
  '@': 'Event',
  '-': 'Note',
};

/** "9am" / "2:30pm" at the end of a row's date text: it names a time of day. */
const ENDS_IN_CLOCK = /\d(am|pm)$/;

/** An open task timed earlier today: its time has passed. */
export function timePassed(task, when, now) {
  if (!task?.dueDate || isDone(task) || when?.late || !ENDS_IN_CLOCK.test(when?.text || '')) return false;
  const due = new Date(task.dueDate);
  const at = now instanceof Date ? now : new Date();
  return !Number.isNaN(due.getTime()) && due.getTime() < at.getTime() && localDay(due) === localDay(at);
}
/**
 * Does a swipe's word fit in the strip the row has uncovered? A safe
 * over-estimate of 15px bold Inter Tight (9px a character) plus the strip's
 * 12px padding each side. Short of it, the icon alone; `revealParts` adds the
 * icon and its gap before it shows both.
 */
export const REVEAL_CHAR_PX = 9;
export const REVEAL_PAD_PX = 24;            // the strip's 12px padding, each side
export const REVEAL_ICON_PX = 20 + 8;       // the icon and its gap
export function revealFits(label, dx) {
  return Math.abs(dx) >= String(label || '').length * REVEAL_CHAR_PX + REVEAL_PAD_PX;
}
/** Icon alone while the word does not fit, the word alone once it does, both once there is room. */
export function revealParts(label, dx) {
  const word = revealFits(label, dx);
  const both = Math.abs(dx) >= String(label || '').length * REVEAL_CHAR_PX + REVEAL_PAD_PX + REVEAL_ICON_PX;
  return { word, icon: !word || both };
}
const localDay = (d) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;


export function PenCheckbox({ checked, label, onClick, motion = true }) {
  const theme = useTheme();
  const p = penOf(theme);
  return (
    <ButtonBase
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      onClick={onClick}
      sx={{
        width: 44, height: 44, flexShrink: 0, borderRadius: '4px',
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
        '&.Mui-focusVisible': { outline: `2px solid ${p.ink}`, outlineOffset: -4 },
      }}
    >
      <Box
        component="span"
        aria-hidden
        sx={{
          width: 20, height: 20, borderRadius: '2px', display: 'block',
          // D7: done is neutral ink, never the red of "high" and "late".
          border: `1.5px solid ${checked ? p.grey : p.box}`,
          backgroundColor: checked ? p.grey : 'transparent',
          transition: motion ? 'background-color 120ms ease, border-color 120ms ease' : 'none',
        }}
      >
        <Box component="svg" viewBox="0 0 20 20" width={17} height={17} sx={{ display: 'block', m: '0.5px' }}>
          <path
            d={TICK_PATH}
            fill="none"
            stroke={p.paper}
            strokeWidth="2.25"
            strokeLinecap="round"
            strokeLinejoin="round"
            style={{ opacity: checked ? 1 : 0, transition: motion ? `opacity 80ms ease ${checked ? 60 : 0}ms` : 'none' }}
          />
        </Box>
      </Box>
    </ButtonBase>
  );
}

/** The one margin mark: a red bar on a task that is important. */
function PriorityMark({ important, p }) {
  if (!important) return null;
  return (
    <Box
      aria-hidden
      data-priority-mark="1"
      sx={{ position: 'absolute', left: 2, width: 4, borderRadius: '2px', top: 10, bottom: 10, backgroundColor: p.red }}
    />
  );
}

/**
 * The repeat mark (2026-11-29, UX review §3): a small grey ↻ beside the date
 * of a task that repeats, named for a screen reader ("Repeats every
 * weekday"). Nothing on a row used to say a task repeats.
 */
export function repeatName(task) {
  const words = describeRepeat(task?.recurrenceRule, dueDayStart(task));
  return words ? `Repeats ${words}` : 'Repeats';
}
function RepeatMark({ task, p, sx }) {
  return (
    <Box
      component="span"
      role="img"
      aria-label={repeatName(task)}
      data-repeat-mark
      sx={{ display: 'inline-flex', verticalAlign: '-2px', color: p.grey, ...sx }}
    >
      <Repeat size={14} strokeWidth={2} aria-hidden />
    </Box>
  );
}

/**
 * The bell (2026-11-29, UX review §4): beside the time of an open, timed
 * task when THIS device has reminders on — so a row says whether it will
 * buzz. Not on a late row (its time is not shown, and it will not remind
 * again unless it repeats).
 */
function BellMark({ p, sx }) {
  return (
    <Box component="span" role="img" aria-label="Reminder" data-bell-mark sx={{ display: 'inline-flex', verticalAlign: '-2px', color: p.grey, ...sx }}>
      <Bell size={13} strokeWidth={2} aria-hidden />
    </Box>
  );
}

/** A finger must rest this long on the grip before it drags (a scroll moves sooner). */
export const HOLD_MS = 200;
const HOLD_SLOP = 8;

/**
 * The grip. Mouse: drags at once. Touch / pen: HOLD_MS still first — moving
 * more than HOLD_SLOP before then is a scroll and the grip lets it go. Once
 * armed, the grip's non-passive `touchmove` stops the page scrolling under
 * the drag. ↑ / ↓ (with or without Alt) move the task one place.
 */
function DragHandle({ label, controls, onMove, p }) {
  const ref = useRef(null);
  const hold = useRef(null);

  const clear = () => {
    if (hold.current?.timer) clearTimeout(hold.current.timer);
    hold.current = null;
  };

  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const block = (e) => { if (hold.current?.armed && e.cancelable) e.preventDefault(); };
    el.addEventListener('touchmove', block, { passive: false });
    return () => { el.removeEventListener('touchmove', block); clear(); };
  }, []);

  const onPointerDown = (e) => {
    e.stopPropagation(); // the row's swipe must not start under the grip
    if (e.button > 0) return;
    if (e.pointerType === 'mouse') {
      e.preventDefault();
      controls.start(e);
      return;
    }
    clear();
    const origin = e.nativeEvent;
    hold.current = {
      x: e.clientX,
      y: e.clientY,
      armed: false,
      timer: setTimeout(() => {
        if (!hold.current) return;
        hold.current.armed = true;
        hold.current.timer = null;
        controls.start(origin);
      }, HOLD_MS),
    };
  };

  const onPointerMove = (e) => {
    const h = hold.current;
    if (h && !h.armed && Math.hypot(e.clientX - h.x, e.clientY - h.y) > HOLD_SLOP) clear();
  };

  const onKeyDown = (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
    const delta = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
    if (!delta) return;
    e.preventDefault();
    e.stopPropagation(); // not the page's Alt+arrow as well
    onMove?.(delta);
  };

  return (
    <ButtonBase
      ref={ref}
      aria-label={label}
      data-drag-handle
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={clear}
      onPointerCancel={clear}
      onKeyDown={onKeyDown}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
      sx={{
        width: 44, height: 44, flexShrink: 0, borderRadius: '4px', order: 3,
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
        color: p.box, cursor: 'grab', touchAction: 'pan-y',
        userSelect: 'none', WebkitUserSelect: 'none', WebkitTouchCallout: 'none',
        '&:active': { cursor: 'grabbing' },
        '@media (any-hover: hover)': { '&:hover': { color: p.ink } },
        '&.Mui-focusVisible': { outline: `2px solid ${p.ink}`, outlineOffset: -4, color: p.ink },
      }}
    >
      <GripVertical size={18} strokeWidth={1.75} aria-hidden />
    </ButtonBase>
  );
}

const HoverAction = ({ label, onClick, children }) => (
  <Tooltip title={label} enterDelay={400}>
    <IconButton aria-label={label} onClick={onClick} sx={{ width: 40, height: 40, color: 'text.secondary', '&:hover': { color: 'text.primary' } }}>
      {children}
    </IconButton>
  </Tooltip>
);

function PenRow({
  task,
  now,
  context = 'list',
  crossed = false,
  focused = false,
  expanded = false,
  editor = null,
  onToggleExpand,
  onDone,
  onTomorrow,
  onPickDate,
  showTags = true,
  sortable = false,
  sortMotion = false,
  onMove,
  onDragEnd,
  inlineWhen = false,
  controlsId,
  remindOn = false,
}) {
  const theme = useTheme();
  const p = penOf(theme);
  // ANY hover-capable pointer, not the primary one: a tablet with a trackpad
  // has a finger as its primary pointer and still needs the row's buttons.
  const canHover = useMediaQuery('(any-hover: hover) and (any-pointer: fine)');
  const reducedMotion = useReducedMotion();
  const motion = !reducedMotion;
  const editorId = useId();
  const id = String(task.id ?? task._id);
  const done = crossed || isDone(task);
  const cancelled = task.status === 'cancelled';
  const when = context === 'done' ? { text: cancelled ? 'cancelled' : '' } : whenLabel(task, now, context);
  const kind = KIND[task.signifier];
  const checkable = isCheckable(task);
  const passed = timePassed(task, when, now);
  // A finished row is history: no repeat mark on Done.
  const repeats = context !== 'done' && isRepeating(task);
  const bell = remindOn && context !== 'done' && !isDone(task) && !when.late && hasDueTime(task) && Boolean(when.text);
  const privacy = usePrivacy();
  const isPrivate = task.private === true;
  const revealed = isPrivate && privacy.isRevealed(id);
  // Hidden: a private task, on a desktop, not revealed, its editor not open.
  const hidden = isPrivate && privacy.hides && !revealed && !expanded;
  const name = hidden ? PRIVATE_LABEL : task.content;
  const wordsButtonSx = {
    flex: 1, minWidth: 0, minHeight: 44, py: 2.5, pl: 1, pr: 2,
    display: 'block', textAlign: 'left', borderRadius: '4px',
    '&.Mui-focusVisible': { outline: `2px solid ${p.ink}`, outlineOffset: -2 },
  };
  // Swipe works on any touch, whatever else the device has (a mouse drag is
  // ignored by the hook). A note or event cannot be ticked; a finished row
  // cannot be moved, so it has no left swipe (it used to promise "Tomorrow"
  // and do nothing).
  const swipe = useSwipe({
    enabled: !expanded,
    right: checkable,
    left: !isDone(task),
    onDone: () => onDone?.(task),
    onTomorrow: () => onTomorrow?.(task),
    onPick: () => onPickDate?.(task),
  });

  const dragControls = useDragControls();
  const canDrag = sortable && !crossed && !expanded && !isDone(task);
  // A Reorder.Item only inside Today's Reorder.Group; an ordinary <li> everywhere else.
  const sortProps = sortable ? {
    value: id,
    dragListener: false,
    dragControls,
    layout: 'position',
    transition: { duration: sortMotion && motion ? 0.15 : 0 },
    // Lifted while held, no scale — the strike stays the app's one flourish.
    // The lift is an ink ring on a raised ground, so it reads in the dark too
    // (a black shadow does not), and the ring is the drop line: the row is
    // always in the slot it will land in.
    whileDrag: {
      boxShadow: `0 0 0 2px ${p.ink}, 0 8px 22px rgba(0,0,0,${theme.palette.mode === 'dark' ? 0.55 : 0.2})`,
      backgroundColor: p.surface,
      zIndex: 2,
    },
    onDragEnd: () => onDragEnd?.(task),
  } : {};

  const pending = swipe.pending;
  const reveal = swipe.dx > 0 ? 'left' : swipe.dx < 0 ? 'right' : null;
  const revealLabel = swipe.dx > 0
    ? (isDone(task) ? 'Not done' : 'Done')
    : pending === 'pick' ? 'Pick a date' : 'Tomorrow';
  const RevealIcon = swipe.dx > 0 ? Check : pending === 'pick' ? CalendarDays : ArrowRight;
  const parts = revealParts(revealLabel, swipe.dx);
  // A tick under the thumb when the swipe will take (Android; iOS has no vibrate).
  useEffect(() => {
    if (pending && typeof navigator !== 'undefined') navigator.vibrate?.(10);
  }, [pending]);

  const rowSx = { listStyle: 'none', position: 'relative', borderBottom: `1px solid ${p.rule}` };
  const body = (
    <>
      {/* What a swipe will do, revealed behind the row as it moves. */}
      {reveal && (
        <Box
          aria-hidden
          data-swipe-reveal={reveal}
          sx={{
            position: 'absolute', inset: 0,
            // Done is neutral ink (D7); a move is the red pen.
            backgroundColor: reveal === 'left' ? p.grey : p.ink,
            color: p.paper,
            opacity: pending ? 1 : 0.55,
          }}
        >
          {/* Pinned inside the strip the row has uncovered, never behind the
              row: the word shows whole once it fits, the icon alone until
              then ("omorrow", UX review 2026-11-18 #8). */}
          <Box
            data-swipe-reveal-strip
            sx={{
              position: 'absolute', top: 0, bottom: 0,
              [reveal === 'left' ? 'left' : 'right']: 0,
              width: `${Math.abs(swipe.dx)}px`,
              overflow: 'hidden', whiteSpace: 'nowrap',
              display: 'flex', alignItems: 'center',
              justifyContent: reveal === 'left' ? 'flex-start' : 'flex-end',
              gap: 2, px: 3, fontWeight: 700, fontSize: '0.9375rem',
            }}
          >
            {reveal === 'right' && parts.word && revealLabel}
            {parts.icon && <RevealIcon size={20} strokeWidth={2} style={{ flexShrink: 0 }} />}
            {reveal === 'left' && parts.word && revealLabel}
          </Box>
        </Box>
      )}

      <Box
        {...swipe.handlers}
        sx={{
          position: 'relative',
          display: 'flex',
          flexWrap: { xs: 'wrap', sm: 'nowrap' },
          alignItems: 'flex-start',
          pl: { xs: 4, sm: 5 },
          pr: sortable ? 0 : 1,
          minHeight: 52,
          backgroundColor: focused || expanded ? p.fill : p.paper,
          boxShadow: focused ? `inset 2px 0 0 ${p.ink}` : 'none',
          transform: swipe.dx ? `translateX(${swipe.dx}px)` : 'none',
          transition: swipe.dragging || !motion ? 'none' : 'transform 160ms ease',
          touchAction: 'pan-y',
          '@media (any-hover: hover)': {
            '&:hover': { backgroundColor: p.fill },
            '&:hover [data-row-actions], &:focus-within [data-row-actions]': { opacity: 1 },
            // The buttons take the time's place while they show. Both switch
            // at once, no fade: a cross-fade left the icons half-drawn over a
            // half-gone "2pm" on the open row (UX review 2026-11-18 #6).
            '&:hover [data-row-when="column"], &:focus-within [data-row-when="column"]': { opacity: 0, visibility: 'hidden' },
          },
        }}
      >
        <PriorityMark important={isImportant(task)} p={p} />

        {checkable ? (
          <PenCheckbox
            checked={done && !cancelled}
            motion={motion}
            label={`${done ? 'Not done' : 'Done'}: ${name}`}
            onClick={() => onDone?.(task)}
          />
        ) : (
          // A note or an event: its glyph where the square would be (D4).
          <Box
            aria-hidden
            data-record-glyph={task.signifier}
            sx={{
              width: 44, height: 44, flexShrink: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
              fontSize: '1.125rem', fontWeight: 600, color: p.grey,
            }}
          >
            {task.signifier === '@' ? '@' : '–'}
          </Box>
        )}

        {hidden && (
          // The words are not in the DOM: only the mark and a bar.
          <ButtonBase
            onClick={() => privacy.reveal(id)}
            aria-label={HIDDEN_LABEL}
            data-private-hidden
            sx={{ ...wordsButtonSx, userSelect: 'none' }}
          >
            <Box component="span" aria-hidden sx={{ display: 'flex', alignItems: 'center', gap: 2, height: 26 }}>
              <EyeOff size={16} strokeWidth={1.75} color={p.grey} style={{ flexShrink: 0 }} />
              <Box
                component="span"
                data-redaction
                sx={{
                  display: 'block', width: redactionWidth(task.content), maxWidth: 'calc(100% - 24px)', height: 12,
                  borderRadius: '2px', backgroundColor: done ? p.muted : p.ink, opacity: done ? 0.5 : 0.85,
                }}
              />
            </Box>
          </ButtonBase>
        )}

        {isPrivate && privacy.hides && !hidden && !expanded && (
          <Tooltip title="Hide" enterDelay={400}>
            <IconButton
              aria-label="Hide private task"
              onClick={() => privacy.hide(id)}
              data-private-hide
              sx={{ width: 40, height: 40, mt: 0.75, mr: -1, flexShrink: 0, color: p.grey, '&:hover': { color: p.ink } }}
            >
              <EyeOff size={16} strokeWidth={1.75} />
            </IconButton>
          </Tooltip>
        )}

        {!hidden && (
        <ButtonBase
          onClick={() => onToggleExpand?.(task)}
          aria-expanded={expanded}
          // The editor this row opens: under it, or (two panes) the right pane.
          // Never an id that is not in the page (axe: aria-valid-attr-value).
          aria-controls={expanded ? (controlsId ?? (editor ? editorId : undefined)) : undefined}
          sx={wordsButtonSx}
        >
          <Box
            component="span"
            data-words
            sx={{
              fontSize: '1.0625rem', lineHeight: '26px', fontWeight: 450,
              color: done ? p.muted : p.ink,
              overflowWrap: 'anywhere',
              textDecorationLine: cancelled ? 'line-through' : 'none',
              textDecorationColor: p.muted,
              // The strike: a hand-drawn SVG stroke, revealed left to right.
              backgroundImage: crossed ? strikeImage(p.red) : 'none',
              backgroundRepeat: 'no-repeat',
              backgroundPosition: 'left center',
              backgroundSize: crossed ? '100% 100%' : '0% 100%',
              px: '3px',
              mx: '-3px',
              WebkitBoxDecorationBreak: 'clone',
              boxDecorationBreak: 'clone',
              transition: motion
                ? `background-size ${STRIKE_MS}ms cubic-bezier(.3,.6,.25,1), color 200ms ease ${STRIKE_MS}ms`
                : 'none',
            }}
          >
            {task.content}
          </Box>
          {isPrivate && <Box component="span" sx={srOnly}>, private</Box>}
          {kind && <Box component="span" sx={srOnly}>{`, ${kind.toLowerCase()}`}</Box>}
          {isImportant(task) ? <Box component="span" sx={srOnly}>, important</Box> : null}
          {showTags && task.tags?.length > 0 && (
            <Box component="span" sx={{ ml: 2, fontSize: '0.875rem', color: p.muted, whiteSpace: 'normal' }}>
              {task.tags.map((t) => `#${t}`).join(' ')}
            </Box>
          )}
          {/* Tablet: the date follows the words and tags on the same line, so
              a row reads as one thing (it sat ~500px away at the right edge,
              tablet baseline 01-today / 05-upcoming). */}
          {inlineWhen && when.text && (
            <Box
              component="span"
              data-row-when="inline"
              data-time-passed={passed ? 'true' : undefined}
              sx={{
                ml: 2, fontSize: '0.875rem', whiteSpace: 'nowrap',
                // A passed time is grey like any time (2026-11-29, §6): red is
                // for late and important, not for a daily routine at 2pm.
                color: when.late ? p.red : p.grey,
                fontWeight: when.late ? 600 : 400,
              }}
            >
              {repeats && <RepeatMark task={task} p={p} sx={{ mr: 1 }} />}
              {bell && <BellMark p={p} sx={{ mr: 1 }} />}
              {passed ? `${when.text} · passed` : when.text}
            </Box>
          )}
          {/* No date words to sit beside (today, untimed): the mark follows the words. */}
          {repeats && !when.text && <RepeatMark task={task} p={p} sx={{ ml: 2 }} />}
          {task.note && !expanded && (
            <Box component="span" sx={{ display: 'block', fontSize: '0.875rem', color: p.muted, mt: 0.5, overflowWrap: 'anywhere' }}>
              {task.note.split('\n')[0]}
            </Box>
          )}
        </ButtonBase>
        )}

        {sortable && (canDrag ? (
          <DragHandle
            label={`Move ${name}`}
            controls={dragControls}
            onMove={(delta) => onMove?.(task, delta)}
            p={p}
          />
        ) : (
          // Settling or open: the grip's room stays, so nothing shifts.
          <Box aria-hidden sx={{ width: 44, height: 44, flexShrink: 0, order: 3 }} />
        ))}

        {/* The date. On a phone it sits UNDER the words, so they keep the row's
            width (it used to take 80–120px from them); from `sm` it is the
            right-hand column. It is last in the DOM and placed by `order`. */}
        {!inlineWhen && when.text && (
          <Box
            data-row-when="column"
            data-time-passed={passed ? 'true' : undefined}
            sx={{
              flexShrink: 0,
              order: { xs: 4, sm: 2 },
              flexBasis: { xs: '100%', sm: 'auto' },
              pl: { xs: '48px', sm: 0 },
              pt: { xs: 0, sm: 3.25 },
              pb: { xs: 2, sm: 0 },
              mt: { xs: '-6px', sm: 0 },
              pr: 1, fontSize: '0.875rem', lineHeight: '20px',
              whiteSpace: 'nowrap',
              // A passed time is grey; red is for late (2026-11-29, §6).
              color: when.late ? p.red : p.grey,
              fontWeight: when.late ? 600 : 400,
            }}
          >
            {repeats && <RepeatMark task={task} p={p} sx={{ mr: 1 }} />}
            {bell && <BellMark p={p} sx={{ mr: 1 }} />}
            {passed ? `${when.text} · passed` : when.text}
          </Box>
        )}

        {canHover && (
          <Box
            data-row-actions
            sx={{
              position: 'absolute', right: sortable ? 48 : 4, top: 6, display: 'flex', gap: 0.5,
              backgroundColor: p.fill, borderRadius: '4px', opacity: 0,
            }}
          >
            <HoverAction label={done ? 'Not done' : 'Done'} onClick={() => onDone?.(task)}><Check size={18} /></HoverAction>
            {!done && <HoverAction label="Tomorrow" onClick={() => onTomorrow?.(task)}><ArrowRight size={18} /></HoverAction>}
            {!done && <HoverAction label="Pick a date" onClick={() => onPickDate?.(task)}><CalendarDays size={18} /></HoverAction>}
          </Box>
        )}
      </Box>

      {expanded && editor && (
        <Box
          id={editorId}
          data-private-away={isPrivate && privacy.away ? 'true' : undefined}
          sx={{
            backgroundColor: p.fill, pl: { xs: 4, sm: 16 }, pr: { xs: 4, sm: 6 }, pb: 4,
            // A private task's open editor, while the window is away (a screen
            // share starting): blurred, not closed — the edit is kept.
            filter: isPrivate && privacy.away ? 'blur(10px)' : 'none',
          }}
        >
          {editor}
        </Box>
      )}
    </>
  );

  if (sortable) {
    // Reorder.Item is the <li> itself (inside Today's Reorder.Group, a <ul>);
    // the Pen styling sits on a Box just inside it.
    return (
      <Reorder.Item
        as="li"
        {...sortProps}
        data-row-id={id}
        data-crossed={crossed ? 'true' : undefined}
        style={{ listStyle: 'none', position: 'relative' }}
      >
        <Box sx={{ ...rowSx, listStyle: undefined }}>{body}</Box>
      </Reorder.Item>
    );
  }

  return (
    <Box component="li" data-row-id={id} data-crossed={crossed ? 'true' : undefined} sx={rowSx}>
      {body}
    </Box>
  );
}

export default memo(PenRow);
