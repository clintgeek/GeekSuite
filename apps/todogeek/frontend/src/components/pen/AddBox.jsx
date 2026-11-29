/**
 * AddBox — type, press Enter, done (DOCS/SIMPLE_PLAN.md § "The add box",
 * Identity item 7).
 *
 * The parse preview is the sentence itself: as you type, the parts the parser
 * understood are underlined in place — dates and times in red, #tags and the
 * other modifiers in grey — and a !priority raises the red mark in the box's
 * margin, where it will sit on the row (one flag: `!high` or a leading `!`). Anything that does not parse stays
 * plain, so a typo reads as a typo. The grammar is the existing one
 * (utils/parseTaskInput.js) plus plain-word dates.
 *
 * How the underline works: the real <input> paints its text transparent (the
 * caret stays visible) and an aria-hidden copy of the same string, in the same
 * font at the same offset, sits behind it with the understood spans styled.
 *
 * For a screen reader the same information is a sentence
 * (`describeParse`) on `aria-describedby`, and a polite live region says what
 * was added after Enter.
 *
 * Enter adds and keeps focus in the box, so the next task can follow.
 *
 * ## Two lines, a preview (plan 3.17)
 * The box is a one-line field that grows to two (the first real use is a
 * sentence with a date, a tag and a priority on a 390px phone, which used to
 * scroll sideways and crop what you were typing). It is a <textarea> so it can
 * wrap; Enter still adds (Shift+Enter does nothing special: there are no line
 * breaks in a task, a pasted one becomes a space). Under the box one grey line
 * says what was understood — "tomorrow at 2pm · #work · high" — so the
 * underline is not the only place to look.
 *
 * ## A tag filter (plan 1.15)
 * With a pinned tag on, the add box shows "Will be tagged #work ×": the new task
 * gets the tag (PenContext `pendingTag`) so it does not vanish from the filtered
 * list; × takes it off for the next add.
 *
 * ## While it saves (plan 1.14)
 * The box is cleared after the round trip only if the line is still the one
 * that was sent: whatever you typed while the request was out stays.
 *
 * PRIVATE (2026-10-01): the eye-slash "Private" tick box beside the line and
 * the typed `(private)` token are the same thing — the line is the only state.
 * Ticking appends the token; unticking takes every copy out; typing or
 * deleting it ticks or unticks the box. The token is underlined like the other
 * modifiers, and the ticked box is drawn in ink: that is the mark.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Box, ButtonBase, IconButton, InputBase, Tooltip } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import { EyeOff, HelpCircle } from 'lucide-react';
import { slashFocusProps } from '@geeksuite/ui';
import { penOf } from '../../theme/pen';
import { srOnly } from './penMarks';
import { parseTaskInputDetailed } from '../../utils/parseTaskInput';
import { describeParse, segmentLine, setPrivateToken, spokenDate, toCreateInput } from '../../utils/quickAdd';
import { previewLine } from './addPreview';
import { localDateString } from '@geeksuite/utils';


const FONT = { fontSize: '1.125rem', lineHeight: '28px', fontWeight: 450, letterSpacing: 'normal' };
// The field is 44px tall with one line (8px above and below a 28px line).
const PAD_Y = 8;

export default function AddBox({ onAdd, onHelp, autoFocus = false, now, pendingTag = null, onDismissTag }) {
  const theme = useTheme();
  const p = penOf(theme);
  const inputRef = useRef(null);
  const overlayRef = useRef(null);
  const [value, setValue] = useState('');
  const [announce, setAnnounce] = useState('');
  const [busy, setBusy] = useState(false);
  const describeId = useId();
  const clock = useMemo(() => now || new Date(), [now]);

  const parsed = useMemo(() => (value.trim() ? parseTaskInputDetailed(value, { now: clock }) : null), [value, clock]);
  const segments = useMemo(() => (parsed ? segmentLine(value, parsed.spans) : []), [parsed, value]);
  const summary = describeParse(parsed, clock);
  const isPrivate = Boolean(parsed?.private);

  const togglePrivate = () => {
    const next = setPrivateToken(value, !isPrivate);
    setValue(next);
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      try { el.setSelectionRange(next.length, next.length); } catch { /* not a text input */ }
    });
  };

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus();
  }, [autoFocus]);

  const syncScroll = useCallback(() => {
    const el = inputRef.current;
    if (el && overlayRef.current) overlayRef.current.style.transform = `translateY(${-el.scrollTop}px)`;
  }, []);
  useEffect(() => { syncScroll(); }, [value, syncScroll]);

  const submit = async (e) => {
    e.preventDefault();
    if (busy || !value.trim()) return;
    const detail = parseTaskInputDetailed(value.trim(), { now: new Date() });
    // No date typed means no date: the task sits on Today and never goes late.
    const { input, noteGeekNote } = toCreateInput(detail, { today: new Date(), undated: true });
    if (!input) {
      setAnnounce('Nothing to add: type some words for the task.');
      return;
    }
    const due = input.dueDate == null ? null
      : typeof input.dueDate === 'string' ? input.dueDate : localDateString(new Date(input.dueDate));
    // Said even for today (3.22): with the keyboard up the new row is off
    // screen, and "nothing happened" is the worst thing a box can say. A task
    // with no date is on Today's list too.
    const where = due && due !== localDateString(new Date()) ? spokenDate(detail, new Date()) : 'today';
    setBusy(true);
    const sent = value;
    const created = await onAdd?.(input, { noteGeekNote, where });
    setBusy(false);
    if (created === null || created === false) {
      inputRef.current?.focus();
      return;
    }
    // Only the line that was sent is cleared: words typed during the round trip stay.
    setValue((cur) => (cur === sent ? '' : cur));
    // A private task's words are not repeated, even to the live region.
    setAnnounce(`Added${input.private ? ' a private task' : `: ${input.content}`}${where && where !== 'today' ? `, for ${where}` : ''}.`);
    inputRef.current?.focus();
  };

  const underline = (kind) => {
    if (!kind) return null;
    const red = kind === 'date';
    return {
      textDecorationLine: 'underline',
      textDecorationColor: red ? p.red : p.grey,
      textDecorationThickness: red ? '2px' : '1.5px',
      textUnderlineOffset: '5px',
      color: red ? p.red : p.ink,
    };
  };

  const kindGlyph = parsed && (parsed.signifier === '@' || parsed.signifier === '-') ? parsed.signifier : null;

  const preview = previewLine(parsed, clock);
  const showPendingTag = Boolean(pendingTag) && !(parsed?.tags || []).includes(pendingTag);

  return (
    <Box>
    <Box
      component="form"
      onSubmit={submit}
      aria-label="Add a task"
      sx={{
        position: 'relative',
        display: 'flex',
        alignItems: 'flex-start',
        gap: 1,
        pl: 5,
        pr: 1,
        py: '4px',
        minHeight: 56,
        backgroundColor: p.surface,
        border: `1.5px solid ${p.ink}`,
        borderRadius: '4px',
      }}
    >
      {/* The margin: the priority mark and the kind glyph, as they will sit on the row. */}
      {parsed?.priority === 1 && (
        <Box
          aria-hidden
          data-add-priority="1"
          sx={{ position: 'absolute', left: 6, width: 4, borderRadius: '2px', top: 12, bottom: 12, backgroundColor: p.red }}
        />
      )}
      {kindGlyph && (
        <Box aria-hidden sx={{ position: 'absolute', left: 13, top: 14, fontWeight: 600, fontSize: '0.9375rem', color: p.grey }}>
          {kindGlyph}
        </Box>
      )}

      <Box sx={{ position: 'relative', flex: 1, minWidth: 0, overflow: 'hidden' }}>
        {value && (
          <Box aria-hidden sx={{ position: 'absolute', left: 0, right: 0, top: `${PAD_Y}px`, bottom: 0, pointerEvents: 'none', overflow: 'hidden' }}>
            <Box
              ref={overlayRef}
              component="span"
              data-add-overlay
              sx={{ ...FONT, display: 'block', whiteSpace: 'pre-wrap', overflowWrap: 'break-word', color: p.ink }}
            >
              {segments.map((seg, i) => (
                <Box key={i} component="span" data-kind={seg.kind || undefined} sx={underline(seg.kind)}>
                  {seg.text}
                </Box>
              ))}
            </Box>
          </Box>
        )}
        <InputBase
          inputRef={inputRef}
          value={value}
          multiline
          minRows={1}
          maxRows={2}
          onChange={(e) => setValue(e.target.value.replace(/\s*\n+\s*/g, ' '))}
          onScroll={syncScroll}
          onKeyDown={(e) => {
            // Enter adds (a task has no line breaks); Escape leaves the box,
            // so the list keys (j k x t d e) work.
            if (e.key === 'Enter' && !e.nativeEvent?.isComposing) { submit(e); return; }
            if (e.key === 'Escape' && !value) inputRef.current?.blur();
          }}
          onSelect={syncScroll}
          // Short on purpose: the long example wrapped and made the empty box two
          // lines tall on a phone (UX review 2026-11-29 §2). The examples are in Help.
          placeholder="Add a task"
          fullWidth
          sx={{
            ...FONT,
            minHeight: 44,
            alignItems: 'flex-start',
            py: `${PAD_Y}px`,
            '& textarea': {
              p: 0,
              ...FONT,
              overflowWrap: 'break-word',
              color: value ? 'transparent' : p.ink,
              caretColor: p.ink,
              '&::placeholder': { color: p.muted, opacity: 1 },
            },
          }}
          inputProps={{
            'aria-label': 'New task',
            'aria-describedby': describeId,
            enterKeyHint: 'enter',
            autoComplete: 'off',
            autoCapitalize: 'sentences',
            'data-quickadd': true,
            ...slashFocusProps(30, { select: false }),
          }}
        />
      </Box>
      <Tooltip title="Private: hidden until you tap it" enterDelay={400}>
        <ButtonBase
          role="checkbox"
          aria-checked={isPrivate}
          aria-label="Private"
          onClick={togglePrivate}
          data-add-private={isPrivate ? 'true' : undefined}
          sx={{
            minWidth: 44, height: 44, px: 2, gap: 1, flexShrink: 0, borderRadius: '4px',
            fontSize: '0.8125rem', fontWeight: 600,
            color: isPrivate ? p.paper : p.grey,
            backgroundColor: isPrivate ? p.ink : 'transparent',
            '&:hover': { color: isPrivate ? p.paper : p.ink },
            '&.Mui-focusVisible': { outline: `2px solid ${p.ink}`, outlineOffset: 2 },
          }}
        >
          <EyeOff size={18} strokeWidth={1.75} aria-hidden />
          {/* Labelled on every width: an unlabelled eye-slash on a phone said nothing. */}
          <Box component="span" aria-hidden>Private</Box>
        </ButtonBase>
      </Tooltip>
      <IconButton aria-label="How to write a task" onClick={onHelp} sx={{ width: 44, height: 44, color: p.grey }}>
        <HelpCircle size={20} strokeWidth={1.75} />
      </IconButton>

      <Box id={describeId} sx={srOnly}>{summary}</Box>
      <Box role="status" aria-live="polite" sx={srOnly}>{announce}</Box>
    </Box>
    {/* What it understood, in words (the underline is the other half). */}
    {/* Under a tag filter the new task gets the filter's tag (1.15); say so, and let it be taken off. */}
    {/* One line under the box, not two (UX review 2026-11-18 #1): the tag a
        filter will add, as a 44px-tall target whose ink is a slim tag, with
        what was understood beside it. Without a tag, the preview as before. */}
    {showPendingTag ? (
      <Box data-add-tag-line sx={{ display: 'flex', alignItems: 'center', columnGap: 2, minHeight: 44, fontSize: '0.8125rem', color: p.grey }}>
        <span>Will be tagged</span>
        <ButtonBase
          onClick={onDismissTag}
          data-pending-tag={pendingTag}
          aria-label={`Tagged #${pendingTag}. Remove`}
          sx={{ minHeight: 44, px: 1, flexShrink: 0, borderRadius: '4px', color: p.ink, fontWeight: 600, fontSize: '0.8125rem', '&.Mui-focusVisible': { outline: `2px solid ${p.ink}`, outlineOffset: -2 } }}
        >
          <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 1, px: 2, height: 26, borderRadius: '13px', border: `1px solid ${p.ink}` }}>
            #{pendingTag}<span aria-hidden>×</span>
          </Box>
        </ButtonBase>
        {preview && (
          <Box aria-hidden data-add-preview sx={{ minWidth: 0, flex: 1, lineHeight: '16px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {preview}
          </Box>
        )}
      </Box>
    ) : preview && (
      <Box aria-hidden data-add-preview sx={{ pt: 1, pl: 1, fontSize: '0.8125rem', lineHeight: '16px', color: p.grey }}>
        {preview}
      </Box>
    )}
    </Box>
  );
}
