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
 * With a tag filter on, the add box shows "Will be tagged #work ×": the new task
 * gets the tag (PenContext `pendingTag`) so it does not vanish from the filtered
 * list; × takes it off for the next add.
 *
 * ## Completing a tag (2026-12-05)
 * Type `#` and the tags you use are offered under the box, the most used
 * first; keep typing and they narrow (`#ro` finds `house/roof`). A tap puts
 * one in — the keyboard stays up — and on a desktop Tab takes the first.
 * Escape puts the offer away. `tagOptions` is the list (this list's tags,
 * then the suite's); the matching is `utils/tagComplete.js`.
 *
 * ## While it saves (plan 1.14)
 * The box is cleared after the round trip only if the line is still the one
 * that was sent: whatever you typed while the request was out stays.
 *
 * PRIVATE: typed as `(private)`, underlined like the other modifiers and said
 * in the grey line ("private"); the editor's Private tick box does the same
 * for a task already written. (2026-11-29, UX review §2: the eye-slash
 * "Private" tick box that sat beside the line — plan item 3.17 — is gone. It
 * took about 110px of a phone's add box, all day, for a rare need. Reverting
 * this unit brings it back.)
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Box, ButtonBase, IconButton, InputBase } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import { HelpCircle } from 'lucide-react';
import { slashFocusProps } from '@geeksuite/ui';
import { penOf } from '../../theme/pen';
import { srOnly } from './penMarks';
import { parseTaskInputDetailed } from '../../utils/parseTaskInput';
import { describeParse, segmentLine, spokenDate, toCreateInput } from '../../utils/quickAdd';
import { previewLine } from './addPreview';
import { applyTag, completeTags, tagTokenAt } from '../../utils/tagComplete';
import ReminderOffer, { useReminderOffer } from './ReminderOffer';
import { localDateString } from '@geeksuite/utils';


const FONT = { fontSize: '1.125rem', lineHeight: '28px', fontWeight: 450, letterSpacing: 'normal' };
// The field is 44px tall with one line (8px above and below a 28px line).
const PAD_Y = 8;

const NO_TAGS = [];

export default function AddBox({ onAdd, onHelp, autoFocus = false, now, pendingTag = null, onDismissTag, tagOptions = NO_TAGS }) {
  const theme = useTheme();
  const p = penOf(theme);
  const inputRef = useRef(null);
  const overlayRef = useRef(null);
  const [value, setValue] = useState('');
  const [announce, setAnnounce] = useState('');
  const [busy, setBusy] = useState(false);
  // Where the caret is, to know which `#tag` is being typed; `null` until the box is used.
  const [caret, setCaret] = useState(null);
  // Escape puts the offer away until the line changes.
  const [offerOff, setOfferOff] = useState(false);
  const caretNext = useRef(null);
  const describeId = useId();
  // 2026-11-29 (UX review §4): the first task added with a time, while this
  // device has reminders off, offers to turn them on — once (ReminderOffer).
  const [timedAdded, setTimedAdded] = useState(false);
  const reminderOffer = useReminderOffer();
  const clock = useMemo(() => now || new Date(), [now]);

  const parsed = useMemo(() => (value.trim() ? parseTaskInputDetailed(value, { now: clock }) : null), [value, clock]);
  const segments = useMemo(() => (parsed ? segmentLine(value, parsed.spans) : []), [parsed, value]);
  const summary = describeParse(parsed, clock);

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus();
  }, [autoFocus]);

  const syncScroll = useCallback(() => {
    const el = inputRef.current;
    if (el && overlayRef.current) overlayRef.current.style.transform = `translateY(${-el.scrollTop}px)`;
  }, []);
  useEffect(() => { syncScroll(); }, [value, syncScroll]);

  const token = useMemo(() => (caret == null ? null : tagTokenAt(value, caret)), [value, caret]);
  const offered = useMemo(
    () => (token && !offerOff ? completeTags(token.typed, tagOptions) : NO_TAGS),
    [token, offerOff, tagOptions],
  );
  const takeTag = (tag) => {
    if (!token) return;
    const next = applyTag(value, token, tag);
    caretNext.current = next.caret;
    setValue(next.value);
    setCaret(next.caret);
    inputRef.current?.focus();
  };
  // After a tag is put in, the caret goes after it (React leaves it at the end).
  useEffect(() => {
    if (caretNext.current == null) return;
    const at = caretNext.current;
    caretNext.current = null;
    inputRef.current?.setSelectionRange?.(at, at);
  }, [value]);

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
    if (detail.hasTime) setTimedAdded(true);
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
          onChange={(e) => {
            setValue(e.target.value.replace(/\s*\n+\s*/g, ' '));
            setCaret(e.target.selectionStart);
            setOfferOff(false);
          }}
          onScroll={syncScroll}
          onKeyDown={(e) => {
            // A tag is on offer: Tab takes the first, Escape puts the offer away.
            if (offered.length && e.key === 'Tab' && !e.shiftKey) { e.preventDefault(); takeTag(offered[0]); return; }
            if (offered.length && e.key === 'Escape') { e.preventDefault(); setOfferOff(true); return; }
            // Enter adds (a task has no line breaks); Escape leaves the box,
            // so the list keys (j k x t d e) work.
            if (e.key === 'Enter' && !e.nativeEvent?.isComposing) { submit(e); return; }
            if (e.key === 'Escape' && !value) inputRef.current?.blur();
          }}
          onSelect={(e) => { syncScroll(); setCaret(e.target.selectionStart); }}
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
    {offered.length > 0 ? (
      <Box
        data-tag-complete
        role="group"
        aria-label="Matching tags"
        sx={{ display: 'flex', flexWrap: 'nowrap', overflowX: 'auto', columnGap: 1, scrollbarWidth: 'none', '&::-webkit-scrollbar': { display: 'none' } }}
      >
        {offered.map((tag) => (
          <ButtonBase
            key={tag}
            // The box keeps focus, so a phone's keyboard stays up.
            onPointerDown={(e) => e.preventDefault()}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => takeTag(tag)}
            aria-label={`Use #${tag}`}
            sx={{ minHeight: 44, px: 0.5, flexShrink: 0, borderRadius: '4px', '&.Mui-focusVisible': { outline: `2px solid ${p.ink}`, outlineOffset: -2 } }}
          >
            <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', height: 28, px: 2.5, borderRadius: '14px', border: `1px solid ${p.rule}`, color: p.grey, fontSize: '0.875rem', fontWeight: 500, whiteSpace: 'nowrap' }}>
              #{tag}
            </Box>
          </ButtonBase>
        ))}
      </Box>
    ) : showPendingTag ? (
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
    {timedAdded && !preview && offered.length === 0 && <ReminderOffer offer={reminderOffer} sx={{ pl: 1 }} />}
    </Box>
  );
}
