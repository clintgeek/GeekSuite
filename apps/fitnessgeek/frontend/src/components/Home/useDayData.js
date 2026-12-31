import { useCallback, useEffect, useRef, useState } from 'react';
import { weekdayIndexOf } from '@geeksuite/utils';
import { fitnessGeekService } from '../../services/fitnessGeekService.js';
import { goalsService } from '../../services/goalsService.js';
import { weightService } from '../../services/weightService.js';
import { bpService } from '../../services/bpService.js';
import { streakService } from '../../services/streakService.js';
import { weightStatView } from '../Dashboard/weightStatView.js';
import { newestReading } from '../../utils/checkIns.js';
import { saveDay, savedDay } from '../../offline/savedDay.js';
import { onReach, knownOffline } from '../../offline/unreachable.js';
import { forgetSent, onFoodSent } from '../../offline/foodQueue.js';
import { forgetRecentLogs } from '../../hooks/useRecentLogs.js';
import { PATIENCE_MS } from '../../offline/freshOrSaved.js';

/**
 * Everything Today reads for the day on screen (DOCS/ONE_APP_PLAN.md §1).
 *
 * Two kinds of read. The day's FOOD (its summary and its logs) belongs to
 * `day`, the day on screen. Everything else (the plan, the weight and blood
 * pressure rows, Garmin's steps, the streak) belongs to `today`, the real
 * one, whichever day is being looked at.
 *
 * The TARGET is the day's own. The plan can hold a different number for each
 * weekday, and its answer carries all seven plus every number set by hand for
 * one date, so another day takes its own from the plan already read
 * (`targetsFor`); no new request. Only the
 * current plan is stored: a past day is measured against what today's plan
 * says for that weekday, not the plan it had then.
 *
 * So a food write, and moving to another day, re-ask only the two food reads
 * and reuse the rest: the refresh used to re-fire all eight, five of them
 * live Garmin calls (SUITE_REVIEW_2026-11 FitnessGeek #5).
 *
 * A failed read is not an empty day (review L1). During a fleet restart, or
 * on a weak signal, the day's reads fail; each read that fails keeps what
 * was on screen for the same day, one that never succeeded stays unknown
 * (`known`), and `loadProblem` says so. Yesterday's meals are never shown as
 * today's: while the day on screen has not answered yet, `loading` is true.
 *
 * THE LAST COPY OF EACH DAY is on the phone (offline/savedDay.js). When the
 * server can't be reached, or is slow, that copy is drawn (`readAt` says how
 * old it is) and the reads carry on; while they fail they are tried again by
 * themselves. A day with no copy is unknown, never empty.
 *
 * Fast taps on the day arrows can let a slow answer for Tuesday arrive after
 * Wednesday's; only the newest read may write the page (B19).
 */

// Wraps a service call so a missing method (or a sync throw) lands in
// allSettled as a rejection instead of escaping it.
const safe = (fn) => Promise.resolve().then(fn);
// Indexes of the reads a food write, or another day, can change: the day's
// summary (0) and its logs (4).
const FOOD_READS = new Set([0, 4]);
// Newest weight / BP rows asked for. Today's check-ins and the latest
// reading are all the page shows; a day never holds anywhere near this many.
const RECENT_ROWS = 20;
const GOALS = 1;
const LOGS = 4;
// While the day couldn't be read, it is asked for again this often.
const RETRY_MS = 30000;
// Some reads getting through while others fail must not turn into a loop.
const SOONEST_RETRY_MS = 5000;

