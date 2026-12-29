import React from 'react';
import { Checkbox, FormControlLabel } from '@mui/material';

/**
 * Asked wherever a person changes an entry's calories, because the change can
 * mean two things: the number was wrong, or this one was a different size.
 * The caller picks the likelier answer; this shows it and lets them change it.
 */
export default function RememberNumber({ checked, onChange, disabled = false, sx }) {
  return (
    <FormControlLabel
      control={<Checkbox checked={checked} onChange={(e) => onChange(e.target.checked)} disabled={disabled} />}
      label="Use this number next time too"
      sx={{ minHeight: 44, '& .MuiFormControlLabel-label': { fontSize: '1rem' }, ...sx }}
    />
  );
}
