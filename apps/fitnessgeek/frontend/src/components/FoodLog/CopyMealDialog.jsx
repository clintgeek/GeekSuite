import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Button,
  FormControl,
  InputLabel,
  Select,
  MenuItem,
  Box,
  Typography,
  Alert,
  CircularProgress,
  ButtonBase,
  Link
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import { ContentCopy as CopyIcon, ChevronRight as ChevronIcon } from '@mui/icons-material';
import { tonalColors } from '../../theme/theme.jsx';
import { displayName } from '../FoodSearch/entries.js';
import { useGeekDialogFullScreen } from '@geeksuite/ui';
import { fitnessGeekService } from '../../services/fitnessGeekService';
import { errorMessage } from '../../utils/errorMessage.js';
import { mealLabel, mealWord } from '../../utils/plainWords.js';
import { useToday } from '../../hooks/useToday.js';
import { rowDay } from '../../utils/experience.js';
import PremiumDialog from '../primitives/PremiumDialog.jsx';
import DateField from '../primitives/DateField.jsx';
import { thumbSaveProps } from '../BloodPressure/thumbSave.jsx';
import { useUndoToast } from '../FoodSearch/undoToast.jsx';
import { newIdempotencyKey } from '../FoodSearch/idempotency.js';
import { dayName, mealOnDayShort, shortDate, weekday } from './dayWords.js';
import { WHOLE_DAY, copySummary, plural } from './copyWords.js';

const MEAL_TYPES = ['breakfast', 'lunch', 'dinner', 'snack'];

/**
 * Shift a CALENDAR date (`YYYY-MM-DD`, e.g. `currentDate` — the day the food
 * log page is showing, not a moment in time) by whole days, staying in local
 * time throughout.
 *
 * The bug this replaces: `new Date(currentDate)` parses a bare `YYYY-MM-DD`
 * as UTC midnight, but the `.getDate()`/`.setDate()` that followed read and
 * wrote LOCAL calendar fields. For anyone west of UTC those name different
 * days — UTC midnight is 7pm the previous day in Central — so `+1 day`
 * landed back on the day already showing (silently overwriting TODAY'S log
 * instead of tomorrow's, which is data loss, not a display glitch) and
 * `-1 day` landed two days back instead of one. `pages/FoodLog.jsx`'s
 * `goToPreviousDay`/`goToNextDay` avoid this by destructuring year/month/day
 * first and building the `Date` in local time from the start; this is that
 * same pattern, not a new one.
 */
const shiftDate = (dateString, deltaDays) => {
  const [y, m, d] = dateString.split('-').map(Number);
  const date = new Date(y, (m || 1) - 1, d || 1);
  date.setDate(date.getDate() + deltaDays);
  return fitnessGeekService.formatDate(date);
};

/**
 * Copy a meal from another day, or from someone in the household.
 *
 * It used to copy the whole day by default, with Copy top-right, a summary in
 * ISO dates and no way back (UX review L3). Now:
 *   - nothing copies until a source meal is chosen; "Whole day" is an option
 *     you pick, never the empty default;
 *   - "Whose meals" says what the From select is (Mine, or a name);
 *   - the summary is a sentence, with the number of foods it will add;
 *   - Copy sits at the bottom on a phone (thumbSaveProps);
 *   - a copy ends with the standard toast, whose Undo removes what was added.
 *
 * It opens from a meal's "more" menu on Today (already set to that meal), and
 * from the household view. "Same as yesterday's …" in the add sheet is the
 * one-tap version of the common case.
 *
 * THE LIKELY ONES FIRST, ONE TAP EACH (review 2026-11-27). It opened on five
 * fields and three "Fill in: yesterday's dinner → today's dinner" chips that
 * only filled the fields in. From a meal's menu it now opens on big rows —
 * "Yesterday's dinner", "Last Friday's dinner", "Sarah's dinner today" when
 * someone shares their log, "Everything from yesterday" — each saying what is
 * in it, each copying in one tap (the toast's Undo takes it back). "Something
 * else" opens the full form, unchanged, for any other day, meal or person.
 * From the household view it opens straight on the form, already filled in.
 * Both ways go through the same `copyMeal` call.
 */

