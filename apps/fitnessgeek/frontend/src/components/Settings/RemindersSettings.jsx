/**
 * Settings › Reminders: a switch and a time for each meal and each time of day
 * with medication. Everything is off until it is turned on here, and turning
 * one on is the only time notification permission is asked. The stored
 * `notifications.*` settings are not consent and are not read.
 *
 * A medication row shows only for a time of day that has something scheduled
 * (not stopped, not "only when needed"), or that is already on. No
 * medication is ever named.
 *
 * Saves as it changes, one value at a time, through `setFitnessReminders`.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Box, Button, CircularProgress, FormControlLabel, Switch, TextField, Typography } from '@mui/material';
import { GeekErrorState } from '@geeksuite/ui';
import { LabelPanel } from '../primitives';
import SaveNote, { useSaveNote } from './SaveNote.jsx';
import { SWITCH_ROW } from './switchRow.js';
import usePushReminders from '../../hooks/usePushReminders.js';
import { useToday } from '../../hooks/useToday.js';
import { remindersService } from '../../services/remindersService.js';
import { medsService } from '../../services/medsService.js';
import { MED_SLOTS, scheduleOn } from '../../utils/medSchedule.js';
import logger from '../../utils/logger.js';

const COULDNT = 'Couldn’t save that. Try again.';
const COULDNT_DEVICE = 'Couldn’t turn reminders on for this device. Try again.';
const TYPING_PAUSE_MS = 800;

const MEALS = [['breakfast', 'Breakfast'], ['lunch', 'Lunch'], ['dinner', 'Dinner']];

const NOTICES = {
  'ios-install': ['reminders-ios', 'On an iPhone or iPad, FitnessGeek has to be on your Home Screen first. In Safari, tap Share, then Add to Home Screen. Open it from there and turn reminders on.'],
  unsupported: ['reminders-unsupported', 'This browser can’t show reminders. Use Chrome on Android, or on an iPhone add FitnessGeek to your Home Screen.'],
  denied: ['reminders-blocked', 'Notifications are blocked for FitnessGeek, so reminders can’t reach this device. Allow them in your browser’s settings for this site (on an iPhone: Settings, Notifications, FitnessGeek), then come back here.'],
  'server-off': ['reminders-server-off', 'Reminders aren’t set up on the server yet.'],
};

const quiet = { color: 'text.secondary', fontSize: '0.9375rem' };

/** The times of day that have something scheduled, as the gateway counts them. */
function slotsWithMeds(meds, today) {
  const slots = new Set();
  for (const med of meds) {
    if (med.deleted_at) continue;
    const { kind, times } = scheduleOn(med, today);
    if (kind !== 'daily' && kind !== 'some_days') continue;
    for (const slot of times.length ? times : ['morning']) slots.add(slot);
  }
  return slots;
}

const anyOn = (prefs) => Object.values(prefs).some((group) => Object.values(group).some((r) => r?.on));

/** The time of one reminder: saved after a pause, on leaving it, or on leaving the page. */
function TimeField({ label, value, onSave }) {
  const [draft, setDraft] = useState(value);
  const pending = useRef(null);
  const timer = useRef(null);
  const save = useRef(onSave);
  save.current = onSave;
  useEffect(() => { setDraft(value); }, [value]);

  const flush = useCallback(() => {
    clearTimeout(timer.current);
    const next = pending.current;
    pending.current = null;
    if (next) save.current(next);
  }, []);

  useEffect(() => {
    const onHide = () => { if (document.visibilityState === 'hidden') flush(); };
    document.addEventListener('visibilitychange', onHide);
    return () => { document.removeEventListener('visibilitychange', onHide); flush(); };
  }, [flush]);

  return (
    <TextField
      type="time"
      label="Time"
      value={draft}
      onChange={(e) => {
        const next = e.target.value;
        setDraft(next);
        clearTimeout(timer.current);
        pending.current = /^\d\d:\d\d$/.test(next) && next !== value ? next : null;
        if (pending.current) timer.current = setTimeout(flush, TYPING_PAUSE_MS);
      }}
      onBlur={() => { if (!draft) setDraft(value); flush(); }}
      inputProps={{ 'aria-label': `${label} reminder time` }}
      InputLabelProps={{ shrink: true }}
      sx={{ width: 180, mb: 2 }}
    />
  );
}

