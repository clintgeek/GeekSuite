import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { OFFLINE_MESSAGE, transportMessage } from '../utils/errorMessage.js';
import { medsService } from '../services/medsService.js';
import { canTickOn, medSlotsOn } from '../utils/medSchedule.js';
import { useToday } from './useToday.js';

/**
 * The medication ticks for one day on Today: one for each time of day that
 * has something due (`medSlotsOn`), each ticking every medication in it.
 *
 * `toggleSlot('morning')` writes one dose log per medication, together
 * (`POST /meds/:id/logs`; a tick is `taken: true`, an untick `taken: false`,
 * and the latest answer is the answer). The row shows the new state at once.
 * If any of the writes fails, the row goes back to unticked with a plain
 * error, and the day's ticks are read again, so what is on screen is what is
 * saved and never half of it.
 *
 * Ticks are written for today and yesterday only (`canTickOn`). On any other
 * day there are no rows and nothing is read.
 *
 * `unknown`: the day's ticks could not be read. An empty box would say "not
 * taken" and invite a second dose, so callers show "couldn't check" instead.
 * Ticks read earlier don't stand in for it: a write whose answer was lost may
 * have changed them since.
 */
const asArray = (value) => (Array.isArray(value) ? value : Array.isArray(value?.data) ? value.data : []);

export function useMedsToday(dateArg) {
  const today = useToday();
  const date = dateArg || today;
  const tickable = canTickOn(date, today);
  const [meds, setMeds] = useState([]);
  const [logs, setLogs] = useState([]);
  // The day the held dose logs were READ for (null: no good read yet).
  const [logsFor, setLogsFor] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(null);
  // { slot, message }: the row it belongs under.
  const [error, setError] = useState(null);
  const [version, setVersion] = useState(0);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  // Asked for by her: what went wrong before is no longer the news.
  const retry = useCallback(() => { setError(null); reload(); }, [reload]);

  useEffect(() => {
    if (!tickable) {
      setLoading(false);
      return undefined;
    }
    let cancelled = false;
    setLoading(true);
    Promise.allSettled([medsService.list(), medsService.getLogsByDate(date)]).then(([m, l]) => {
      if (cancelled) return;
      // A failed list read keeps what was there.
      if (m.status === 'fulfilled') setMeds(asArray(m.value));
      if (l.status === 'fulfilled') {
        setLogs(asArray(l.value));
        setLogsFor(date);
      } else {
        setLogs([]);
        setLogsFor(null);
      }
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, [date, tickable, version]);

  // A day moved to has no error from the day before it.
  useEffect(() => { setError(null); }, [date]);

  const unknown = tickable && !loading && logsFor !== date;
  const slots = useMemo(
    () => (tickable && (logsFor === date || unknown) ? medSlotsOn(meds, logsFor === date ? logs : [], date) : []),
    [tickable, meds, logs, logsFor, unknown, date],
  );
  const slotsRef = useRef(slots);
  slotsRef.current = slots;

  // Rows with writes on their way: a second tap before they answer is ignored.
  const inFlight = useRef(new Set());

  const toggleSlot = useCallback(async (slot) => {
    const row = slotsRef.current.find((s) => s.slot === slot);
    if (!row || inFlight.current.has(slot)) return false;
    inFlight.current.add(slot);
    const taken = !row.checked;
    // Some may be ticked already (older data): only the rest are written.
    const targets = row.meds.filter((m) => m.taken !== taken);
    // Sorts after everything already loaded, so it is "the latest answer".
    const stamp = new Date().toISOString();
    const optimistic = targets.map((m) => ({ medication_id: m.medId, time_of_day: slot, taken, created_at: stamp, _optimistic: true }));
    setLogs((prev) => [...prev, ...optimistic]);
    setSaving(slot);
    setError(null);
    try {
      const results = await Promise.allSettled(
        targets.map((m) => medsService.log(m.medId, { date, time_of_day: slot, taken })),
      );
      const failed = results.find((r) => r.status === 'rejected');
      if (failed) {
        // All of it comes off the screen, then the truth is read again.
        setLogs((prev) => prev.filter((log) => !optimistic.includes(log)));
        const offline = transportMessage(failed.reason) === OFFLINE_MESSAGE;
        setError({ slot, message: offline ? OFFLINE_MESSAGE : `Couldn’t save your ${row.label.toLowerCase()}. Try again.` });
        reload();
        return false;
      }
      setLogs((prev) => prev.map((log) => {
        const i = optimistic.indexOf(log);
        return i < 0 ? log : { ...log, ...(results[i].value || {}), _optimistic: false };
      }));
      return true;
    } finally {
      inFlight.current.delete(slot);
      setSaving((current) => (current === slot ? null : current));
    }
  }, [date, reload]);

  return { slots, date, loading, unknown, saving, error, toggleSlot, reload: retry };
}

export default useMedsToday;