/** The foods in `rows` for one meal (or the whole day), as display names. */
const foodNames = (rows, day, meal) => (Array.isArray(rows) ? rows : [])
  .filter((r) => { const d = rowDay(r); return !d || d === day; })
  .filter((r) => meal === WHOLE_DAY || r?.meal_type === meal)
  .map((r) => displayName((r?.food_item || r?.food_item_id)?.name || 'A food'));

const listOf = (names) => `${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}`;
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const CopyMealDialog = ({ open, onClose, currentDate, onCopyComplete, prefill = null }) => {
  const fullScreen = useGeekDialogFullScreen();
  const theme = useTheme();
  const today = useToday();
  const [copying, setCopying] = useState(false);
  // The full form, rather than the one-tap rows.
  const [custom, setCustom] = useState(false);
  // Which one-tap row is copying, and what each row's source holds
  // (`{ [key]: string[] }`; a key that is missing is not known yet).
  const [copyingKey, setCopyingKey] = useState(null);
  const [shortcutFoods, setShortcutFoods] = useState({});
  const [error, setError] = useState('');
  // The id of each copy that has not been answered yes, by what it copies. A
  // copy whose answer was lost may be in the log already; sent again under
  // the same id, the gateway answers with the rows it made the first time.
  const unanswered = useRef(new Map());

  // Form state
  const [fromDate, setFromDate] = useState(currentDate);
  const [fromMealType, setFromMealType] = useState('');
  const [toDate, setToDate] = useState('');
  const [toMealType, setToMealType] = useState('');

  // Household state
  const [householdMembers, setHouseholdMembers] = useState([]);
  const [fromUserId, setFromUserId] = useState('');

  // How many foods the chosen source holds (null = not known yet).
  const [sourceCount, setSourceCount] = useState(null);

  // Undo removes exactly what the copy added, then the page refreshes.
  const undoCopy = useCallback(async (logIds) => {
    const settled = await Promise.allSettled(logIds.map((id) => fitnessGeekService.deleteFoodLog(id)));
    const deleted = [];
    const failed = [];
    settled.forEach((r, i) => (r.status === 'fulfilled' ? deleted : failed).push(logIds[i]));
    return { deleted, failed };
  }, []);
  const { offerUndo } = useUndoToast(undoCopy);

  // Load household members when dialog opens
  useEffect(() => {
    if (open) {
      loadHouseholdMembers();
      // Into the day on screen, from the day before it (REVIEW_2026-10 B10).
      // The destination used to default to tomorrow: the copy worked, today
      // didn't change, and it read as "copy doesn't work". The source is the
      // day before so the default never copies a day onto itself.
      setFromDate(shiftDate(currentDate, -1));
      setToDate(currentDate);
      setFromMealType('');
      setToMealType('');
      setFromUserId('');
      setError('');
      // From the household view the choice is already made: the form, filled in.
      setCustom(Boolean(prefill?.fromUserId));
      setCopyingKey(null);

      if (prefill) {
        setFromDate(prefill.fromDate || currentDate);
        // A household "Copy the whole day" sends no meal: that is a choice.
        setFromMealType(prefill.fromMealType || WHOLE_DAY);
        setToDate(prefill.targetDate || currentDate);
        setToMealType(prefill.toMealType ?? '');
        setFromUserId(prefill.fromUserId || '');
      }
    }
  }, [open, currentDate, prefill]);

  const loadHouseholdMembers = async () => {
    try {
      // Resolves to the household itself, not `{ data }` — see HouseholdLogView.
      const household = await fitnessGeekService.getHouseholdMembers();
      if (Array.isArray(household?.members)) {
        setHouseholdMembers(household.members);
      }
    } catch (error) {
      // Silently fail - household is optional
      console.debug('No household configured', error);
    }
  };

  // Count what's there, so the summary can say "(3 foods)" and an empty
  // meal can say so before Copy is tapped. A failed count isn't a blocker.
  useEffect(() => {
    if (!open || !custom || !fromDate || !fromMealType) {
      setSourceCount(null);
      return undefined;
    }
    let cancelled = false;
    setSourceCount(null);
    (async () => {
      try {
        const rows = fromUserId
          ? await fitnessGeekService.getHouseholdMemberLogs(fromUserId, fromDate)
          : await fitnessGeekService.getLogsForDate(fromDate);
        if (cancelled || !Array.isArray(rows)) return;
        const onDay = rows.filter((r) => { const d = rowDay(r); return !d || d === fromDate; });
        const inMeal = fromMealType === WHOLE_DAY ? onDay : onDay.filter((r) => r?.meal_type === fromMealType);
        setSourceCount(inMeal.length);
      } catch {
        if (!cancelled) setSourceCount(null);
      }
    })();
    return () => { cancelled = true; };
  }, [open, custom, fromDate, fromMealType, fromUserId]);

  const sharingMembers = (Array.isArray(householdMembers) ? householdMembers : []).filter((m) => m?.user_id && m.shares_food_logs);
  const whose = fromUserId ? (householdMembers.find((m) => m?.user_id === fromUserId)?.display_name || 'their') : null;
  const ownerWord = whose ? `${whose}’s` : 'your';
  const fromMealWords = fromMealType === WHOLE_DAY ? 'whole day' : mealWord(fromMealType);
  const sameSpot = !fromUserId && fromDate === toDate
    && (fromMealType === WHOLE_DAY || !toMealType || toMealType === fromMealType);
  const nothingThere = sourceCount === 0;
  const canCopy = Boolean(fromDate && toDate && fromMealType) && !sameSpot && !nothingThere && !copying;

  /** The one copy, for the form's button and for a one-tap row alike. */
  const runCopy = async ({ fromDate, toDate, fromMealType, toMealType, fromUserId, ownerWord, key = null }) => {
    if (copying) return;
    const fromMealWords = fromMealType === WHOLE_DAY ? 'whole day' : mealWord(fromMealType);
    const choice = JSON.stringify([fromDate, toDate, fromMealType, fromMealType === WHOLE_DAY ? '' : toMealType || '', fromUserId || '']);
    if (!unanswered.current.has(choice)) unanswered.current.set(choice, newIdempotencyKey());
    try {
      setCopying(true);
      setCopyingKey(key);
      setError('');

      const wholeDay = fromMealType === WHOLE_DAY;
      const response = await fitnessGeekService.copyMeal(
        fromDate,
        toDate,
        wholeDay ? null : fromMealType,
        wholeDay ? null : (toMealType || null),
        fromUserId || null,
        { clientId: unanswered.current.get(choice) }
      );
      unanswered.current.delete(choice);

      // The gateway answers with the new log rows (`[{ id }]`).
      const ids = (Array.isArray(response) ? response : [])
        .map((r) => r?.id || r?._id)
        .filter(Boolean);
      if (Array.isArray(response) && ids.length === 0) {
        setError(`There was nothing in ${ownerWord} ${fromMealWords} on ${dayName(fromDate, today)} to copy.`);
        return;
      }

      const where = wholeDay
        ? dayName(toDate, today)
        : mealOnDayShort(mealWord(toMealType || fromMealType), toDate, today);
      const what = ids.length > 0 ? plural(ids.length, 'food') : null;
      offerUndo(`Copied to ${where} ✓${what ? ` · ${what}` : ''}`, ids, {
        onDeleted: () => onCopyComplete?.(toDate)
      });

      onCopyComplete?.(toDate);
      onClose();
    } catch (err) {
      setError(errorMessage(err, 'Couldn’t copy that. Try again.'));
      // It may have been copied all the same: show the day as it is now.
      onCopyComplete?.(toDate);
    } finally {
      setCopying(false);
      setCopyingKey(null);
    }
  };

  const handleCopy = () => {
    if (!canCopy) return;
    runCopy({ fromDate, toDate, fromMealType, toMealType, fromUserId, ownerWord });
  };

  // The one-tap rows. Every one lands on the day on screen — never tomorrow
  // (the old "Dinner → Tomorrow's Lunch" chip did) — and in the meal the
  // dialog was opened from.
  const meal = MEAL_TYPES.includes(prefill?.toMealType) ? prefill.toMealType
    : MEAL_TYPES.includes(prefill?.fromMealType) ? prefill.fromMealType : null;
  const previous = shiftDate(currentDate, -1);
  const weekAgo = shiftDate(currentDate, -7);
  const onToday = currentDate === today;
  const prevWord = onToday ? 'yesterday' : dayName(previous, today);
  const shortcuts = [];
  if (meal) {
    const m = mealWord(meal);
    shortcuts.push({ key: 'prev', label: prevWord.includes(' ') ? `${capital(m)} on ${prevWord}` : `${capital(prevWord)}’s ${m}`, fromDate: previous, fromMealType: meal, fromUserId: '', ownerWord: 'your' });
    shortcuts.push({
      key: 'week',
      label: onToday ? `Last ${weekday(weekAgo)}’s ${m}` : `${capital(m)} on ${shortDate(weekAgo, today)}`,
      fromDate: weekAgo, fromMealType: meal, fromUserId: '', ownerWord: 'your',
    });
    for (const member of sharingMembers) {
      const who = member.display_name || 'Household member';
      shortcuts.push({
        key: `member:${member.user_id}`,
        label: `${who}’s ${m} ${onToday ? 'today' : `on ${dayName(currentDate, today)}`}`,
        fromDate: currentDate, fromMealType: meal, fromUserId: member.user_id, ownerWord: `${who}’s`,
      });
    }
  }
  shortcuts.push({ key: 'all', label: `Everything from ${prevWord}`, fromDate: previous, fromMealType: WHOLE_DAY, fromUserId: '', ownerWord: 'your' });
  const copyShortcut = (shortcut) => runCopy({
    fromDate: shortcut.fromDate,
    toDate: currentDate,
    fromMealType: shortcut.fromMealType,
    toMealType: shortcut.fromMealType === WHOLE_DAY ? '' : meal,
    fromUserId: shortcut.fromUserId,
    ownerWord: shortcut.ownerWord,
    key: shortcut.key,
  });

  // What each row would copy, so it can say so ("Greek yogurt, Blueberries")
  // or say there is nothing there before it is tapped. A read that fails
  // leaves the row without that line, still tappable.
  const memberIds = sharingMembers.map((m) => m.user_id).join(',');
  useEffect(() => {
    if (!open || custom) return undefined;
    let cancelled = false;
    setShortcutFoods({});
    const read = async (keys, load, day) => {
      try {
        const rows = await load();
        if (cancelled || !Array.isArray(rows)) return;
        setShortcutFoods((prev) => ({
          ...prev,
          ...Object.fromEntries(keys.map(([key, mealType]) => [key, foodNames(rows, day, mealType)])),
        }));
      } catch { /* not known: the row stays tappable */ }
    };
    read([...(meal ? [['prev', meal]] : []), ['all', WHOLE_DAY]], () => fitnessGeekService.getLogsForDate(previous), previous);
    if (meal) {
      read([['week', meal]], () => fitnessGeekService.getLogsForDate(weekAgo), weekAgo);
      for (const id of memberIds ? memberIds.split(',') : []) {
        read([[`member:${id}`, meal]], () => fitnessGeekService.getHouseholdMemberLogs(id, currentDate), currentDate);
      }
    }
    return () => { cancelled = true; };
  }, [open, custom, meal, previous, weekAgo, currentDate, memberIds]);

  const intoWords = meal ? mealOnDayShort(mealWord(meal), currentDate, today) : dayName(currentDate, today);

  let summary;
  if (!fromMealType) {
    summary = 'Choose which meal to copy.';
  } else if (sameSpot) {
    summary = 'That’s the same meal. Pick another day or meal to copy from.';
  } else if (nothingThere) {
    summary = `There’s nothing in ${ownerWord} ${fromMealWords} on ${dayName(fromDate, today)}.`;
  } else {
    summary = copySummary({ whose, fromDate, fromMeal: fromMealType, toDate, toMeal: toMealType, count: sourceCount, today });
  }

  const groupHeading = { m: 0, mb: 3, fontSize: '0.9375rem', fontWeight: 700, color: 'text.secondary' };
  // Two fields to a row; the fields fill their column so edges line up.
  const fieldGrid = { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', columnGap: 3, rowGap: 4 };
  const tonal = tonalColors(theme);
  const shortcutRow = {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: 2,
    width: '100%',
    minHeight: 60,
    px: 4,
    py: 2.5,
    borderRadius: '12px',
    textAlign: 'left',
    color: 'text.primary',
    '&:focus-visible': { outline: `2px solid ${theme.palette.primary.main}`, outlineOffset: 2 },
  };
  const cancelButton = (
    <Button onClick={() => { if (!copying) onClose(); }} disabled={copying}>
      Cancel
    </Button>
  );

  return (
    <PremiumDialog
      open={open}
      // Not while a copy is in flight: closing then loses its result and its Undo.
      onClose={() => { if (!copying) onClose(); }}
      title="Copy a meal"
      icon={CopyIcon}
      maxWidth="sm"
      // The one-tap rows are the actions; Copy belongs to the form.
      {...(custom ? thumbSaveProps({
        fullScreen,
        save: (
          <Button
            variant="contained"
            onClick={handleCopy}
            disabled={!canCopy}
            startIcon={copying ? <CircularProgress size={20} color="inherit" /> : <CopyIcon />}
          >
            {copying ? 'Copying…' : 'Copy'}
          </Button>
        ),
        cancel: cancelButton,
      }) : (fullScreen ? {} : { secondaryAction: cancelButton }))}
    >
      {!custom ? (
        <Box data-testid="copy-shortcuts">
          <Typography component="h3" sx={{ ...groupHeading, color: 'text.primary', fontSize: '1rem' }}>
            Copy into {intoWords} from…
          </Typography>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            {shortcuts.map((shortcut) => {
              const foods = shortcutFoods[shortcut.key];
              const empty = Array.isArray(foods) && foods.length === 0;
              const busyHere = copyingKey === shortcut.key;
              return (
                <ButtonBase
                  key={shortcut.key}
                  data-testid="copy-shortcut"
                  disabled={copying || empty}
                  onClick={() => copyShortcut(shortcut)}
                  sx={{
                    ...shortcutRow,
                    bgcolor: empty ? 'transparent' : tonal.bg,
                    border: `1px solid ${empty ? theme.palette.divider : 'transparent'}`,
                    '@media (hover: hover)': { '&:hover': { bgcolor: tonal.hover } },
                  }}
                >
                  <Box sx={{ minWidth: 0, flex: 1 }}>
                    <Typography component="span" sx={{ display: 'block', fontSize: '1rem', fontWeight: 700, lineHeight: 1.3, color: empty ? 'text.secondary' : 'text.primary' }}>
                      {busyHere ? 'Copying…' : shortcut.label}
                    </Typography>
                    {foods && (
                      <Typography component="span" sx={{ display: 'block', fontSize: '0.875rem', lineHeight: 1.35, color: 'text.secondary', overflowWrap: 'anywhere' }}>
                        {empty ? 'Nothing logged' : listOf(foods)}
                      </Typography>
                    )}
                  </Box>
                  {busyHere
                    ? <CircularProgress size={20} color="inherit" aria-hidden />
                    : !empty && <CopyIcon aria-hidden sx={{ fontSize: 20, color: 'text.secondary', flexShrink: 0 }} />}
                </ButtonBase>
              );
            })}
            <ButtonBase
              data-testid="copy-something-else"
              disabled={copying}
              onClick={() => { setCustom(true); setError(''); }}
              sx={{ ...shortcutRow, border: `1px solid ${theme.palette.outline || theme.palette.divider}` }}
            >
              <Box sx={{ minWidth: 0, flex: 1 }}>
                <Typography component="span" sx={{ display: 'block', fontSize: '1rem', fontWeight: 700, lineHeight: 1.3 }}>
                  Something else
                </Typography>
                <Typography component="span" sx={{ display: 'block', fontSize: '0.875rem', lineHeight: 1.35, color: 'text.secondary' }}>
                  Another day, meal or person
                </Typography>
              </Box>
              <ChevronIcon aria-hidden sx={{ color: 'text.secondary', flexShrink: 0 }} />
            </ButtonBase>
          </Box>
        </Box>
      ) : (
        <>
        {!prefill?.fromUserId && (
          <Link
            component="button"
            type="button"
            underline="hover"
            disabled={copying}
            onClick={() => { setCustom(false); setError(''); }}
            sx={{ minHeight: 44, display: 'inline-flex', alignItems: 'center', fontSize: '0.9375rem', fontWeight: 700, mb: 2 }}
          >
            Back to the quick choices
          </Link>
        )}

        {/* Source */}
        {/* 4px theme unit: 12px under a group's heading, 16px between rows
            of fields, 24px between the two groups. */}
        <Typography component="h3" sx={groupHeading}>
          Copy from
        </Typography>
        <Box sx={{ ...fieldGrid, mb: 6 }}>
          {/* Whose meals — only when someone in the household shares theirs.
              It takes the whole row, so Day and the meal sit side by side
              in both groups and nothing is left alone in a row. */}
          {sharingMembers.length > 0 && (
            <FormControl size="small" fullWidth sx={{ gridColumn: '1 / -1' }}>
              <InputLabel id="copy-meal-from-user-label" shrink>Whose meals</InputLabel>
              <Select
                labelId="copy-meal-from-user-label"
                value={fromUserId}
                onChange={(e) => setFromUserId(e.target.value)}
                label="Whose meals"
                displayEmpty
                notched
              >
                <MenuItem value="">Mine</MenuItem>
                {sharingMembers.map(member => (
                  <MenuItem key={member.user_id} value={member.user_id}>
                    {member.display_name || 'Household member'}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
          )}
          <DateField label="Day" value={fromDate} onChange={setFromDate} fullWidth />
          <FormControl size="small" fullWidth>
            <InputLabel id="copy-meal-from-label" shrink>Which meal</InputLabel>
            <Select
              labelId="copy-meal-from-label"
              value={fromMealType}
              onChange={(e) => setFromMealType(e.target.value)}
              label="Which meal"
              displayEmpty
              notched
              renderValue={(v) => (v ? (v === WHOLE_DAY ? 'Whole day' : mealLabel(v)) : 'Choose a meal')}
            >
              {MEAL_TYPES.map(type => (
                <MenuItem key={type} value={type}>
                  {mealLabel(type)}
                </MenuItem>
              ))}
              <MenuItem value={WHOLE_DAY}>Whole day</MenuItem>
            </Select>
          </FormControl>
        </Box>

        {/* Destination */}
        <Typography component="h3" sx={groupHeading}>
          Copy into
        </Typography>
        <Box sx={{ ...fieldGrid, alignItems: 'center' }}>
          <DateField label="Day" value={toDate} onChange={setToDate} fullWidth />
          {fromMealType === WHOLE_DAY ? (
            <Typography sx={{ color: 'text.secondary', fontSize: '0.9375rem' }}>
              Each meal goes into the same meal.
            </Typography>
          ) : (
            <FormControl size="small" fullWidth>
              <InputLabel id="copy-meal-to-label" shrink>Into which meal</InputLabel>
              <Select
                labelId="copy-meal-to-label"
                value={toMealType}
                onChange={(e) => setToMealType(e.target.value)}
                label="Into which meal"
                displayEmpty
                notched
              >
                <MenuItem value="">Same meal</MenuItem>
                {MEAL_TYPES.map(type => (
                  <MenuItem key={type} value={type}>
                    {mealLabel(type)}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
          )}
        </Box>

        {/* What will happen, in words */}
        <Box sx={{ mt: 6, pt: 4, borderTop: (t) => `1px solid ${t.palette.divider}` }}>
          <Typography
            data-testid="copy-summary"
            role="status"
            sx={{
              fontSize: '1rem',
              fontWeight: 600,
              color: fromMealType && !sameSpot && !nothingThere ? 'text.primary' : 'text.secondary',
            }}
          >
            {summary}
          </Typography>
        </Box>
        </>
      )}

        {error && (
          <Alert severity="error" sx={{ mt: 4 }}>
            {error}
          </Alert>
        )}
    </PremiumDialog>
  );
};

export default CopyMealDialog;