export default function RemindersSettings() {
  const push = usePushReminders();
  const today = useToday();
  const note = useSaveNote();
  const [prefs, setPrefsState] = useState(null);
  const [failed, setFailed] = useState(false);
  const [meds, setMeds] = useState(null);
  const [medsFailed, setMedsFailed] = useState(false);
  const [busy, setBusy] = useState(null);
  const [dismissed, setDismissed] = useState(false);

  // The newest choices, for work queued behind an earlier save.
  const latest = useRef(null);
  const setPrefs = useCallback((next) => { latest.current = next; setPrefsState(next); }, []);
  const patchPrefs = useCallback((group, name, change) => {
    const all = latest.current;
    setPrefs({ ...all, [group]: { ...all[group], [name]: { ...all[group][name], ...change } } });
  }, [setPrefs]);

  // One write at a time, in the order they were tapped.
  const queue = useRef(Promise.resolve());
  const enqueue = useCallback((job) => {
    queue.current = queue.current.then(job).catch((err) => logger.error('Reminders:', err));
  }, []);

  const load = useCallback(() => {
    setFailed(false);
    remindersService.getReminders().then(setPrefs).catch((err) => {
      logger.error('Error loading reminders:', err);
      setFailed(true);
    });
  }, [setPrefs]);

  useEffect(() => {
    load();
    medsService.list()
      .then((list) => setMeds(Array.isArray(list) ? list : []))
      .catch(() => { setMeds([]); setMedsFailed(true); });
  }, [load]);

  const dropDeviceIfAllOff = async () => {
    if (anyOn(latest.current)) return;
    // Nothing is sent with everything off, so a failure here is only logged.
    try { await push.unsubscribe(); } catch (err) { logger.warn('Could not remove this device', err); }
  };

  const toggle = (group, name, on) => {
    const key = `${group}.${name}`;
    // Asked here, inside the tap, and only when turning one on.
    const permission = on ? push.askPermission() : null;
    note.clear();
    setDismissed(false);
    setBusy(key);
    enqueue(async () => {
      try {
        if (on) {
          const answer = await permission;
          if (answer !== 'granted') {
            setDismissed(answer === 'default');
            return;
          }
        }
        patchPrefs(group, name, { on });
        if (on) {
          try {
            await push.subscribe();
          } catch (err) {
            logger.error('Error subscribing this device:', err);
            patchPrefs(group, name, { on: false });
            note.failed(key, COULDNT_DEVICE);
            return;
          }
        }
        try {
          await remindersService.setReminders({ [group]: { [name]: { on } } });
          note.saved(key);
        } catch (err) {
          logger.error('Error saving a reminder:', err);
          patchPrefs(group, name, { on: !on });
          note.failed(key, COULDNT);
        }
        await dropDeviceIfAllOff();
      } catch (err) {
        logger.error('Error asking for notifications:', err);
        note.failed(key, COULDNT_DEVICE);
      } finally {
        setBusy(null);
      }
    });
  };

  const saveTime = (group, name, at) => {
    const key = `${group}.${name}`;
    const before = latest.current[group][name].at;
    patchPrefs(group, name, { at });
    enqueue(async () => {
      try {
        await remindersService.setReminders({ [group]: { [name]: { at } } });
        note.saved(key);
      } catch (err) {
        logger.error('Error saving a reminder time:', err);
        patchPrefs(group, name, { at: before });
        note.failed(key, COULDNT);
      }
    });
  };

  const sendHere = () => {
    const permission = push.askPermission();
    note.clear();
    setBusy('here');
    enqueue(async () => {
      try {
        if (await permission === 'granted') await push.subscribe();
      } catch (err) {
        logger.error('Error subscribing this device:', err);
        note.failed('here', COULDNT_DEVICE);
      } finally {
        setBusy(null);
      }
    });
  };

  const notice = NOTICES[push.device];

  const row = (group, name, label) => {
    const key = `${group}.${name}`;
    const { on, at } = prefs[group][name];
    return (
      <Box key={key}>
        <FormControlLabel
          control={(
            <Switch
              checked={on}
              // Off can always be chosen; on only where it could arrive.
              disabled={busy === key || (!on && push.device !== 'ready')}
              onChange={(e) => toggle(group, name, e.target.checked)}
            />
          )}
          label={<Typography sx={{ fontWeight: 600 }}>{label}</Typography>}
          labelPlacement="start"
          sx={SWITCH_ROW}
        />
        {on && <TimeField label={label} value={at} onSave={(next) => saveTime(group, name, next)} />}
        <SaveNote note={note} for={key} sx={{ mt: 0, mb: 2 }} />
      </Box>
    );
  };

  const body = () => {
    if (failed) {
      return <GeekErrorState title="Couldn’t load your reminders" description="Try again." onRetry={load} />;
    }
    if (!prefs || !meds) {
      return (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 2 }}>
          <CircularProgress size={24} aria-label="Loading reminders" />
        </Box>
      );
    }
    const scheduled = slotsWithMeds(meds, today);
    const medRows = MED_SLOTS.filter(({ slot }) => scheduled.has(slot) || prefs.meds[slot].on);
    return (
      <>
        <Typography sx={quiet}>
          A notification at the time you pick, only if it isn’t logged or ticked yet.
        </Typography>
        {notice && (
          <Typography role="status" data-testid={notice[0]} sx={{ mt: 2, fontWeight: 600, fontSize: '0.9375rem' }}>
            {notice[1]}
          </Typography>
        )}
        {push.device === 'ready' && push.subscribed === false && !busy && anyOn(prefs) && (
          <Box data-testid="reminders-not-here" sx={{ mt: 2 }}>
            <Typography sx={quiet}>These aren’t coming to this device yet.</Typography>
            <Button variant="tonal" onClick={sendHere} sx={{ minHeight: 44, mt: 2 }}>Send them here</Button>
          </Box>
        )}
        <SaveNote note={note} for="here" />
        <Box sx={{ mt: 2 }}>
          {MEALS.map(([name, label]) => row('meals', name, label))}
          {medRows.map(({ slot, label }) => row('meds', slot, `${label} medication`))}
        </Box>
        {medsFailed && <Typography sx={quiet}>Couldn’t check your medications, so their reminders may be missing here.</Typography>}
        {dismissed && (
          <Typography role="status" sx={{ mt: 2, fontWeight: 600, fontSize: '0.9375rem' }}>
            Notifications weren’t allowed, so that reminder stayed off. Turn it on again to be asked again.
          </Typography>
        )}
      </>
    );
  };

  return (
    <LabelPanel title="Reminders" titleComponent="h2" id="reminders" data-testid="settings-reminders">
      {body()}
    </LabelPanel>
  );
}
