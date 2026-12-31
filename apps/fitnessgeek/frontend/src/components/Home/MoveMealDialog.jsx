import React, { useState } from 'react';
import { Box, Button, FormControl, InputLabel, MenuItem, Select } from '@mui/material';
import { useGeekDialogFullScreen } from '@geeksuite/ui';
import PremiumDialog from '../primitives/PremiumDialog.jsx';
import DateField from '../primitives/DateField.jsx';
import { thumbSaveProps } from '../BloodPressure/thumbSave.jsx';
import { MEAL_ORDER } from '../../theme/theme.jsx';
import { mealLabel } from '../../utils/plainWords.js';

/** Where a whole logged meal goes: a day and a meal. */
export default function MoveMealDialog({ group, day, busy = false, onClose, onMove }) {
  const fullScreen = useGeekDialogFullScreen();
  const [date, setDate] = useState(day);
  const [mealType, setMealType] = useState(group.mealType);
  const unchanged = date === day && mealType === group.mealType;
  const close = () => { if (!busy) onClose(); };

  return (
    <PremiumDialog
      open
      onClose={close}
      title={`Move ${group.name || `${group.logs.length} foods`}`}
      maxWidth="xs"
      {...thumbSaveProps({
        fullScreen,
        save: (
          <Button variant="contained" disabled={busy || !date || unchanged} onClick={() => onMove({ date, mealType })}>
            {busy ? 'Moving…' : 'Move'}
          </Button>
        ),
        cancel: <Button onClick={close} disabled={busy}>Cancel</Button>,
      })}
    >
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 4, pt: 2 }}>
        <DateField label="Day" value={date} onChange={setDate} fullWidth />
        <FormControl size="small" fullWidth>
          <InputLabel id="move-meal-type-label">Which meal</InputLabel>
          <Select labelId="move-meal-type-label" label="Which meal" value={mealType} onChange={(e) => setMealType(e.target.value)}>
            {MEAL_ORDER.map((type) => (
              <MenuItem key={type} value={type}>{mealLabel(type)}</MenuItem>
            ))}
          </Select>
        </FormControl>
      </Box>
    </PremiumDialog>
  );
}
