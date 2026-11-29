/**
 * InlineEditor — a task's details, opened in place under its row. No dialog
 * (DOCS/SIMPLE_PLAN.md § "A task row").
 *
 * Text, date and time, tags, priority, Private, note. Private hides the
 * words until tapped (context/PrivacyContext.jsx). Date and time are the browser's
 * own inputs: on a phone they open the system pickers, and they cost no
 * bundle. A task with no date sits on Today until it is done; a date with no time is
 * date-only (UTC midnight), a date with a time is an instant — the same rule
 * the gateway and reminders use (utils/dueDate.js).
 *
 * ## Repeats, on every task (2026-11-29, UX review §3)
 * One "Repeats" menu under the date: Never · Every day · Weekdays · Every
 * week on <the task's weekday> · Every month on the <task's date> · Every few
 * days… / weeks… (which shows "every [N] days"). No RRULE text anywhere
 * (utils/repeats.js). A task with no date that is given a repeat starts
 * today: the Date field fills in. "Weekdays" on a Saturday or Sunday task
 * moves it to Monday, where the series starts. On a task that already
 * repeats, a change to the repeat is a change to the series: it saves for
 * every one, with no "this one or every one?" (one Save, and a line that
 * says so). An occurrence that has its own row (moved or edited alone)
 * shows no Repeats menu: its series is changed from another occurrence.
 *
 * ## Ruled paper (UX review 2026-11-18 #3)
 * The editor was the one stock-Material screen: outlined boxes with floating
 * labels (the first one clipped by the phone sheet's top edge, "Iask"), a
 * segmented priority control marked by a faint fill, and a centred dialog
 * asking about "this instance" with radios and Cancel/OK. Now every field is a
 * small grey label ABOVE a line of ink on a single hairline (2px ink while it
 * has focus), priority is ONE tick box, "Important", beside the red margin
 * bar the list draws for it (it was four levels until 2026-11-29),
 * and a repeating task with changes has two buttons where Save
 * was — "Save this one" and "Save every one" — one tap, no dialog. Leaving
 * such a task with changes (another row, the sheet dismissed) keeps it open
 * and says why above those two buttons.
 *
 * Only changed fields are sent.
 *
 * ## Leaving with changes (plan 1.13)
 * Tapping the row again, or another row, or ticking it, used to throw the form
 * away without a word. Now the host (hooks/usePenRows) asks the open editor
 * to `requestSave()` through `apiRef` first: it saves what changed, or — for a
 * repeating task — asks "this one or every one?" in the footer and stays
 * open, or — with the words emptied — refuses and stays open. Escape and
 * Cancel are the explicit "never mind" and still discard.
 *
 * ## Where it opens
 * `layout="inline"` (a desktop): in the list, under its row. `layout="sheet"`
 * (a phone or a narrow tablet): in a bottom sheet, Save in a footer that stays
 * above the keyboard (it used to open taller than the screen with Save off the
 * bottom). The keyboard opens by itself only with a fine pointer: on a touch
 * screen a tap on a row should not pop it.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Box, Button, ButtonBase, Checkbox, FormControlLabel, InputBase, MenuItem, Select,
  useMediaQuery,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import { EyeOff } from 'lucide-react';
import { useGeekToastClearance } from '@geeksuite/ui';
import { penOf } from '../../theme/pen';
import { addDays } from 'date-fns';
import { localDateString } from '@geeksuite/utils';
import { canChooseRepeat, changedFields, initialForm, isRepeating, parseTagText } from './editorForm';
import { repeatOptions } from '../../utils/repeats';
import ReminderOffer, { useReminderOffer } from './ReminderOffer';

/** The hairline under every field; 2px of ink while it has focus. */
const lineSx = (p) => ({
  width: '100%',
  fontSize: '1rem',
  color: p.ink,
  borderBottom: `1px solid ${p.rule}`,
  '&.Mui-focused': { borderBottomColor: p.ink, boxShadow: `inset 0 -1px 0 ${p.ink}` },
  '&.Mui-disabled': { color: p.faint, borderBottomStyle: 'dashed' },
  // The 2px ink line IS the focus mark here; the suite's outline would box it.
  '& input, & textarea': { py: 1.5, '&:focus-visible': { outline: 'none' } },
  // The input itself is the tap target: 44px tall, the line still one rule.
  '& input': { boxSizing: 'border-box', height: 'auto', minHeight: 44 },
  '& .MuiSelect-select': {
    boxSizing: 'border-box', minHeight: '44px !important', display: 'flex', alignItems: 'center', py: 0,
    '&:focus-visible, &:focus': { outline: 'none', backgroundColor: 'transparent' },
  },
  '& input::-webkit-calendar-picker-indicator': { cursor: 'pointer' },
});

