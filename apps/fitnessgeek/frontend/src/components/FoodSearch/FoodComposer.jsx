import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { Alert, Box, Button, Chip, Typography } from '@mui/material';
import { CheckCircle as AddedIcon, Undo as UndoIcon, Check as CheckIcon } from '@mui/icons-material';
import { useTheme, alpha } from '@mui/material/styles';
import { useToast } from '@geeksuite/ui';
import ComposerBox from './ComposerBox.jsx';
import UnifiedFoodSearch from './UnifiedFoodSearch.jsx';
import ServingSheet from './ServingSheet';
import SessionRibbon from './SessionRibbon';
import PortionQuestion from './PortionQuestion';
import QuickPicks from './QuickPicks';
import EntryList from './EntryList.jsx';
import EntryEditor from './EntryEditor.jsx';
import MealPortionSheet from '../Meals/MealPortion.jsx';
import { caloriesUnknown, identityOf, displayName, entryAfterReview, entryFromLogged, swapEntries, withAmount, sittingWhat } from './entries.js';
import { onEstimateReviewed } from './estimateReview.js';
import { changedWords } from '../FoodLog/estimateWords.js';
import SignInButton, { isSignedOutMessage } from './SignInButton.jsx';
import { readDraft, writeDraft } from './composerDraft.js';
import { useSpeechInput } from '../../hooks/useSpeechInput.js';
import { useOnlineStatus } from '../../hooks/useOnlineStatus.js';
import { useKnownOffline } from '../../offline/useKnownOffline.js';
import { isLocalId } from '../../offline/waitingRows.js';
import { useSaysOffline } from '../OfflineIndicator/offlineVoice.js';
import { useToday } from '../../hooks/useToday.js';
import { addedMessage, cal, mealLabel, mealWord } from '../../utils/plainWords.js';
import { errorMessage } from '../../utils/errorMessage.js';
import { useUndoToast, runUndo } from './undoToast.jsx';
import { describeKey, describeAnswered } from './describeAttempts.js';
import {
  isSentence,
  detectDayWords,
  resolveDayHint,
  sheetDayWords,
  sheetMealOnDay,
  describeFailure,
  NOTHING_TO_LOG_MESSAGE,
  OFFLINE_COMPOSER_MESSAGE,
  waitingMessage,
  WAITING_TOO,
  STILL_WORKING_MESSAGE,
  CANCELLED_MESSAGE,
  MIC_BLOCKED_MESSAGE,
} from './composerText.js';

/**
 * The food composer: "just tell it what you ate" (REVIEW_2026-10 §4,
 * Phase 3.16). One surface; the sentence is the default and the list is
 * something you ask for.
 *
 * WHY. Heather typed a sentence and the screen showed a list of near-misses
 * and, when nothing matched, "Nothing found — Try fewer words, or create it
 * below": it told her to shorten a sentence the app would have handled. The
 * real action, "Log '…'", was styled like the first search result. The AI
 * path worked; the screen hid it.
 *
 * THE STATES, in order:
 *
 *   empty     the box, Log it (dim) and the mic; "Or tap one you've had"
 *             (Same as yesterday's lunch, the Again and favorite chips, "See
 *             all"). The barcode button sits beside the mic, always.
 *   typing    a sentence (composerText.isSentence) folds the list into
 *             "Or pick an exact food (n)" and runs no deep search; a name
 *             ("fage") shows the list open, each row one tap to add.
 *   day       the words name a day ("last night") that isn't the one on
 *             screen: "Log this to yesterday? [Yes] [No, today]", before
 *             anything is written (Phase 3.17).
 *   thinking  the box is read-only, Log it says "Working it out…" with a
 *             spinner, and every other way to write is off. After 8 s:
 *             "Still working — this one's taking a moment." Cancel is beside
 *             Log it, and the request gives up by itself after 30 s
 *             (foodService.describe).
 *   result    A clean describe closes (Chef: "the one-tap … should close to
 *             show it completed") and hands the entries to `onJustAdded`,
 *             which puts a "Just added" strip on that meal's card.
 *             Anything left to look at (a skip, a portion question, a day
 *             the server heard that we didn't ask about) stays open on what
 *             landed: "Added to lunch", each entry with its calories and
 *             Change, Undo all and Done.
 *   no signal Log it still works, and so do the chips: the entry waits on the
 *             phone and shows on its meal as "Waiting to send"
 *             (offline/foodQueue.js). The line under the button says so first.
 *   error     plain words, with her text still in the box: "That didn't go through. Tap Log it to
 *             try again." (the same Idempotency-Key on that retry, C2, also
 *             after Cancel or closing the sheet: describeAttempts.js), "I
 *             couldn't find a food in that…", and "Logged the soup. I couldn't
 *             work out 'crackers'. [Pick crackers]".
 *
 * Tapping a list row is a picking session, as before: it logs in place and
 * nothing closes. The ribbon shows from the first item, with Done (L10). Its
 * corner then says "Amount", which opens the serving sheet on that entry
 * (FoodResultRow).
 *
 * A SECOND TAP IS ANOTHER SERVING (L2). Heather taps "Egg" twice for two
 * eggs (§2a). The second tap on the same row — or the same Again chip — in
 * one sitting adds a serving to the entry already written instead of writing
 * a second one: one entry, two servings, and its Undo takes back the whole
 * entry. `addedByKey` remembers what each row or chip wrote, for this meal
 * and day only.
 *
 * THE WORDS OUTLIVE THE SHEET (L18). The add sheet unmounts on close, and
 * half-typed words went with it. In the sheet the draft is kept per day and meal in sessionStorage
 * (composerDraft.js), restored on reopen and cleared once something logs.
 *
 * ONE WRITE AT A TIME (REVIEW_2026-10 B7). A tapped row shows "Adding…" at
 * once, and while any write from this box is in flight — a row, a chip, a
 * serving sheet, a describe, an undo, a fix — every other way to write is
 * disabled. The guard is a ref as well as state, because two taps can land
 * before the first re-render does.
 */

const SLOW_MS = 8000;

/** "Chicken soup", "Burger and Fries", "3 items": what was described, not how many rows it became. */
function whatWasLogged(logged) {
  // A saved meal writes one row per component, so "homemade quesadilla" is
  // seven rows — and "Logged 7 items" for one quesadilla reads like something
  // went wrong. Rows from the same saved meal count as the one thing said.
  const units = [];
  const seenMeals = new Set();
  for (const row of logged) {
    const mealId = row?.savedMeal?.id;
    if (mealId) {
      if (seenMeals.has(mealId)) continue;
      seenMeals.add(mealId);
      units.push(row.savedMeal.name);
    } else {
      units.push(row.name);
    }
  }
  if (units.length === 1) return units[0];
  if (units.length === 2) return `${units[0]} and ${units[1]}`;
  return `${units.length} items`;
}

const quoted = (names) => names.map((n) => `“${n}”`).join(' or ');

/**
 * A copied meal ("Same as yesterday's dinner") as ONE ribbon entry: one
 * gesture, one Undo (review 2026-11-20). `parts` are the foods that landed,
 * each with its log ids and calories, so the entry stays right when some of
 * its logs are deleted.
 */