const rowsOf = (res) => {
  const d = res?.data ?? res;
  return Array.isArray(d) ? d : [];
};
// The streak query answers through apiService's envelope: { success, data }.
// No number in the answer is unknown (null), never "0 days" (overnight
// 2026-11-29: a failed read used to wipe a 12-day streak to 0 on screen).
const streakDays = (res) => {
  const body = res?.data ?? res;
  const raw = body?.currentStreak;
  if (raw == null || raw === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
};
// Today's steps from the watch: a count above zero, or none. The tile only
// shows for a count (a person without a watch never sees an empty one).
const stepsOf = (garmin) => {
  const n = Number(garmin?.steps);
  return Number.isFinite(n) && n > 0 ? n : null;
};
// The targets for `day`: the number set by hand for that very date if there is
// one, else its weekday's slot of the Monday-first week. Today itself takes the
// gateway's `today`, the only one that could carry the day's activity.
// `plan` is the weekday's own number, so a changed day can say what it was
// changed from. No `day_overrides` in the answer is simply no changed days.
const targetsFor = (payload, day, today) => {
  if (!payload) return { targets: null, plan: null, changed: false };
  const index = weekdayIndexOf(day);
  const slot = payload.weekly?.[index] ?? null;
  const own = (Array.isArray(payload.day_overrides) ? payload.day_overrides : []).find((d) => d?.date === day);
  if (own) return { targets: own, plan: slot, changed: true };
  const isToday = day === today && (payload.todayIndex == null || payload.todayIndex === index);
  const targets = isToday ? payload.today ?? slot : slot ?? payload.today ?? null;
  return { targets, plan: slot, changed: false };
};
const num = (v) => (typeof v === 'number' && !Number.isNaN(v) ? Math.round(v) : null);

const EMPTY_DATA = {
  calories: { consumed: 0, goal: 0 },
  netCarbs: 0,
  // A goal of 0 is "no target": the rows say what was eaten and nothing it
  // is measured against. They used to fall back to 150 / 250 / 65 g, targets
  // nobody set, whenever the plan couldn't be read.
  macros: {
    protein: { current: 0, goal: 0 },
    carbs: { current: 0, goal: 0 },
    fat: { current: 0, goal: 0 },
  },
  stats: {
    weight: { value: '—', unit: '', caption: '' },
    bloodPressure: { systolic: null, diastolic: null, trend: null, trendValue: '' },
    steps: { value: null, trend: null, trendValue: '' },
    streak: { value: null },
  },
};

export function useDayData({ day, today, onError }) {
  // The day the data on screen belongs to; null until the first answer.
  const [shownDay, setShownDay] = useState(null);
  const [logs, setLogs] = useState([]);
  // null = couldn't be read, and nothing from before (todayStrip leaves it out).
  const [checkIns, setCheckIns] = useState({ weights: null, bloodPressures: null });
  // Which reads have succeeded. A read that fails keeps the last good value
  // for the same day; one that has never succeeded is unknown, and the page
  // never draws "nothing" from it.
  const [known, setKnown] = useState({ day: null, today: null, logs: false, summary: false, goals: false });
  const [loadProblem, setLoadProblem] = useState(false);
  // When the food on screen was read from the server, by this page or an earlier one.
  const [readAt, setReadAt] = useState(null);
  // The saved copy is on screen and the server hasn't answered yet.
  const [checking, setChecking] = useState(false);
  const [data, setData] = useState(EMPTY_DATA);
  const [proteinBasis, setProteinBasis] = useState(null);
  // The target without, and the extra for, today's activity.
  const [allowance, setAllowance] = useState({ base: 0, add: 0 });
  // `changed`: the shown day's number was set by hand. `planGoal`: the plan's
  // own number for that weekday (0 = none).
  const [dayTarget, setDayTarget] = useState({ changed: false, planGoal: 0 });

  const shownRef = useRef({ day: null, today: null });
  // The last settled answer of every read, for this `today`.
  const lastReadsRef = useRef(null);
  // The last plan that was read, and the `today` it was read on: { today, payload }.
  const lastPlanRef = useRef(null);
  const seqRef = useRef(0);
  const startedRef = useRef(0);
  // The load must not re-run because a callback changed identity.
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const load = useCallback(async ({ foodOnly = false } = {}) => {
    const seq = ++seqRef.current;
    const since = Date.now();
    startedRef.current = since;
    let answered = false;

    // Puts a set of answers on screen, the server's or the saved ones.
    const apply = (results, at) => {
      const [summaryResult, goalsResult, weightResult, garminResult, logsResult, streakResult, weightsResult, bpsResult] = results;

      const value = (r) => (r.status === 'fulfilled' ? r.value : null);
      const ok = (r) => r.status === 'fulfilled';
      const logsOk = ok(logsResult);
      const summaryOk = ok(summaryResult);
      const goalsOk = ok(goalsResult);

      // What's on screen is this day's: a failed read may keep it.
      const sameDay = shownRef.current.day === day;
      const sameToday = shownRef.current.today === today;
      shownRef.current = { day, today };

      // A failed check-in read keeps what today already showed (null if
      // nothing), so a blip never turns "Weighed ✓" into "Weigh in +".
      setCheckIns((prev) => ({
        weights: ok(weightsResult) ? rowsOf(value(weightsResult)) : (sameToday ? prev.weights : null),
        bloodPressures: ok(bpsResult) ? rowsOf(value(bpsResult)) : (sameToday ? prev.bloodPressures : null),
      }));
      setKnown((prev) => ({
        day,
        today,
        logs: logsOk || (prev.day === day && prev.logs),
        summary: summaryOk || (prev.day === day && prev.summary),
        goals: goalsOk || (prev.today === today && prev.goals),
      }));
      // The reads that decide what the card and the meals say.
      setLoadProblem(!logsOk || !summaryOk || !goalsOk);
      if (logsOk && summaryOk) setReadAt(at);

      if (logsOk) setLogs(rowsOf(value(logsResult)));
      else if (!sameDay) setLogs([]);

      const summary = value(summaryResult)?.data || value(summaryResult) || null;
      // The plan is the one source of the target. A plan that answered with
      // no number means no target: the summary's `calorieGoal` is not asked,
      // it still holds a removed plan's. A failed read keeps today's last plan.
      if (goalsOk) {
        const derived = value(goalsResult);
        lastPlanRef.current = { today, payload: derived?.data || derived || null };
      } else if (lastPlanRef.current?.today !== today) {
        lastPlanRef.current = null;
      }
      const payload = lastPlanRef.current?.payload || null;
      const { targets, plan: planDay, changed } = targetsFor(payload, day, today);
      setDayTarget({ changed, planGoal: num(planDay?.target_calories) ?? 0 });
      setProteinBasis(payload?.rules?.protein_basis || null);
      setAllowance({
        base: Math.round(targets?.base_calories || 0),
        add: Math.round(targets?.activity_add_kcal || 0),
      });

      const weight = value(weightResult)?.data ? weightStatView(value(weightResult).data) : null;
      // The newest reading by when it was taken, not the first row of the day.
      const bp = newestReading(rowsOf(value(bpsResult)));
      const garmin = value(garminResult);
      const streak = value(streakResult);

      setData((prev) => {
        // A failed read keeps the last good value, for this day only.
        const keep = (isOk, fresh, old, empty) => (isOk ? fresh : sameDay ? old : empty);
        // A target the plan didn't give is no target (0), not a made-up one.
        const goal = num(targets?.target_calories ?? targets?.calories ?? payload?.calories?.daily) ?? 0;
        let bpTrend = 'normal';
        let bpTrendValue = '';
        if (bp && (bp.systolic >= 140 || bp.diastolic >= 90)) { bpTrend = 'up'; bpTrendValue = 'High'; }
        else if (bp && (bp.systolic < 90 || bp.diastolic < 60)) { bpTrend = 'down'; bpTrendValue = 'Low'; }
        const freshMacros = {
          protein: { current: summary?.totals?.protein_grams || 0, goal: num(targets?.protein_g ?? payload?.fixed?.protein_g) ?? 0 },
          carbs: { current: summary?.totals?.carbs_grams || 0, goal: num(targets?.carbs_g) ?? 0 },
          fat: { current: summary?.totals?.fat_grams || 0, goal: num(targets?.fat_g ?? payload?.fixed?.fat_g) ?? 0 },
        };
        const garminOk = ok(garminResult);
        const streakOk = ok(streakResult);
        return {
          calories: { consumed: keep(summaryOk, summary?.totals?.calories || 0, prev.calories.consumed, 0), goal },
          netCarbs: keep(summaryOk, summary?.totals?.net_carbs_grams || 0, prev.netCarbs, 0),
          macros: keep(summaryOk, freshMacros, prev.macros, freshMacros),
          stats: {
            weight: weight || prev.stats.weight,
            bloodPressure: bp
              ? { systolic: bp.systolic, diastolic: bp.diastolic, trend: bpTrend, trendValue: bpTrendValue }
              : prev.stats.bloodPressure,
            // Steps belong to today. A read that answered with no count is no
            // count; a failed one keeps today's last count, and never carries
            // yesterday's into a new morning (a PWA resumed overnight used to
            // show last night's total as "of 8,000 today").
            steps: garminOk
              ? { value: stepsOf(garmin), trend: null, trendValue: '' }
              : (sameToday ? prev.stats.steps : EMPTY_DATA.stats.steps),
            streak: { value: streakOk ? streakDays(streak) : (sameToday ? prev.stats.streak.value : null) },
          },
        };
      });
    };

    const paintSaved = async () => {
      const kept = await savedDay(day);
      if (!kept || answered || seq !== seqRef.current || shownRef.current.day === day) return;
      const { logs: keptLogs, answers, today: keptToday } = kept.value;
      // The check-ins, the steps and the streak are the day they were read on's.
      const usable = (i) => i === LOGS || FOOD_READS.has(i) || i === GOALS || keptToday === today;
      apply(answers.map((answer, i) => (
        answer && usable(i) ? { status: 'fulfilled', value: i === LOGS ? keptLogs : answer.value } : { status: 'rejected' }
      )), kept.savedAt);
      setChecking(true);
      setShownDay(day);
    };
    const timer = shownRef.current.day === day ? null : setTimeout(paintSaved, knownOffline() ? 0 : PATIENCE_MS);

    try {
      const cached = foodOnly && lastReadsRef.current?.today === today ? lastReadsRef.current.results : null;
      const reads = [
        () => fitnessGeekService.getDailySummary(day),
        () => goalsService.getDerivedMacros(),
        () => weightService.getWeightStats(),
        // `today` (local) — NOT the no-argument form: the containers run
        // UTC, and an evening dashboard asked Garmin about tomorrow.
        () => fitnessGeekService.getGarminDaily(today),
        () => fitnessGeekService.getLogsForDate(day),
        () => streakService.getLoginStreak(),
        // The newest few only: "Weighed today", "BP today" and the latest
        // reading — not every row ever (review 2026-11 #1).
        () => weightService.getWeightLogs({ limit: RECENT_ROWS }),
        () => bpService.getBPLogs({ limit: RECENT_ROWS }),
      ];
      // After a load that failed, what it couldn't read is asked for again.
      const hadProblem = cached && [0, GOALS, LOGS].some((i) => cached[i].status === 'rejected');
      const reuse = (i) => cached && !FOOD_READS.has(i) && !(hadProblem && cached[i].status === 'rejected');
      const settled = await Promise.allSettled(reads.map((fn, i) => (reuse(i) ? null : safe(fn))));
      // A newer read owns the page; this answer is for a day no longer shown.
      if (seq !== seqRef.current) return;
      const results = settled.map((r, i) => (reuse(i) ? cached[i] : r));
      const read = (i) => results[i].status === 'fulfilled';
      // Nothing of this day on screen, and no answer: the saved copy first.
      if (!read(LOGS) || !read(0)) await paintSaved();
      if (seq !== seqRef.current) return;
      answered = true;
      lastReadsRef.current = { today, results };
      apply(results, since);
      setChecking(false);
      if (read(LOGS) && read(0)) {
        const answers = results.map((result, i) => (read(i) ? { value: i === LOGS ? null : result.value } : null));
        saveDay(day, { logs: rowsOf(results[LOGS].value), answers, today });
      }
    } catch (err) {
      console.error('Error loading the day:', err);
      if (seq === seqRef.current) onErrorRef.current?.(err);
    } finally {
      clearTimeout(timer);
      if (seq === seqRef.current) setShownDay(day);
    }
  }, [day, today]);

  // Another day on screen asks for that day's food only; the first load, and
  // a new "today", ask for everything.
  useEffect(() => {
    load({ foodOnly: lastReadsRef.current?.today === today });
  }, [load, today]);

  // Couldn't be read: ask again now and then, and whenever there is a reason to.
  useEffect(() => {
    if (!loadProblem) return undefined;
    const again = () => { if (document.visibilityState !== 'hidden' && navigator.onLine !== false) load(); };
    const every = setInterval(again, RETRY_MS);
    const offReach = onReach(() => { if (Date.now() - startedRef.current > SOONEST_RETRY_MS) again(); });
    window.addEventListener('online', again);
    document.addEventListener('visibilitychange', again);
    return () => {
      clearInterval(every);
      offReach();
      window.removeEventListener('online', again);
      document.removeEventListener('visibilitychange', again);
    };
  }, [loadProblem, load]);

  // Food that was waiting has gone: its real rows, with their numbers.
  useEffect(() => onFoodSent(() => { forgetRecentLogs(); load({ foodOnly: true }); }), [load]);
  // …and once those are on screen, the waiting ones stop being drawn.
  useEffect(() => { if (readAt) forgetSent(readAt); }, [readAt]);

  const reload = useCallback(() => load(), [load]);
  const reloadFood = useCallback(() => load({ foodOnly: true }), [load]);

  return {
    loading: shownDay !== day,
    logs,
    data,
    known,
    loadProblem,
    readAt,
    checking,
    checkIns,
    proteinBasis,
    allowance,
    dayTarget,
    reload,
    reloadFood,
  };
}

export default useDayData;
