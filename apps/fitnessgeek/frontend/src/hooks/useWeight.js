import { useState, useEffect } from 'react';
import { utcDateString, localDateString } from '@geeksuite/utils';
import { currentAverage } from '../components/Weight/weightTrend.js';
import { weightService } from '../services/weightService';
// Legacy goals removed
import { settingsService } from '../services/settingsService.js';
import logger from '../utils/logger.js';
import { errorMessage } from '../utils/errorMessage.js';

export const useWeight = () => {
  const [weightLogs, setWeightLogs] = useState([]);
  const [weightGoal, setWeightGoal] = useState(null);
  // The goal could not be READ (which is not "there is no goal").
  const [goalLoadFailed, setGoalLoadFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // Load weight data. `silent` refreshes in place: a reload after a save must
  // not flip `loading`, or the page swaps to its spinner, unmounts the open
  // dialog and scrolls the user back to the top for a one-row change.
  const loadWeightData = async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    try {
      // Load weight logs from database
      const response = await weightService.getWeightLogs();
      if (response.success) {
        setWeightLogs(response.data);
      } else {
        setAutoCloseMessage("Couldn’t load your weights. Try again.", setError);
      }

      // Load goals from settings wizard (legacy removed)
      try {
        const settingsResp = await settingsService.getSettings();
        const settingsData = settingsResp?.data || settingsResp?.data?.data || settingsResp;
        // Debug: log settings payload
        try {
          // Avoid logging huge trees – keep concise in dev
          logger.debug('[useWeight] settings keys:', Object.keys(settingsData || {}));
        } catch (e) {
          logger.warn('[useWeight] Failed to log settings');
        }
        // Support multiple possible nesting/keys for weight_goal
        const wgRaw = settingsData?.weight_goal
          || settingsData?.goals?.weight_goal
          || settingsData?.wizard?.weight_goal
          || settingsData?.fitness?.weight_goal;

        // `ratePerWeek` was never mapped, so WeightProgress read `undefined`:
        // "Goal: 0.0 lbs/week", and a NaN days-ahead that made every goal
        // "On track" while tinting the projection card as off track. Stored
        // rates are magnitudes (a loss plan saves `1`), so the sign comes
        // from the direction of the goal.
        const signedRate = (rate, start, target) => {
          const r = Number(rate);
          if (!Number.isFinite(r) || r === 0) return null;
          const dir = Math.sign((Number(target) || 0) - (Number(start) || 0)) || 1;
          return dir * Math.abs(r);
        };

        const mapWeightGoal = (wgCandidate) => {
          if (!wgCandidate) return null;
          const enabled = (wgCandidate.enabled ?? wgCandidate.is_active ?? true) === true;
          const startWeight = wgCandidate.start_weight ?? wgCandidate.startWeight ?? null;
          const targetWeight = wgCandidate.target_weight ?? wgCandidate.targetWeight ?? null;
          const startDate = wgCandidate.start_date ?? wgCandidate.startDate ?? null;
          const goalDate = wgCandidate.estimated_end_date ?? wgCandidate.goal_date ?? wgCandidate.goalDate ?? null;
          return { enabled, startWeight, targetWeight, startDate, goalDate, ratePerWeek: signedRate(wgCandidate.ratePerWeek, startWeight, targetWeight) };
        };

        // Map both weight_goal and nutrition_goal, prefer the one with usable data
        const wgMapped = mapWeightGoal(wgRaw);
        const ng = settingsData?.nutrition_goal;
        const ngMapped = ng ? {
          enabled: Boolean(ng.enabled),
          startWeight: ng.start_weight ?? null,
          targetWeight: ng.target_weight ?? null,
          startDate: ng.start_date ?? null,
          goalDate: ng.estimated_end_date ?? null,
          ratePerWeek: signedRate(ng.weight_change_rate, ng.start_weight, ng.target_weight),
        } : null;

        logger.debug('[useWeight] mapped goal candidates');

        // Choose goal source. Two stores can each hold a goal: `weight_goal`
        // (the Weight page's goal wizard) and `nutrition_goal` (the Calorie
        // Wizard, which also sets a start and target weight). When both are
        // usable, the one STARTED MOST RECENTLY wins — it is the goal the
        // user set last. This used to prefer weight_goal unconditionally, so
        // on 2026-09-23 a goal from April (start 307.5, the last weigh-in
        // before a nine-month gap) outranked the plan Chef had just made
        // (start 318.6), and the tracker measured him from a stale number.
        //
        // Compared by DAY, and a tie goes to nutrition_goal (2026-11-18). The
        // quick target saves its goal weight there with today's date only
        // ("2026-11-18" = UTC midnight), so by milliseconds a weight_goal
        // stamped later the same day ("…T15:00Z") or dated in the future beat
        // the goal she had just set. nutrition_goal is the store the app
        // writes; nothing writes weight_goal any more. A start in the future
        // counts as today: a goal can't have started later than now.
        const usable = (g) => g && (g.enabled || (g.startWeight != null && g.targetWeight != null));
        const today = localDateString(new Date());
        //
        // nutrition_goal.start_date is a CALENDAR DAY the gateway's Date
        // scalar sends as UTC midnight ("2026-11-18T00:00:00.000Z"): it is
        // read as its UTC day. Read on the local calendar, west of UTC it was
        // the day before, and the stale weight_goal won again (review
        // 2026-11-20). weight_goal.startDate is a String that may be an
        // instant, so it is read on the local calendar.
        const startDay = (g, { calendarDay = false } = {}) => {
          const raw = g?.startDate;
          if (!raw) return '';
          const day = /^\d{4}-\d{2}-\d{2}$/.test(String(raw)) ? String(raw) : (() => {
            const d = new Date(raw);
            if (!Number.isFinite(d.getTime())) return '';
            return calendarDay ? utcDateString(d) : localDateString(d);
          })();
          return day > today ? today : day;
        };
        let mapped = null;
        const wgUsable = usable(wgMapped);
        const ngUsable = usable(ngMapped);
        if (wgUsable && ngUsable) {
          mapped = startDay(ngMapped, { calendarDay: true }) >= startDay(wgMapped) ? ngMapped : wgMapped;
        } else if (wgUsable) mapped = wgMapped;
        else if (ngUsable) mapped = ngMapped;

        if (mapped && mapped.enabled) {
          setWeightGoal(mapped);
        } else {
          setWeightGoal(null);
        }
        setGoalLoadFailed(false);
      } catch (goalsError) {
        // A failed read keeps the goal that was on screen. Clearing it drew
        // "No weight goal yet" (and offered to set one) after every refresh
        // that hit a blip, e.g. the reload behind a saved weigh-in.
        logger.error('Error loading weight goals:', goalsError);
        setGoalLoadFailed(true);
      }
    } catch (error) {
      setAutoCloseMessage(errorMessage(error, "Couldn’t load your weights. Try again."), setError);
      logger.error('Error loading weight data:', error);
    } finally {
      if (!silent) setLoading(false);
    }
  };

  // Add weight log
  const addWeightLog = async (weightData) => {
    try {
      const response = await weightService.createWeightLog({
        weight_value: weightData.value,
        log_date: weightData.date
      });

      if (response.success && response.data) {
        // Reload weight data to get the updated list
        await loadWeightData({ silent: true });
        setAutoCloseMessage('Saved. Thanks for checking in.', setSuccess);
        return true;
      }
      // The form that called this shows the failure inline; no second toast.
      return false;
    } catch (error) {
      logger.error('Error adding weight log:', error);
      // Rethrown so the form can say why in plain words (errorMessage).
      throw error;
    }
  };

  // Edit a past weight (value and note; the day is the row and stays put).
  //
  // Resolves true only when the server hands back the row it saved.
  // `apiService.put` answers `{ success: true, data: null }` when a mutation
  // resolves to null, so `success` alone would call a save that wrote nothing
  // a success — the failure-that-looks-like-success this app keeps finding.
  // A rejection propagates so the dialog can show the server's reason.
  const updateWeightLog = async (logId, data) => {
    const response = await weightService.updateWeightLog(logId, {
      weight_value: data.weight_value,
      notes: data.notes ?? '',
    });
    if (!response?.success || !response?.data?.id) {
      logger.error('Weight update returned no row:', response);
      return false;
    }
    // Show the saved row at once, then refresh behind it.
    setWeightLogs((prev) => prev.map((l) => (l.id === logId ? { ...l, ...response.data } : l)));
    await loadWeightData({ silent: true });
    setAutoCloseMessage('Saved. Thanks for checking in.', setSuccess);
    return true;
  };

  // Delete weight log. Resolves true only when the server says it deleted
  // something: `deleteFitnessWeight` answers a Boolean, which apiService
  // wraps as `{ success: true, data: false }` when nothing was removed — that
  // used to read as "deleted successfully". The page owns the toast, since
  // it carries an Undo (see `restoreWeightLog`).
  const deleteWeightLog = async (logId) => {
    try {
      const response = await weightService.deleteWeightLog(logId);

      if (response?.success && response.data !== false) {
        // Drop the row at once, then refresh behind it.
        setWeightLogs((prev) => prev.filter((l) => l.id !== logId));
        await loadWeightData({ silent: true });
        return true;
      }
      setAutoCloseMessage("Couldn’t remove that weight. Try again.", setError);
      return false;
    } catch (error) {
      setAutoCloseMessage(errorMessage(error, "Couldn’t remove that weight. Try again."), setError);
      logger.error('Error deleting weight log:', error);
      return false;
    }
  };

  // Undo of a delete: re-create the row from what was on screen — same day,
  // value and note. It comes back as a new row (a delete can't hand back the
  // old id). Resolves true or false; never throws.
  const restoreWeightLog = async (log) => {
    try {
      const response = await weightService.createWeightLog({
        weight_value: Number(log.weight_value),
        log_date: utcDateString(log.log_date),
        ...(log.notes ? { notes: log.notes } : {}),
      });
      if (!response?.success || !response?.data) {
        setAutoCloseMessage('Couldn’t undo — try again', setError);
        return false;
      }
      await loadWeightData({ silent: true });
      setAutoCloseMessage('Undone ✓', setSuccess);
      return true;
    } catch (error) {
      logger.error('Error restoring weight log:', error);
      setAutoCloseMessage(errorMessage(error, 'Couldn’t undo — try again'), setError);
      return false;
    }
  };

  // Current weight = the 7-day trailing mean at the latest log, not the
  // latest raw reading (BODY_DATA_PLAN §0). WeightProgress's "% complete" and
  // "to go" are measured from it, and the chart's line ends on the same
  // number — so one water day no longer moves the progress bar by 2 lb.
  const getCurrentWeight = () => {
    if (weightLogs.length === 0) {
      // If no logs exist, use start weight from goals
      return weightGoal && weightGoal.enabled ? weightGoal.startWeight : null;
    }
    // The one "now" every "to go" measures from (review D-3).
    return currentAverage(weightLogs);
  };

  // Clear messages
  const clearSuccessMessage = () => setSuccess('');
  const clearErrorMessage = () => setError('');

  // Auto-close messages after 3 seconds
  const setAutoCloseMessage = (message, setMessage) => {
    setMessage(message);
    setTimeout(() => {
      setMessage('');
    }, 3000);
  };

  // Load data on mount
  useEffect(() => {
    loadWeightData();
  }, []);

  return {
    // State
    weightLogs,
    weightGoal,
    goalLoadFailed,
    loading,
    error,
    success,
    currentWeight: getCurrentWeight(),

    // Actions
    addWeightLog,
    updateWeightLog,
    deleteWeightLog,
    restoreWeightLog,
    loadWeightData,
    clearSuccessMessage,
    clearErrorMessage,
    setAutoCloseMessage
  };
};