function copiedEntry(parts, mealType, date) {
  const calories = parts.reduce((sum, p) => sum + (Number(p.calories) || 0), 0);
  return {
    whole: true,
    name: parts.length === 1 ? withAmount(parts[0].name, parts[0].servings) : null,
    parts,
    logIds: parts.flatMap((p) => p.logIds),
    servings: 1,
    nutrition: { calories_per_serving: calories },
    mealType,
    date,
  };
}

const isSavedMeal = (item) => item?.type === 'meal' || item?.kind === 'meal';

const caloriesOf = (item) => (Number(item?.nutrition?.calories_per_serving) || 0) * (Number(item?.servings) || 1);

const FoodComposer = ({
  mode = 'page',
  mealType = 'snack',
  onMealTypeChange,
  onLogItems,          // (items, mealType) => Promise<{ok, fail, logIds, perItem}>
  onDescribe,          // (text, {mealType, idempotencyKey, date}) => Promise<{logged, skipped, logIds, questions, dayHint}>
  onAdjustCalories,    // (logId, nutrition, servings, targetCalories) => Promise<boolean>
  onUpdateLog,         // (logId, patch) => Promise<boolean>
  onUndo,              // (logIds) => Promise<{deleted, failed}>
  onCreateFood,        // (query) => void
  onClose,             // ({ mealType }) => void — a finished describe calls this
  onJustAdded,         // (entry | null) => void — Full: the "Just added" strip
  onBarcodeClick,
  initialQuery = '',
  ketoMode = false,
  autoFocus = false,
  // "Again" chips and "Same as yesterday's …" in the empty state.
  showQuickPicks = false,
  // The day being logged to (YYYY-MM-DD); today when not given.
  date = null,
  voice = true,
  className
}) => {
  const theme = useTheme();
  const { notify, dismiss } = useToast();
  const { offerUndo, sayUndoOutcome } = useUndoToast(onUndo);
  // ONE UNDO IN ONE PLACE (UX review 2026-11, A9/B7). A tap logged here puts
  // the sitting's ribbon up, and the ribbon carries Undo. The toast that says
  // what landed no longer carries a second one: "Undo last" on the ribbon and
  // "Undo" on the toast sat stacked over the next row for ten seconds. Its
  // words stay (short-lived), and an Undo from the ribbon takes it down.
  const addedToast = useRef(null);
  // Log ids whose Undo is already offered somewhere else (the strip, or a
  // describe's own toast): the sitting's closing toast leaves them out.
  const undoElsewhere = useRef(new Set());
  //
  // ONE CONFIRMATION PER ADD (review 2026-11-27, round three). One tap used
  // to answer three times: a green toast, the ribbon, and "Added" on the row,
  // the toast lying over the list (or over the amount sheet's Meal field).
  // A tapped row says "Added" itself and the ribbon says what and where, so
  // a row never toasts; nor does anything in the add sheet, where a toast
  // would sit on an open dialog. The toast is for a chip tapped on the page
  // composer, where no row is there to change. Failures always speak.
  const chipToasts = mode !== 'dialog';
  const sayAdded = useCallback((message, tone = 'success', quiet = false) => {
    if (quiet) return;
    addedToast.current = notify(message, { tone });
  }, [notify]);
  const { isOnline } = useOnlineStatus();
  const offline = useKnownOffline();
  const today = useToday();
  const day = date || today;

  // The sheet's draft: what she typed last time for this day and meal (L18).
  const keepDraft = mode === 'dialog';
  const [query, setQuery] = useState(() => (keepDraft && !String(initialQuery || '').trim() ? readDraft(day, mealType) : ''));
  const [session, setSession] = useState([]);   // what this sitting has logged
  const [busy, setBusy] = useState(false);
  // Which row or chip the write in flight came from, so it can say "Adding…".
  const [pendingKey, setPendingKey] = useState(null);
  const [thinking, setThinking] = useState(false);
  const [slow, setSlow] = useState(false);
  const [dayAsk, setDayAsk] = useState(null);
  const [result, setResult] = useState(null);
  const [failure, setFailure] = useState(null);
  // At most one, and only when the backend judged it worth asking (§3.8).
  const [question, setQuestion] = useState(null);
  const [adjusting, setAdjusting] = useState(null);
  const [fixing, setFixing] = useState(null);
  // `{ key, item, logs }`: "How much of it?" for a saved meal added this
  // sitting, or (`logs`) one about to be.
  const [portioning, setPortioning] = useState(null);
  // What each row or chip has written this sitting, by its key:
  // `{ logIds, servings, name, mealType, date }`. A second tap on the same
  // key adds a serving to that entry (L2); the row and the chip count it.
  const [addedByKey, setAddedByKey] = useState({});
  const addedRef = useRef(addedByKey);
  addedRef.current = addedByKey;

  const inputRef = useRef(null);
  const seededRef = useRef(null);
  const inFlight = useRef(false);
  // Aborts the describe in flight (Cancel).
  const describeAbort = useRef(null);

  const sentence = isSentence(query);
  const typed = query.trim();

  // Keep the draft as she types; an empty box keeps nothing. The key moves
  // with the meal chips, and the old key's draft goes with it.
  const draftKeyRef = useRef(null);
  useEffect(() => {
    if (!keepDraft) return;
    const key = `${day}|${mealType}`;
    if (draftKeyRef.current && draftKeyRef.current !== key) {
      const [oldDay, oldMeal] = draftKeyRef.current.split('|');
      writeDraft(oldDay, oldMeal, '');
    }
    draftKeyRef.current = key;
    writeDraft(day, mealType, query);
  }, [keepDraft, day, mealType, query]);
  const forgetDraft = useCallback(() => {
    if (keepDraft) writeDraft(day, mealType, '');
  }, [keepDraft, day, mealType]);

  /** An error toast; the signed-out line comes with a Sign in button (L24). */
  const sayError = useCallback((err, fallback) => {
    const text = errorMessage(err, fallback);
    notify(text, {
      tone: 'error',
      ...(isSignedOutMessage(text) ? { action: <SignInButton variant="text" sx={{ color: 'inherit' }} /> } : {}),
    });
  }, [notify]);

  /** Take the box's one write slot, or say no if a write is already running. */
  const beginWrite = useCallback((key = null) => {
    if (inFlight.current) return false;
    inFlight.current = true;
    setBusy(true);
    setPendingKey(key);
    return true;
  }, []);
  const endWrite = useCallback(() => {
    inFlight.current = false;
    setBusy(false);
    setPendingKey(null);
  }, []);

  // A caller that already knows the query (a deep link, a barcode miss) seeds
  // it once — never overwriting what the person has since typed.
  useEffect(() => {
    const seed = String(initialQuery || '').trim();
    if (!seed || seededRef.current === seed) return;
    seededRef.current = seed;
    setQuery(seed);
  }, [initialQuery]);

  // "Still working" after eight seconds of thinking.
  useEffect(() => {
    if (!thinking) { setSlow(false); return undefined; }
    const t = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(t);
  }, [thinking]);

  const changeQuery = useCallback((value) => {
    setQuery(value);
    setDayAsk(null);
    // Editing the words answers the error; the message has done its job.
    setFailure(null);
  }, []);

  // ── Logging list rows and chips ──────────────────────────────────────
  /** The ribbon forgets only what was really deleted. */
  const forgetDeleted = useCallback((deleted) => {
    if (!deleted?.length) return;
    setSession((prev) => prev
      .map((entry) => {
        const ids = entry.logIds || [];
        if (!ids.some((id) => deleted.includes(id))) return entry;
        if (entry.parts) {
          // A copied meal keeps the foods still in the log, and their calories.
          const parts = entry.parts
            .map((p) => ({ ...p, logIds: p.logIds.filter((id) => !deleted.includes(id)) }))
            .filter((p) => p.logIds.length > 0);
          return copiedEntry(parts, entry.mealType, entry.date);
        }
        return { ...entry, logIds: ids.filter((id) => !deleted.includes(id)) };
      })
      .filter((entry) => (entry.logIds || []).length > 0));
    setAddedByKey((prev) => {
      let changed = false;
      const next = {};
      for (const [key, a] of Object.entries(prev)) {
        if (!a.logIds.some((id) => deleted.includes(id))) { next[key] = a; continue; }
        changed = true;
        // A whole copied meal stays "Added" until every food in it is gone:
        // undoing its last food must not let the next tap copy the rest again.
        const left = a.whole ? a.logIds.filter((id) => !deleted.includes(id)) : [];
        if (left.length) next[key] = { ...a, logIds: left };
      }
      return changed ? next : prev;
    });
  }, []);

  const logFoods = useCallback(async (items, meal, key = null, { asOne = false, quiet = true } = {}) => {
    if (!items?.length || !onLogItems) return null;
    if (!beginWrite(key)) return null;
    // Another add is the next action: the "Just added" strip has done its job.
    onJustAdded?.(null);
    try {
      const result = await onLogItems(items, meal || mealType);
      const ok = result?.ok ?? items.length;
      const logIds = result?.logIds || [];

      if (ok > 0) {
        // `perItem` groups the ids by the item that produced them. Pairing by
        // index was wrong the moment one item wrote more than one log: a saved
        // meal expands into several, and every later item took an id belonging
        // to the meal — so undoing a row deleted somebody else's food.
        const perItem = result?.perItem || items.map((_, i) => (logIds[i] ? [logIds[i]] : []));
        if (asOne && items.length > 1) {
          // One gesture, one entry: the ribbon's Undo takes back the whole copy.
          const parts = items
            .map((item, i) => ({ name: item.name, servings: item.servings, logIds: perItem[i] || [], calories: caloriesOf(item) }))
            .filter((p) => p.logIds.length > 0);
          if (parts.length) setSession((prev) => [...prev, copiedEntry(parts, meal || mealType, day)]);
        } else {
          setSession((prev) => [
            ...prev,
            ...items.map((item, i) => ({ ...item, logIds: perItem[i] || [], mealType: meal || mealType, date: day }))
          ]);
        }
        // "Egg ×2", not "Egg", when it wasn't one (L4).
        const what = items.length === 1 ? withAmount(items[0].name, items[0].type === 'household-meal' ? 1 : items[0].servings) : `${ok} foods`;
        sayAdded(`${addedMessage(meal || mealType, what)}${result?.waiting ? WAITING_TOO : ''}`, result?.fail ? 'warning' : 'success', quiet);
        forgetDraft();
      }
      if (result?.fail) {
        const fallback = items.length === 1
          ? "Couldn’t add that. Try again."
          : `Couldn’t add ${result.fail} of them. Try again.`;
        sayError(result?.errors?.[0], fallback);
      }
      return result;
    } catch (err) {
      sayError(err, 'Couldn’t log that. Try again.');
      return null;
    } finally {
      endWrite();
    }
  }, [onLogItems, onJustAdded, mealType, day, sayAdded, forgetDraft, sayError, beginWrite, endWrite]);

  /** What this key wrote earlier in this sitting, if it can take another serving. */
  const priorFor = useCallback((key) => {
    const prior = key ? addedRef.current[key] : null;
    if (!prior || prior.logIds.length !== 1 || prior.mealType !== mealType || prior.date !== day) return null;
    return prior;
  }, [mealType, day]);

  /**
   * One entry, `count` servings: "Make it 2", and a second tap on the same
   * row or chip (L2). `asTap` is the second tap, which says what is now in
   * the log and offers the Undo that takes back the whole entry.
   */
  const setServings = useCallback(async (key, count, { asTap = false, quiet = true } = {}) => {
    const prior = priorFor(key);
    if (!prior || !onUpdateLog) return;
    if (!beginWrite(key)) return;
    const logId = prior.logIds[0];
    try {
      const ok = await onUpdateLog(logId, { servings: count });
      if (!ok) throw new Error('not updated');
      setAddedByKey((prev) => (prev[key] ? { ...prev, [key]: { ...prev[key], servings: count } } : prev));
      setSession((prev) => prev.map((item) => (
        item.logIds?.includes(logId) ? { ...item, servings: count } : item
      )));
      if (asTap) {
        sayAdded(addedMessage(prior.mealType, withAmount(prior.name, count)), 'success', quiet);
      } else if (!quiet) {
        notify(`Changed to ${count} ✓ · ${prior.name}`, { tone: 'success' });
      }
    } catch (err) {
      sayError(err, "Couldn’t change that. Try again.");
    } finally {
      endWrite();
    }
  }, [priorFor, onUpdateLog, notify, sayAdded, sayError, beginWrite, endWrite]);

  /**
   * "Amount" on a row already added this sitting CHANGES that entry
   * (UX review 2026-11, B2). It used to log a second one: Egg, then
   * Amount → 3 → Log it, left four eggs in two entries while the row still
   * said "Added". Now the entry is patched to the new servings (and meal, if
   * she moved it). Where the entry can't be patched from here, it is replaced
   * — the new one added, then the old one removed — so the day still ends
   * with one entry, and a failure never loses the food.
   */
  const changeAmount = useCallback(async (key, food, meal) => {
    const prior = key ? addedRef.current[key] : null;
    if (!prior || prior.logIds.length !== 1) return false;
    const logId = prior.logIds[0];
    const count = Number(food.servings) || 1;
    const target = meal || prior.mealType;

    if (onUpdateLog) {
      if (!beginWrite(key)) return true;
      try {
        const patch = { servings: count, ...(target !== prior.mealType ? { meal_type: target } : {}) };
        const ok = await onUpdateLog(logId, patch);
        if (!ok) throw new Error('not updated');
        setAddedByKey((prev) => (prev[key] ? { ...prev, [key]: { ...prev[key], servings: count, mealType: target } } : prev));
        setSession((prev) => prev.map((item) => (
          item.logIds?.includes(logId) ? { ...item, servings: count, mealType: target } : item
        )));
        // No toast: the row says "Added ×3" and the ribbon counts it.
      } catch (err) {
        sayError(err, "Couldn’t change that. Try again.");
      } finally {
        endWrite();
      }
      return true;
    }

    // No way to edit an entry here: add the new one FIRST, then take the old
    // one out (review 2026-11-20). Deleting first lost the food whenever the
    // add then failed; this way a failure leaves two entries, and says so.
    if (!onUndo) return false;
    const written = await logFoods([food], target, key);
    const ids = written?.perItem?.[0] || written?.logIds || [];
    // Not added: logFoods has said why, and the old entry stands.
    if (!((written?.ok ?? 0) > 0 && ids.length === 1)) return true;
    let removed = false;
    if (beginWrite(key)) {
      try {
        const { deleted } = await runUndo(onUndo, [logId]);
        removed = deleted.includes(logId);
        if (removed) forgetDeleted(deleted);
      } finally {
        endWrite();
      }
    }
    setAddedByKey((prev) => ({
      ...prev,
      [key]: { ...prev[key], logIds: ids, servings: count, name: food.name, mealType: target, date: day },
    }));
    if (!removed) sayError(null, `Couldn’t remove the earlier ${prior.name}. Delete it from the log.`);
    return true;
  }, [onUpdateLog, onUndo, beginWrite, endWrite, sayError, forgetDeleted, logFoods, day]);

  /**
   * A row or a chip: the first tap writes an entry; the next tap on the same
   * one, in this sitting, makes it one more serving (L2).
   */
  const pickOne = useCallback(async (item, key, { quiet = true } = {}) => {
    const meal = isSavedMeal(item);
    // A saved meal already added asks how much, rather than going in twice.
    const had = meal && key ? addedRef.current[key] : null;
    if (had && had.mealType === mealType && had.date === day) {
      setPortioning({ key, item });
      return;
    }
    const single = item && !meal && item.type !== 'household-meal';
    const prior = single && onUpdateLog ? priorFor(key) : null;
    if (prior) {
      await setServings(key, Math.round((Number(prior.servings) || 1) + 1), { asTap: true, quiet });
      return;
    }
    const written = await logFoods([item], mealType, key, { quiet });
    const ids = written?.perItem?.[0] || written?.logIds || [];
    if (key && (written?.ok ?? 0) > 0 && (single ? ids.length === 1 : meal && ids.length > 0)) {
      setAddedByKey((prev) => ({
        ...prev,
        [key]: { logIds: ids, servings: Number(item.portion ?? (meal ? 1 : item.servings)) || 1, name: item.name, mealType, date: day, whole: meal, ...(item.typedCalories ? { nutrition: item.nutrition } : {}) },
      }));
    }
  }, [onUpdateLog, priorFor, setServings, logFoods, mealType, day]);

  /**
   * A saved meal's other amount. It is several entries at their own servings,
   * so it is logged again at the new amount FIRST and the earlier ones are
   * taken out after: a failure never loses the food.
   */
  const changePortion = useCallback(async ({ key, item }, portion) => {
    setPortioning(null);
    const prior = addedRef.current[key];
    if (!prior || prior.servings === portion || !onUndo) return;
    const written = await logFoods([{ ...item, type: 'meal', portion, servings: portion }], prior.mealType, key);
    const ids = written?.perItem?.[0] || written?.logIds || [];
    if (!((written?.ok ?? 0) > 0 && ids.length)) return;
    let left = prior.logIds;
    if (beginWrite(key)) {
      try {
        const { deleted } = await runUndo(onUndo, prior.logIds);
        forgetDeleted(deleted);
        left = prior.logIds.filter((id) => !deleted.includes(id));
      } finally {
        endWrite();
      }
    }
    setAddedByKey((prev) => ({ ...prev, [key]: { ...prior, logIds: ids, servings: portion } }));
    if (left.length) sayError(null, `Couldn’t remove all of the earlier ${prior.name}. Delete what’s left from the log.`);
  }, [onUndo, logFoods, beginWrite, endWrite, forgetDeleted, sayError]);

  /** Part of a saved meal, straight from its chip. */
  const logPart = useCallback(({ key, item }, portion) => {
    setPortioning(null);
    return pickOne({ ...item, type: 'meal', portion, servings: portion }, key, { quiet: !chipToasts });
  }, [pickOne, chipToasts]);

  /** A food with no calories on file, carrying the ones she typed for it this sitting. */
  const withTyped = useCallback((food) => {
    const typedFor = caloriesUnknown(food) ? addedRef.current[identityOf(food)]?.nutrition : null;
    return typedFor ? { ...food, nutrition: typedFor, typedCalories: true } : food;
  }, []);

  const handlePick = useCallback((picked, key) => {
    const food = withTyped(picked);
    // She typed a weight this food can't be measured in ("150 g" of something
    // sold by the cup). Ask how much rather than log a guess; once it is in
    // the log, another tap is another serving, as on any row.
    // The same when its calories aren't on file: it must not go in as 0.
    if ((food.amountToConfirm && !priorFor(key)) || caloriesUnknown(food)) {
      setAdjusting(food);
      return undefined;
    }
    const servings = Number(food.requestedQuantity) > 0 ? Number(food.requestedQuantity) : 1;
    return pickOne({ ...food, servings, ...(isSavedMeal(food) && servings !== 1 ? { portion: servings } : {}) }, key);
  }, [pickOne, priorFor, withTyped]);

  /**
   * The quick picks: one food is a pick like a row; several go as one gesture.
   *
   * "SAME AS …" IS DONE AFTER ONE TAP (UX review 2026-11, B3). Heather taps
   * twice "to be sure"; rows and chips absorb that, but these cards copied
   * the whole meal again. Once one has written, it shows "Added" and a
   * second tap writes nothing (its Undo is the toast's and the ribbon's).
   */
  const handleQuick = useCallback(async (items, key) => {
    const whole = items?.length > 1 || items?.[0]?.type === 'household-meal';
    // A chip on the page has no row to say "Added": it gets the toast.
    const quiet = !chipToasts;
    if (!whole) return pickOne(items?.[0], key, { quiet });
    const found = key ? addedRef.current[key] : null;
    const prior = found && found.mealType === mealType && found.date === day ? found : null;
    if (prior && !prior.failed?.length) {
      if (!quiet) notify(`Already added to ${mealWord(mealType)} ✓`, { tone: 'info' });
      return null;
    }
    // A copy that partly failed is not "Added": the next tap writes only the
    // foods that didn't land, which is what "Try again" promised.
    const toWrite = prior ? prior.failed : items;
    const written = await logFoods(toWrite, mealType, key, { asOne: true, quiet });
    const perItem = written?.perItem
      || toWrite.map((_, i) => (written?.logIds?.[i] ? [written.logIds[i]] : []));
    const ids = perItem.flat().filter(Boolean);
    const failed = (written?.fail ?? 0) > 0 ? toWrite.filter((_, i) => !(perItem[i]?.length)) : [];
    if (key && (written?.ok ?? 0) > 0) {
      setAddedByKey((prev) => {
        const logIds = [...(prior ? prev[key]?.logIds || [] : []), ...ids];
        if (!logIds.length) return prev;
        return {
          ...prev,
          [key]: { logIds, servings: 1, name: items[0].name, mealType, date: day, whole: true, failed },
        };
      });
    }
    return written;
  }, [pickOne, logFoods, mealType, day, notify, chipToasts]);

  /** The row's or chip's "Make it N". */
  const handleMore = useCallback((key, count) => setServings(key, count, { quiet: !chipToasts }), [setServings, chipToasts]);

  // ── Describe-and-log ─────────────────────────────────────────────────
  /**
   * Send the sentence; the backend writes the log and tells us what landed.
   * `onDay` is the day it goes to: the one on screen, or the one she
   * confirmed when the words named another.
   */
  const runDescribe = useCallback(async (text, onDay, { spoken = null, askedDay = false } = {}) => {
    if (!text || !onDescribe) return;
    if (!beginWrite('describe')) return;
    onJustAdded?.(null);
    setDayAsk(null);
    setFailure(null);
    setQuestion(null);
    setResult(null);

    // Pressing Log it again on the same words after a failure or a Cancel is
    // a retry of that press, and keeps its key — the first try may have
    // written on the server after this end gave up on it (C2).
    const idempotencyKey = describeKey(text, onDay);
    const controller = new AbortController();
    describeAbort.current = controller;

    setThinking(true);
    try {
      // The meal the person picked (a meal card's "+ Add", or the chips)
      // rides along, so "two eggs" from Lunch's sheet lands in lunch.
      const response = await onDescribe(text, { mealType, idempotencyKey, date: onDay, signal: controller.signal });
      // It answered: whatever comes next is a new press.
      describeAnswered(text, onDay);
      const logged = response?.logged || [];
      const skipped = response?.skipped || [];
      const logIds = response?.logIds || [];

      if (response?.waiting) {
        // On the phone, under this press's key. Its row on Today says the rest.
        setQuery('');
        forgetDraft();
        for (const id of logIds) undoElsewhere.current.add(id);
        offerUndo(waitingMessage(sheetMealOnDay(mealWord(mealType), onDay, today, day)), logIds, { tone: 'info', onDeleted: forgetDeleted });
        onClose?.({ mealType });
        return;
      }

      if (logged.length === 0) {
        // The rails threw out everything, or there was nothing to read.
        const names = skipped.map((s) => s.name).filter(Boolean);
        setFailure(names.length
          ? { kind: 'nothing', message: `I couldn’t work out ${quoted(names)}. Try naming the food, like “chicken soup”.`, picks: names }
          : { kind: 'nothing', message: NOTHING_TO_LOG_MESSAGE });
        return;
      }

      // It has been logged — leaving it in the box is an invitation to log
      // it twice, and this path exists so nobody has to think about it.
      setQuery('');
      forgetDraft();
      // `loggedServings` is the multiplier actually written, which is what
      // the ribbon multiplies `calories_per_serving` by.
      setSession((prev) => [
        ...prev,
        ...logged.map((entry) => ({
          name: entry.name,
          logIds: entry.logId ? [entry.logId] : [],
          servings: entry.loggedServings ?? entry.servings ?? 1,
          nutrition: entry.nutrition,
          mealType: entry.mealType || mealType,
          date: onDay,
        }))
      ]);

      // One question, and only when it moves the day. It is attached to the
      // entry it asks about so answering can re-scale that log's macros.
      const questions = response?.questions || [];
      const asked = questions[0] || null;
      setQuestion(asked ? { ...asked, entry: logged.find((entry) => entry.logId === asked.logId) || null } : null);

      const landed = logged[0]?.mealType || mealType;
      const items = logged.map((row) => entryFromLogged(row, { mealType: landed, date: onDay, questions }));

      // The server heard a day we didn't ask about ("on monday" the client
      // pattern missed). It logged where it was told; offer the move.
      const serverDay = response?.dayHint ? resolveDayHint(response.dayHint, today) : null;
      const dayMove = !askedDay && serverDay && serverDay !== onDay
        ? { target: serverDay, words: (response?.dayWords || [])[0] || null }
        : null;

      const clean = skipped.length === 0 && !asked && !dayMove;
      if (clean) {
        // With a "Just added" strip there is no toast (L12): the strip says
        // what landed and has the Undo, and the snackbar sat on top of it,
        // covering its Undo and Done for ten seconds. Without one, the toast
        // is the only confirmation, so it keeps its Undo.
        // Either way its Undo is offered there, so closing the sitting must
        // not offer a second one for the same gesture (harness 48c).
        for (const id of [...logIds, ...logged.map((entry) => entry.logId)]) if (id) undoElsewhere.current.add(id);
        if (onJustAdded) {
          onJustAdded({ mealType: landed, date: onDay, items, heard: spoken });
        } else {
          offerUndo(addedMessage(landed, `${whatWasLogged(logged)} · ${cal((logged.length === 1 ? logged[0].calories : response?.totalCalories) || 0)}`), logIds, {
            tone: 'success',
            onDeleted: forgetDeleted
          });
        }
        // Which meal it landed in, so a caller with no sheet to close — the
        // composer built into the Food Log page — can bring it into view.
        onClose?.({ mealType: landed });
        return;
      }

      setResult({
        mealType: landed,
        date: onDay,
        items,
        heard: spoken,
        text,
        skipped: skipped.map((s) => s.name).filter(Boolean),
        what: whatWasLogged(logged),
        dayMove,
      });
    } catch (err) {
      // A 422 is a real answer ("no food in that"), not a fault. Everything
      // else keeps the words and says to tap again.
      setFailure(controller.signal.aborted ? { kind: 'stopped', message: CANCELLED_MESSAGE } : describeFailure(err));
    } finally {
      setThinking(false);
      endWrite();
    }
  }, [onDescribe, onJustAdded, onClose, mealType, today, day, offerUndo, forgetDeleted, forgetDraft, beginWrite, endWrite]);

  /** Log it: ask about the day first when the words name another one. */
  const pressLogIt = useCallback((spoken) => {
    // `spoken` is the microphone's transcript, handed straight in: the box's
    // `query` state has not caught up with it yet on this render.
    const text = String(typeof spoken === 'string' ? spoken : query).trim();
    if (!text || !onDescribe || inFlight.current) return;
    const said = detectDayWords(text);
    const target = said ? resolveDayHint(said.hint, today, { last: said.last }) : null;
    if (target && target !== day) {
      setFailure(null);
      setDayAsk({ text, target, words: said.words, spoken: typeof spoken === 'string' ? spoken : null });
      return;
    }
    runDescribe(text, day, { spoken: typeof spoken === 'string' ? spoken : null });
  }, [query, onDescribe, today, day, runDescribe]);

  // ── Speak it ─────────────────────────────────────────────────────────
  // The transcript goes into the box (so she can see what was heard) and
  // straight through describe-and-log, the same path typing takes.
  const pressRef = useRef(pressLogIt);
  pressRef.current = pressLogIt;
  const speech = useSpeechInput({
    onFinal: (text) => {
      setQuery(text);
      pressRef.current(text);
    }
  });
  const micAvailable = voice && speech.supported && Boolean(onDescribe);
  // Offline the speech service can't work, and its error said the microphone
  // was broken (L18). The mic stays visible, turned off, under "No signal".
  const micOff = !isOnline;
  const toggleMic = useCallback(() => {
    if (speech.listening) speech.stop();
    else speech.start();
  }, [speech]);

  // ── After a result ───────────────────────────────────────────────────
  /** Answering re-scales the log that was already written. */
  const answerQuestion = useCallback(async (asked, targetCalories) => {
    if (!onAdjustCalories || !asked?.entry) { setQuestion(null); return; }
    if (!beginWrite('portion')) return;
    try {
      const updated = await onAdjustCalories(
        asked.logId,
        asked.entry.nutrition,
        asked.entry.loggedServings ?? asked.entry.servings ?? 1,
        targetCalories
      );
      // `false` means nothing was written; saying "Updated" then was a lie.
      if (!updated) {
        sayError(null, 'Couldn’t update that. Try again.');
        return;
      }
      setSession((prev) => prev.map((item) => (
        item.logIds?.includes(asked.logId)
          ? { ...item, nutrition: { ...item.nutrition, calories_per_serving: targetCalories / (item.servings || 1) } }
          : item
      )));
      setResult((prev) => (prev ? {
        ...prev,
        items: prev.items.map((i) => (i.logId === asked.logId ? { ...i, calories: Math.round(targetCalories), estimated: false, reviewed: null, veryLarge: false } : i)),
      } : prev));
      notify(`Updated to ${cal(targetCalories)}`, { tone: 'success' });
    } catch (err) {
      sayError(err, 'Couldn’t update that. Try again.');
    } finally {
      setQuestion(null);
      endWrite();
    }
  }, [onAdjustCalories, notify, sayError, beginWrite, endWrite]);

  /** The ribbon's undos: same outcome toast, and only deleted rows leave. */
  const undoIds = useCallback(async (ids) => {
    if (!ids?.length || !onUndo) return { deleted: [], failed: [] };
    if (!beginWrite('undo')) return { deleted: [], failed: ids };
    try {
      const outcome = await runUndo(onUndo, ids);
      if (outcome.deleted.length && addedToast.current != null) {
        dismiss?.(addedToast.current);
        addedToast.current = null;
      }
      forgetDeleted(outcome.deleted);
      sayUndoOutcome(outcome.failed, undoIds);
      return outcome;
    } finally {
      endWrite();
    }
  }, [onUndo, forgetDeleted, sayUndoOutcome, dismiss, beginWrite, endWrite]);

  // A meal's several logs go together: it was one gesture, so it is one undo.
  const undoLast = useCallback(
    () => undoIds(session[session.length - 1]?.logIds || []),
    [session, undoIds]
  );

  /** The result card's Undo all (or one entry's Remove): when the last entry goes, her words come back. */
  const undoResult = useCallback(async (items) => {
    if (!result) return;
    const ids = (Array.isArray(items) ? items : result.items).map((i) => i.logId).filter(Boolean);
    const { deleted } = await undoIds(ids);
    const left = result.items.filter((i) => !deleted.includes(i.logId));
    if (left.length === 0) {
      setResult(null);
      setQuestion(null);
      setQuery(result.text || '');
    } else {
      setResult({ ...result, items: left });
    }
  }, [result, undoIds]);

  /** The ribbon's Done (L10): the sitting is over, and the sheet closes. */
  /**
   * THE SITTING'S UNDO OUTLIVES THE SHEET (review 2026-11-20). The ribbon
   * carries the only Undo for a tap, and it goes when the sheet closes — so
   * closing a sitting with something in it (Done, ✕, Back, leaving the page)
   * offers one toast with Undo for everything just added, as the suite rule
   * asks. The short "Added" toast it replaces is taken down.
   */
  const offerSittingUndo = useCallback((all) => {
    // Only what has no Undo elsewhere: a describe that closed the sheet
    // handed its entries to the "Just added" strip (Full) or to its own Undo
    // toast. Taps never reach the strip (logFoods clears it), so they stay.
    const items = all.filter((entry) => (entry.logIds || []).some((id) => !undoElsewhere.current.has(id)));
    const ids = items.flatMap((entry) => entry.logIds || []).filter((id) => !undoElsewhere.current.has(id));
    if (!ids.length) return;
    if (addedToast.current != null) {
      dismiss?.(addedToast.current);
      addedToast.current = null;
    }
    const what = sittingWhat(items);
    const oneMeal = items.every((entry) => entry.mealType === items[0].mealType);
    const still = ids.some(isLocalId) ? WAITING_TOO : '';
    offerUndo(`${oneMeal ? addedMessage(items[0].mealType, what) : `Added ✓ · ${what}`}${still}`, ids);
  }, [dismiss, offerUndo]);

  const sessionRef = useRef(session);
  sessionRef.current = session;
  const offerSittingUndoRef = useRef(offerSittingUndo);
  offerSittingUndoRef.current = offerSittingUndo;
  // The sheet closed some other way than Done: it unmounts with the sitting.
  useEffect(() => () => {
    const left = sessionRef.current;
    sessionRef.current = [];
    if (left.length) offerSittingUndoRef.current(left);
  }, []);

  const finishSession = useCallback(() => {
    const meal = session[session.length - 1]?.mealType ?? mealType;
    const left = session;
    sessionRef.current = [];
    setSession([]);
    setAddedByKey({});
    offerSittingUndo(left);
    onClose?.({ mealType: meal });
  }, [session, mealType, onClose, offerSittingUndo]);

  const finishResult = useCallback(() => {
    const meal = result?.mealType ?? mealType;
    setResult(null);
    setQuestion(null);
    setFixing(null);
    onClose?.({ mealType: meal });
  }, [result, mealType, onClose]);

  /** "Pick crackers": back to the box, the list open on that one word. */
  const pickFragment = useCallback((name) => {
    setResult(null);
    setFailure(null);
    setQuestion(null);
    setQuery(String(name || '').toLowerCase());
    requestAnimationFrame(() => inputRef.current?.focus?.());
  }, []);

  const moveResultDay = useCallback(async () => {
    if (!result?.dayMove || !onUpdateLog) return;
    if (!beginWrite('move')) return;
    const target = result.dayMove.target;
    try {
      const settled = await Promise.allSettled(result.items.map((i) => onUpdateLog(i.logId, { log_date: target })));
      const failed = settled.filter((s) => s.status === 'rejected' || s.value === false);
      if (failed.length) {
        sayError(failed[0]?.reason, "Couldn’t move that. Try again.");
        return;
      }
      setResult((prev) => (prev ? { ...prev, date: target, dayMove: null, items: prev.items.map((i) => ({ ...i, date: target })) } : prev));
      notify(`Moved to ${sheetDayWords(target, today, day)} ✓`, { tone: 'success' });
    } finally {
      endWrite();
    }
  }, [result, onUpdateLog, today, day, notify, sayError, beginWrite, endWrite]);

  /** An entry was edited, or gave its place to another (or took it back). */
  const swapResult = useCallback((outIds, entries) => {
    setResult((prev) => (prev ? { ...prev, items: swapEntries(prev.items, outIds, entries) } : prev));
    setQuestion((prev) => (outIds.includes(prev?.logId) ? null : prev));
    // The sitting's list adds up calories and holds the Undo.
    setSession((prev) => {
      const at = prev.findIndex((item) => item.logIds?.length === 1 && outIds.includes(item.logIds[0]));
      if (at < 0) return prev;
      const left = prev.filter((item) => !(item.logIds?.length === 1 && outIds.includes(item.logIds[0])));
      return [...left.slice(0, at), ...entries.map((e) => ({ ...e, logIds: [e.logId] })), ...left.slice(at)];
    });
  }, []);

  // The server checks a guess after it has answered, and may change it. The
  // card's row takes the new number and says so, as the strip does.
  const resultRef = useRef(result);
  useEffect(() => { resultRef.current = result; }, [result]);
  useEffect(() => onEstimateReviewed({
    apply: (review) => {
      // The sitting's list adds up calories, so it has to hear either way.
      setSession((prev) => prev.map((item) => (
        item.logIds?.length === 1 && item.logIds[0] === review.logId ? { ...item, nutrition: review.nutrition } : item
      )));
      setQuestion((prev) => (prev?.logId === review.logId ? null : prev));
      if (!resultRef.current?.items.some((i) => i.logId === review.logId)) return false;
      setResult((prev) => (prev ? {
        ...prev,
        items: prev.items.map((i) => (i.logId === review.logId ? entryAfterReview(i, review) : i)),
      } : prev));
      return true;
    },
    announce: (review) => notify(`${displayName(review.name)}: ${changedWords(review)}`, { tone: 'info', duration: 10000 }),
  }), [notify]);

  // ── Rendering ────────────────────────────────────────────────────────
  // This box says "No signal" itself, under the button. In the sheet (which
  // covers the page), or once there are words in it, that is the one offline
  // message: the app-wide banner and chip stay quiet (review 2026-11-27).
  useSaysOffline(offline && !result && (mode === 'dialog' || Boolean(typed)));
  // The day words in this sheet, in one style (L22).
  const dayWords = (d) => sheetDayWords(d, today, day);
  const status = useMemo(() => {
    if (offline && !failure && !thinking) return { text: OFFLINE_COMPOSER_MESSAGE, tone: 'strong', kind: 'offline' };
    if (thinking) return { text: slow ? STILL_WORKING_MESSAGE : 'I’m working out the calories.', tone: slow ? 'strong' : 'muted', kind: 'thinking' };
    if (failure) return { text: failure.message, tone: 'strong', kind: failure.kind === 'stopped' ? 'stopped' : 'failure' };
    if (typed && sentence && onDescribe) return { text: 'I’ll work out the calories. You can fix anything after.', tone: 'muted' };
    // A short name: the list under the button is the other way in. The
    // button itself stays "Log it" (review 2026-11-27).
    if (typed && onDescribe) return { text: 'Tap the one you had below, or Log it and I’ll work it out.', tone: 'muted' };
    return { text: null, tone: 'muted' };
  }, [offline, thinking, slow, failure, typed, sentence, onDescribe]);

  // "Egg added to lunch": the sitting's meal, when it is one meal on one day.
  const sessionWhere = session.length
    && session.every((e) => e.mealType === session[0].mealType && e.date === session[0].date)
    ? sheetMealOnDay(mealWord(session[0].mealType || mealType), session[0].date || day, today, day)
    : null;

  // The row whose Amount is open, when it is already in the log (B2).
  const adjustingAdded = adjusting ? addedByKey[identityOf(adjusting)] : null;
  const adjustingPrior = adjustingAdded?.logIds?.length === 1 ? adjustingAdded : null;

  // Four pill chips; the chosen one gets a soft blue wash and a blue edge
  // so "selected" reads without a filled block.
  const mealPicker = onMealTypeChange ? (
    <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap' }} role="group" aria-label="Which meal">
      {['breakfast', 'lunch', 'dinner', 'snack'].map((m) => (
        <Chip
          key={m}
          label={mealLabel(m)}
          onClick={() => onMealTypeChange(m)}
          disabled={busy}
          aria-pressed={m === mealType}
          variant="outlined"
          sx={{
            height: 44,
            borderRadius: 999,
            fontWeight: 700,
            fontSize: '0.875rem',
            borderWidth: 1.5,
            borderColor: (t) => t.palette.outline || t.palette.divider,
            color: 'text.primary',
            '& .MuiChip-label': { px: 1.5 },
            ...(m === mealType ? {
              bgcolor: (t) => alpha(t.palette.primary.main, t.palette.mode === 'dark' ? 0.2 : 0.1),
              borderColor: 'primary.main',
              '&&:hover, &&:focus': { bgcolor: (t) => alpha(t.palette.primary.main, t.palette.mode === 'dark' ? 0.28 : 0.16) },
            } : {}),
          }}
        />
      ))}
    </Box>
  ) : null;

  const pillButton = { minHeight: 48, fontWeight: 700, fontSize: '1rem', px: 2.5, boxShadow: 'none' };

  if (result) {
    // Entries that landed in different meals are named per row (L6); the
    // header then names only the day.
    const mixed = new Set(result.items.map((i) => i.mealType || result.mealType)).size > 1;
    const where = mixed
      ? (result.date === today ? 'today' : dayWords(result.date))
      : sheetMealOnDay(mealWord(result.mealType), result.date, today, day);
    return (
      <Box className={className} data-testid="result-card" sx={{ pb: 1 }}>
        <Box sx={{ borderTop: `1px solid ${theme.palette.divider}`, pt: 3 }}>
          <Typography component="h3" role="status" sx={{ display: 'flex', alignItems: 'center', gap: 1, fontSize: '1.375rem', fontWeight: 700, color: 'text.primary', mb: 0.5 }}>
            <AddedIcon sx={{ color: theme.palette.primary.main, fontSize: 28 }} aria-hidden />
            Added to {where}
          </Typography>
          {result.heard && (
            <Typography sx={{ fontSize: '1rem', color: 'text.secondary', mb: 1, overflowWrap: 'anywhere' }}>
              I heard: &ldquo;{result.heard}&rdquo;
            </Typography>
          )}
          <EntryList items={result.items} onFix={setFixing} busy={busy} showMeal={mixed} />

          <PortionQuestion question={question} busy={busy} onAnswer={answerQuestion} onDismiss={() => setQuestion(null)} />

          {result.skipped.length > 0 && (
            <Box sx={{ mt: 3 }} data-testid="partial">
              <Typography sx={{ fontSize: '1rem', color: 'text.primary', fontWeight: 600 }}>
                Added {result.what}. I couldn’t work out {quoted(result.skipped)}.
              </Typography>
              <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', mt: 2 }}>
                {result.skipped.map((name) => (
                  <Button key={name} variant="outlined" disabled={busy} onClick={() => pickFragment(name)} sx={{ ...pillButton, borderWidth: 2, '&:hover': { borderWidth: 2 } }}>
                    Pick {name.toLowerCase()}
                  </Button>
                ))}
              </Box>
            </Box>
          )}

          {result.dayMove && (
            <Box sx={{ mt: 3 }} data-testid="day-move">
              <Typography sx={{ fontSize: '1rem', color: 'text.primary', fontWeight: 600 }}>
                {result.dayMove.words ? <>You said &ldquo;{result.dayMove.words}&rdquo;. </> : null}
                This is in {dayWords(result.date)}’s log.
              </Typography>
              <Button variant="outlined" disabled={busy || !onUpdateLog} onClick={moveResultDay} sx={{ ...pillButton, mt: 1, borderWidth: 2, '&:hover': { borderWidth: 2 } }}>
                Move it to {dayWords(result.dayMove.target)}
              </Button>
            </Box>
          )}

          <Box sx={{ display: 'flex', gap: 2, mt: 4, alignItems: 'center' }}>
            <Button startIcon={<UndoIcon />} onClick={undoResult} disabled={busy || !onUndo} sx={{ ...pillButton, color: 'text.primary', px: 1.5 }}>
              Undo all
            </Button>
            <Box sx={{ flex: 1 }} />
            <Button variant="contained" onClick={finishResult} disabled={busy} data-testid="result-done" endIcon={<CheckIcon sx={{ fontSize: 18 }} aria-hidden />} sx={{ ...pillButton, minHeight: 52, px: 3.5 }}>
              Done
            </Button>
          </Box>
        </Box>

        {fixing && (
          <EntryEditor
            entry={fixing}
            onClose={() => setFixing(null)}
            onSwap={swapResult}
            onRemove={onUndo ? (item) => undoResult([item]) : undefined}
          />
        )}
      </Box>
    );
  }

  return (
    <Box className={className} sx={{ pb: session.length >= 1 ? 1 : 0 }}>
      <ComposerBox
        value={query}
        onChange={(e) => changeQuery(e.target.value)}
        onSubmit={() => (onDescribe ? pressLogIt() : null)}
        onMicClick={micAvailable ? toggleMic : undefined}
        micDisabled={micOff}
        listening={speech.listening}
        thinking={thinking}
        onCancel={() => describeAbort.current?.abort()}
        canLog={Boolean(typed) && Boolean(onDescribe) && !busy && !dayAsk}
        onBarcodeClick={onBarcodeClick}
        barcodeDisabled={busy}
        autoFocus={autoFocus || mode === 'dialog'}
        inputRef={inputRef}
        status={status.text}
        statusTone={status.tone}
        statusKind={status.kind}
        mealPicker={mealPicker}
      />

      {speech.listening && (
        <Box
          role="status"
          aria-live="polite"
          data-testid="mic-listening"
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: 1.5,
            mb: 2,
            px: 1.5,
            py: 1.5,
            border: `1px solid ${theme.palette.divider}`,
            borderRadius: '12px',
          }}
        >
          <Box
            aria-hidden
            sx={{
              width: 14,
              height: 14,
              borderRadius: '50%',
              bgcolor: theme.palette.primary.main,
              flexShrink: 0,
              animation: 'fgMicPulse 1.2s ease-in-out infinite',
              '@keyframes fgMicPulse': {
                '0%, 100%': { transform: 'scale(1)', opacity: 1 },
                '50%': { transform: 'scale(1.5)', opacity: 0.55 },
              },
              '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
            }}
          />
          <Box sx={{ minWidth: 0, flex: 1 }}>
            <Typography sx={{ fontWeight: 700, fontSize: '1.0625rem', color: 'text.primary' }}>
              Listening… say what you ate
            </Typography>
            {speech.interim && (
              <Typography sx={{ fontSize: '1rem', color: 'text.primary', overflowWrap: 'anywhere' }}>
                &ldquo;{speech.interim}&rdquo;
              </Typography>
            )}
          </Box>
          <Button variant="contained" onClick={speech.stop} sx={{ minHeight: 44, flexShrink: 0 }}>
            Done
          </Button>
        </Box>
      )}

      {failure?.kind === 'signed-out' && (
        <Box sx={{ mb: 2 }}>
          <SignInButton sx={{ minHeight: 48, px: 3 }} />
        </Box>
      )}

      {speech.errorText && (
        <Alert severity="info" onClose={speech.clearError} sx={{ mb: 1.5, fontSize: '1rem' }} data-testid="mic-error">
          {speech.error === 'denied' ? MIC_BLOCKED_MESSAGE : speech.errorText}
        </Alert>
      )}

      {/* Which day, before anything is written (Phase 3.17). */}
      {dayAsk && (
        <Box
          role="group"
          aria-labelledby="composer-day-question"
          data-testid="day-confirm"
          sx={{
            mb: 3,
            py: 3,
            borderTop: `1px solid ${theme.palette.divider}`,
          }}
        >
          <Typography id="composer-day-question" sx={{ fontSize: '1.0625rem', fontWeight: 700, color: 'text.primary', mb: 2 }}>
            Log this to {dayWords(dayAsk.target)}?
          </Typography>
          <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap' }}>
            <Button variant="contained" onClick={() => runDescribe(dayAsk.text, dayAsk.target, { spoken: dayAsk.spoken, askedDay: true })} sx={{ ...pillButton, minWidth: 96 }}>
              Yes
            </Button>
            <Button variant="outlined" onClick={() => runDescribe(dayAsk.text, day, { spoken: dayAsk.spoken, askedDay: true })} sx={{ ...pillButton, borderWidth: 2, '&:hover': { borderWidth: 2 } }}>
              No, {dayWords(day)}
            </Button>
          </Box>
        </Box>
      )}

      {/* "Pick crackers" when nothing at all could be logged. */}
      {failure?.picks?.length > 0 && (
        <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', mb: 3 }}>
          {failure.picks.map((name) => (
            <Button key={name} variant="outlined" disabled={busy} onClick={() => pickFragment(name)} sx={{ ...pillButton, borderWidth: 2, '&:hover': { borderWidth: 2 } }}>
              Pick {name.toLowerCase()}
            </Button>
          ))}
        </Box>
      )}

      {/* Asked only after the food is already in the log, and only when the
          spread is wide enough to matter. Ignoring it costs nothing. */}
      <PortionQuestion question={question} busy={busy} onAnswer={answerQuestion} onDismiss={() => setQuestion(null)} />

      {!typed && showQuickPicks && (
        <QuickPicks
          date={day}
          mealType={mealType}
          busy={busy}
          pendingKey={pendingKey}
          added={addedByKey}
          onPick={handleQuick}
          onMore={onUpdateLog ? handleMore : undefined}
          onPortion={onUndo ? (key, item) => setPortioning({ key, item }) : undefined}
          onPart={(key, item) => setPortioning({ key, item, logs: true })}
        />
      )}

      <UnifiedFoodSearch
        query={query}
        sentence={sentence}
        describeAvailable={Boolean(onDescribe)}
        ketoMode={ketoMode}
        dense={mode === 'dialog'}
        busy={busy}
        pendingKey={pendingKey}
        added={addedByKey}
        onPick={handlePick}
        onAdjust={(food) => (isSavedMeal(food) ? setPortioning({ key: identityOf(food), item: food }) : setAdjusting(withTyped(food)))}
        onCreateFood={onCreateFood}
      />

      <SessionRibbon
        items={session}
        where={sessionWhere}
        onUndoLast={onUndo ? undoLast : undefined}
        onDone={finishSession}
        busy={busy}
      />

      {portioning && (
        <MealPortionSheet
          name={portioning.item.name}
          calories={(portioning.item.nutrition || portioning.item.totalNutrition)?.calories_per_serving}
          portion={addedByKey[portioning.key]?.servings || 1}
          logs={portioning.logs}
          onClose={() => setPortioning(null)}
          onConfirm={(portion) => (portioning.logs ? logPart(portioning, portion) : changePortion(portioning, portion))}
        />
      )}

      <ServingSheet
        open={Boolean(adjusting)}
        food={adjusting}
        defaultMealType={adjustingPrior?.mealType || mealType}
        // Already added this sitting: the sheet changes that entry (B2).
        editing={adjustingPrior ? { servings: adjustingPrior.servings } : null}
        onClose={() => setAdjusting(null)}
        onConfirm={async (food, m) => {
          setAdjusting(null);
          const key = identityOf(food);
          // She typed the calories: kept for the next tap on the same row.
          const typedFor = food.typedCalories || caloriesUnknown(adjusting) ? { nutrition: food.nutrition } : {};
          if (await changeAmount(key, food, m)) return;
          const written = await logFoods([food], m, key);
          const ids = written?.perItem?.[0] || written?.logIds || [];
          // Now it is added: a second Amount changes it rather than adding.
          if (key && food.kind !== 'meal' && (written?.ok ?? 0) > 0 && ids.length === 1) {
            setAddedByKey((prev) => ({
              ...prev,
              [key]: { logIds: ids, servings: Number(food.servings) || 1, name: food.name, mealType: m, date: day, ...typedFor },
            }));
          }
        }}
      />
    </Box>
  );
};

export default FoodComposer;