/** A small grey label above its field: never floating, so never clipped. */
function PenField({ id, label, children, sx }) {
  const theme = useTheme();
  const p = penOf(theme);
  return (
    <Box sx={{ minWidth: 0, ...sx }}>
      <Box
        component="label"
        htmlFor={id}
        id={`${id}-label`}
        sx={{ display: 'block', fontSize: '0.8125rem', fontWeight: 600, color: p.grey, lineHeight: '18px' }}
      >
        {label}
      </Box>
      {children}
    </Box>
  );
}

/** The red margin bar an important task draws on its row, small, beside the word. */
function MarginMark({ p }) {
  return (
    <Box
      component="span"
      aria-hidden
      data-editor-mark="1"
      sx={{ display: 'inline-block', width: 4, height: 18, borderRadius: '2px', flexShrink: 0, backgroundColor: p.red }}
    />
  );
}

/**
 * Your tags, to tap instead of typing from memory (2026-11-29, UX review
 * §12): the pinned ones, then the most used, minus those already on the task.
 * A tap adds `#tag` to the field. 44px tall targets, slim grey pills.
 */
function TagPicks({ tags, current, onPick, p }) {
  const have = new Set(parseTagText(current));
  const left = (tags || []).filter((t) => !have.has(t));
  if (!left.length) return null;
  return (
    <Box data-tag-picks role="group" aria-label="Your tags" sx={{ display: 'flex', flexWrap: 'wrap', columnGap: 1, mt: 1 }}>
      {left.map((tag) => (
        <ButtonBase
          key={tag}
          onClick={() => onPick(tag)}
          aria-label={`Add #${tag}`}
          sx={{ minHeight: 44, px: 0.5, borderRadius: '4px', '&.Mui-focusVisible': { outline: `2px solid ${p.ink}`, outlineOffset: -2 } }}
        >
          <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', height: 28, px: 2.5, borderRadius: '14px', border: `1px solid ${p.rule}`, color: p.grey, fontSize: '0.875rem', fontWeight: 500 }}>
            #{tag}
          </Box>
        </ButtonBase>
      ))}
    </Box>
  );
}

