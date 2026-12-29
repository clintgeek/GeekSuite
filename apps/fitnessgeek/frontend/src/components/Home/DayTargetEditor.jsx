import React, { useEffect, useState } from 'react';
import { Alert, Box, Button, TextField } from '@mui/material';
import { settingsService } from '../../services/settingsService.js';
import { fmt } from '../../utils/plainWords.js';

/**
 * "Change today's target": one number and Save, inside Today's "Protein, carbs
 * and fat". It is for the day on screen and no other: it writes one entry, by
 * date, to the plan's `day_overrides`, never below the plan's safe minimum.
 * The plan's week is untouched; that is changed in the calorie plan. It used
 * to write the weekday's slot, so a birthday Friday raised every Friday.
 *
 * "Back to your plan's number" takes the entry out again, and so does saving
 * the plan's own number.
 *
 * @param {string} day the calendar day, YYYY-MM-DD
 * @param {number} goal the day's target now
 * @param {number} planGoal what the plan says for that weekday
 * @param {boolean} changed the day already has its own number
 */
export default function DayTargetEditor({ day, isToday = true, goal = 0, planGoal = 0, changed = false, onSaved }) {
  const [input, setInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(null);
  const [failed, setFailed] = useState(false);
  const typed = Math.round(Number(input));

  useEffect(() => {
    if (goal > 0) setInput(String(Math.round(goal)));
  }, [goal]);

  // `calories` null takes the day's own number away.
  const write = async (calories) => {
    setSaving(true);
    setSaved(null);
    setFailed(false);
    try {
      const resp = await settingsService.getSettings();
      const ng = (resp?.data || resp)?.nutrition_goal;
      // No plan came back, or it was removed meanwhile: stop. The list is
      // written whole, so writing without having read it would drop the other
      // days that were changed.
      if (!ng || ng.enabled === false) throw new Error('The calorie plan could not be read');
      const others = (ng.day_overrides || [])
        .filter((o) => o.date !== day)
        .map((o) => ({ date: o.date, calories: o.calories }));
      const kept = calories === null ? null : Math.max(ng.min_safe_calories || 1200, calories);
      const own = kept === null || kept === Math.round(planGoal) ? [] : [{ date: day, calories: kept }];
      await settingsService.updateSettings({ nutrition_goal: { day_overrides: [...others, ...own] } });
      if (kept !== null) setInput(String(kept));
      const which = isToday ? 'Today' : 'This day';
      setSaved(
        kept === null ? `${which} is back to your plan’s number`
          : kept > calories ? `Saved as ${fmt(kept)}, the lowest your plan goes`
            : `${which}’s target saved`,
      );
      await onSaved?.();
    } catch (e) {
      console.error('Failed to update the day’s calorie target', e);
      setFailed(true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Box id="calorie-goal-panel" data-testid="day-target-editor">
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 3 }}>
        <TextField
          label={isToday ? 'Change today’s target' : 'Change this day’s target'}
          type="number"
          inputProps={{ inputMode: 'decimal' }}
          size="small"
          value={input}
          onChange={(e) => { setInput(e.target.value); setSaved(null); }}
          sx={{ flex: 1, minWidth: 0 }}
        />
        <Button variant="outlined" onClick={() => write(typed)} disabled={saving || !(typed > 0)} sx={{ minHeight: 44, textTransform: 'none', fontWeight: 600 }}>
          Save
        </Button>
      </Box>
      {changed && (
        <Button
          variant="text"
          onClick={() => write(null)}
          disabled={saving}
          data-testid="day-target-clear"
          sx={{ mt: 1, ml: -2, px: 2, minHeight: 44, textTransform: 'none', fontWeight: 600 }}
        >
          {planGoal > 0 ? `Back to your plan’s number (${fmt(planGoal)})` : 'Back to your plan’s number'}
        </Button>
      )}
      {saved && <Alert severity="success" sx={{ mt: 3 }}>{saved}</Alert>}
      {failed && <Alert severity="error" sx={{ mt: 3 }}>Couldn’t save that. Try again.</Alert>}
    </Box>
  );
}