export default function InlineEditor({ task, onSave, onCancel, onDelete, apiRef, layout = 'inline', tagSuggestions = [] }) {
  const theme = useTheme();
  const p = penOf(theme);
  const [form, setForm] = useState(() => initialForm(task));
  const [initialTime] = useState(() => initialForm(task).time);
  const [saving, setSaving] = useState(false);
  const [askScope, setAskScope] = useState(false);
  const repeating = isRepeating(task);
  const set = (field) => (e) => setForm((f) => ({ ...f, [field]: e.target.value }));
  const changes = useMemo(() => changedFields(task, form), [task, form]);
  const changed = Object.keys(changes).length > 0;
  const empty = !form.content.trim();
  const fine = useMediaQuery('(pointer: fine)');
  const sheet = layout === 'sheet';
  const footerRef = useRef(null);
  const thisOneRef = useRef(null);
  const uid = useId();
  // Toasts rise above the sheet's Save footer instead of covering it.
  useGeekToastClearance(footerRef, sheet);
  // A change to the repeat itself is a change to the series: it saves for
  // every one, without asking.
  const seriesEdit = repeating && 'recurrenceRule' in changes;
  // A repeating task with other changes: which ones to save is the Save button.
  const choosing = repeating && changed && !seriesEdit;
  const offerRepeat = canChooseRepeat(task);
  // A time given here, with reminders off on this device: offer them, once.
  const reminderOffer = useReminderOffer();
  const timeGiven = Boolean(form.time) && !initialTime;
  const repeatDay = form.date ? new Date(`${form.date}T12:00:00`) : new Date();

  /** The Repeats menu: a repeat needs a day to start on, and "weekdays" a weekday. */
  const chooseRepeat = (e) => {
    const repeat = e.target.value;
    setForm((f) => {
      let date = f.date;
      if (repeat !== 'none' && !date) date = localDateString(new Date());
      if (repeat === 'weekdays' && date) {
        const d = new Date(`${date}T12:00:00`);
        const skip = d.getDay() === 6 ? 2 : d.getDay() === 0 ? 1 : 0;
        if (skip) date = localDateString(addDays(d, skip));
      }
      return { ...f, repeat, date };
    });
  };
  // Fields back to what is saved: nothing is being asked any more, so a
  // later change does not find the question already standing.
  useEffect(() => { if (!changed) setAskScope(false); }, [changed]);

  const commit = async (scope = 'THIS_INSTANCE') => {
    setSaving(true);
    const ok = await onSave?.(changes, scope);
    setSaving(false);
    if (ok !== false) onCancel?.();
  };

  const ask = () => {
    setAskScope(true);
    // Said above the two buttons, and the first of them takes focus.
    if (typeof window !== 'undefined') window.requestAnimationFrame?.(() => thisOneRef.current?.focus?.());
  };

  const submit = (e) => {
    e?.preventDefault();
    if (empty) return;
    if (!changed) { onCancel?.(); return; }
    if (seriesEdit) { commit('ALL_INSTANCES'); return; }
    if (repeating) { ask(); return; }
    commit();
  };

  // The host's "leave with changes" question (see the header).
  useEffect(() => {
    if (!apiRef) return undefined;
    const api = {
      hasChanges: () => Object.keys(changes).length > 0,
      requestSave: () => {
        if (!Object.keys(changes).length) return 'clean';
        if (empty) return 'blocked';
        if (seriesEdit) { commit('ALL_INSTANCES'); return 'saved'; }
        if (repeating) { ask(); return 'asked'; }
        commit();
        return 'saved';
      },
    };
    apiRef.current = api;
    return () => { if (apiRef.current === api) apiRef.current = null; };
  });

  const onKeyDown = (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); onCancel?.(); return; }
    // With no Save button (a repeating task with changes) Enter in a line
    // asks which ones, as Save did; it never guesses.
    if (e.key === 'Enter' && choosing && e.target?.tagName === 'INPUT') { e.preventDefault(); ask(); }
  };

  const idBase = `edit-${String(task.id ?? task._id)}-${uid.replace(/:/g, '')}`;
  const ids = {
    task: `${idBase}-task`, date: `${idBase}-date`, time: `${idBase}-time`, tags: `${idBase}-tags`,
    note: `${idBase}-note`, repeat: `${idBase}-repeat`, every: `${idBase}-every`,
  };

  return (
    <Box
      component="form"
      onSubmit={submit}
      onKeyDown={onKeyDown}
      aria-label={`Edit ${task.content}`}
      data-pen-editor
      sx={{ display: 'grid', gap: 4, pt: sheet ? 2 : 1 }}
    >
      <PenField id={ids.task} label="Task">
        <InputBase
          id={ids.task}
          value={form.content}
          onChange={set('content')}
          autoFocus={fine}
          fullWidth
          inputProps={{ 'aria-describedby': `${idBase}-hint` }}
          sx={{ ...lineSx(p), fontSize: '1.0625rem', fontWeight: 500 }}
        />
      </PenField>
      {/* The date input needs ~150px for "11/15/2026" and its picker icon, the
          time ~136px for "02:00 PM" and its clock: the columns have a floor,
          so neither is clipped. Tags take their own line everywhere (in the
          desktop pane a third column squeezed Time to "02:00 P", review
          2026-11-18 #6). */}
      <Box sx={{
        display: 'grid',
        gridTemplateColumns: 'minmax(150px, 1.2fr) minmax(136px, 1fr)',
        columnGap: 4,
        rowGap: 4,
        alignItems: 'start',
      }}
      >
        <PenField id={ids.date} label="Date">
          <InputBase id={ids.date} type="date" value={form.date} onChange={set('date')} sx={lineSx(p)} />
        </PenField>
        <PenField id={ids.time} label="Time">
          <InputBase id={ids.time} type="time" value={form.time} onChange={set('time')} disabled={!form.date} sx={lineSx(p)} />
        </PenField>
        {timeGiven && reminderOffer.open && (
          <ReminderOffer offer={reminderOffer} sx={{ gridColumn: '1 / -1', mt: -3 }} />
        )}
        {offerRepeat && (
          <Box sx={{ gridColumn: '1 / -1', display: 'flex', columnGap: 4, alignItems: 'flex-end' }}>
            <PenField id={ids.repeat} label="Repeats" sx={{ flex: 1 }}>
              <Select
                labelId={`${ids.repeat}-label`}
                id={ids.repeat}
                value={form.repeat}
                onChange={chooseRepeat}
                input={<InputBase sx={lineSx(p)} />}
                // "custom": a rule written elsewhere, shown in words and kept unless changed.
                renderValue={(v) => (v === 'custom' ? 'Its own pattern (kept)' : repeatOptions(repeatDay).find((o) => o.value === v)?.label)}
              >
                {repeatOptions(repeatDay).map((o) => <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>)}
                {form.repeat === 'custom' && <MenuItem value="custom">Its own pattern (kept)</MenuItem>}
              </Select>
            </PenField>
            {(form.repeat === 'days' || form.repeat === 'weeks') && (
              <PenField id={ids.every} label={form.repeat === 'days' ? 'Days apart' : 'Weeks apart'} sx={{ width: 120, flexShrink: 0 }}>
                <InputBase
                  id={ids.every}
                  type="number"
                  value={form.every}
                  onChange={set('every')}
                  inputProps={{ min: 2, max: 99, inputMode: 'numeric' }}
                  sx={lineSx(p)}
                />
              </PenField>
            )}
          </Box>
        )}
        <PenField id={ids.tags} label="Tags" sx={{ gridColumn: '1 / -1' }}>
          <InputBase id={ids.tags} value={form.tags} onChange={set('tags')} placeholder="#work #fd" sx={lineSx(p)} />
          <TagPicks
            tags={tagSuggestions}
            current={form.tags}
            p={p}
            onPick={(tag) => setForm((f) => ({ ...f, tags: `${f.tags.trim()}${f.tags.trim() ? ' ' : ''}#${tag}` }))}
          />
        </PenField>
      </Box>

      <Box sx={{ display: 'flex', flexWrap: 'wrap', columnGap: 4, rowGap: 1, alignItems: 'center', ml: -2 }}>
        <FormControlLabel
          sx={{ m: 0, minHeight: 44, pr: 2, color: p.ink, '& .MuiFormControlLabel-label': { display: 'inline-flex', alignItems: 'center', gap: 1.5, fontWeight: 600 } }}
          control={(
            <Checkbox
              checked={form.important}
              onChange={(e) => setForm((f) => ({ ...f, important: e.target.checked }))}
              sx={{ width: 44, height: 44, color: p.box, '&.Mui-checked': { color: p.ink } }}
            />
          )}
          label={<><MarginMark p={p} />Important</>}
        />
        <FormControlLabel
          sx={{ m: 0, minHeight: 44, pr: 2, color: p.ink, '& .MuiFormControlLabel-label': { display: 'inline-flex', alignItems: 'center', gap: 1.5, fontWeight: 600 } }}
          control={(
            <Checkbox
              checked={form.private}
              onChange={(e) => setForm((f) => ({ ...f, private: e.target.checked }))}
              inputProps={{ 'aria-describedby': `${idBase}-private-hint` }}
              sx={{ width: 44, height: 44, color: p.box, '&.Mui-checked': { color: p.ink } }}
            />
          )}
          label={<><EyeOff size={16} strokeWidth={1.75} aria-hidden />Private</>}
        />
        <Box id={`${idBase}-private-hint`} sx={{ display: 'none' }}>Hidden until you tap or click it.</Box>
        {/* A time can be taken off without fighting the phone's clock picker;
            on an old "9am" repeat, with "Save every one", it makes the series
            date-only (REMINDERS.md). */}
        {form.time && (
          <Button
            onClick={() => setForm((f) => ({ ...f, time: '' }))}
            sx={{ minHeight: 44, px: 2, color: p.grey, fontWeight: 600, textDecoration: 'underline', textUnderlineOffset: '3px' }}
          >
            Remove time
          </Button>
        )}
        {form.date && (
          <Button
            onClick={() => setForm((f) => ({ ...f, date: '', time: '' }))}
            sx={{ minHeight: 44, px: 2, color: p.grey, fontWeight: 600, textDecoration: 'underline', textUnderlineOffset: '3px' }}
          >
            Remove date
          </Button>
        )}
      </Box>


      <PenField id={ids.note} label="Note">
        <InputBase id={ids.note} value={form.note} onChange={set('note')} multiline minRows={2} maxRows={8} fullWidth sx={lineSx(p)} />
      </PenField>
      <Box id={`${idBase}-hint`} sx={{ display: 'none' }}>Enter saves. Escape closes without saving.</Box>
      <Box
        ref={footerRef}
        data-editor-footer={sheet ? 'sticky' : undefined}
        sx={{
          display: 'flex', flexWrap: 'wrap', columnGap: 2, rowGap: 1, alignItems: 'center',
          // In the sheet the footer stays at the bottom edge while the form scrolls.
          ...(sheet ? {
            position: 'sticky', bottom: 0, zIndex: 1, mx: -2, px: 2, pt: 2,
            pb: 'calc(8px + env(safe-area-inset-bottom))',
            bgcolor: 'background.paper', borderTop: 1, borderColor: 'divider',
          } : null),
        }}
      >
        {seriesEdit && (
          <Box data-editor-series-note sx={{ flexBasis: '100%', fontSize: '0.875rem', color: p.grey, pb: 1 }}>
            A change to the repeat changes every one.
          </Box>
        )}
        {choosing && askScope && (
          <Box role="alert" data-editor-scope-question sx={{ flexBasis: '100%', fontSize: '0.9375rem', color: p.ink, pb: 1 }}>
            This task repeats. Save the change to this one, or to every one?
          </Box>
        )}
        {choosing ? (
          <>
            <Button
              ref={thisOneRef}
              onClick={() => { if (!empty) commit('THIS_INSTANCE'); }}
              variant="contained"
              disabled={empty || saving}
              sx={{ minHeight: 44, px: 4 }}
            >
              Save this one
            </Button>
            <Button
              onClick={() => { if (!empty) commit('ALL_INSTANCES'); }}
              disabled={empty || saving}
              sx={{ minHeight: 44, px: 2, color: p.ink, textDecoration: 'underline', textUnderlineOffset: '3px' }}
            >
              Save every one
            </Button>
          </>
        ) : (
          <Button type="submit" variant="contained" disabled={empty || saving} sx={{ minHeight: 44, px: 5 }}>
            Save
          </Button>
        )}
        <Button onClick={onCancel} sx={{ minHeight: 44, color: p.grey }}>Cancel</Button>
        {/* Pushed right on its line, also when the two Save buttons wrap it to a line of its own. */}
        <Button onClick={() => onDelete?.(task)} color="secondary" sx={{ minHeight: 44, ml: 'auto' }}>Delete</Button>
      </Box>
    </Box>
  );
}
