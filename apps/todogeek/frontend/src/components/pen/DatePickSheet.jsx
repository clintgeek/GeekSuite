/**
 * DatePickSheet — "pick a date" for one task, in one or two taps: the common
 * answers as buttons, any other day in the browser's own date input.
 * A bottom sheet on phones, a small centred window on desktop (GeekSheet).
 *
 * Ruled paper (2026-11-29, UX review §13), like the editor: it was the one
 * screen left in stock Material — outlined buttons and a boxed "Another day"
 * field with a floating label. Now the quick answers are lines of ink on
 * hairlines, and "Another day" is a small grey label above a date on a line,
 * with Move beside it. Not the day the task is already on; "No date" only for
 * a task that has one.
 */
import { useEffect, useId, useState } from 'react';
import { Box, Button, ButtonBase, InputBase } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import { format } from 'date-fns';
import { GeekSheet } from '@geeksuite/ui';
import { penOf } from '../../theme/pen';
import { dueDayKey } from '../../utils/dueDate';
import { quickDates } from '../../utils/penViews';
import { PRIVATE_LABEL } from '../../context/PrivacyContext';

export default function DatePickSheet({ task, onPick, onClose, now = new Date() }) {
  const theme = useTheme();
  const p = penOf(theme);
  const fieldId = useId();
  // The task, not its bare date: its hasDueTime flag says which day it is on.
  const current = task ? dueDayKey(task) : '';
  const [value, setValue] = useState('');
  useEffect(() => { setValue(current); }, [task, current]);
  const open = Boolean(task);

  const pick = (key, label) => {
    onPick?.(task, key, label);
    onClose?.();
  };

  return (
    <GeekSheet
      open={open}
      onClose={onClose}
      title="Move to…"
      // A private task's words are never repeated here (D5): this sheet is
      // open on a phone as often as on a desktop, over the same shared screen.
      description={task?.private === true ? PRIVATE_LABEL : task?.content}
      maxWidth="xs"
    >
      <Box sx={{ display: 'grid', pb: 2 }}>
        <Box component="ul" data-quick-dates sx={{ m: 0, p: 0, listStyle: 'none', borderTop: `1px solid ${p.rule}` }}>
          {/* Not the day it is already on: "Today" for a task due today moved nothing. */}
          {quickDates(now).filter((q) => q.key !== current).map((q) => (
            <Box component="li" key={q.label} sx={{ borderBottom: `1px solid ${p.rule}` }}>
              <ButtonBase
                onClick={() => pick(q.key, `Moved to ${q.label.split(' · ')[0].toLowerCase()}.`)}
                sx={{
                  width: '100%', minHeight: 48, px: 1, justifyContent: 'flex-start', textAlign: 'left',
                  fontSize: '1rem', fontWeight: 500, color: p.ink,
                  '&:hover, &.Mui-focusVisible': { backgroundColor: p.fill },
                  '&.Mui-focusVisible': { outline: `2px solid ${p.ink}`, outlineOffset: -2 },
                }}
              >
                {q.label}
              </ButtonBase>
            </Box>
          ))}
        </Box>
        <Box
          component="form"
          onSubmit={(e) => { e.preventDefault(); if (value) pick(value, `Moved to ${format(new Date(`${value}T12:00:00`), 'EEE d MMM')}.`); }}
          sx={{ display: 'flex', gap: 3, alignItems: 'flex-end', mt: 4 }}
        >
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Box component="label" htmlFor={fieldId} sx={{ display: 'block', fontSize: '0.8125rem', fontWeight: 600, color: p.grey, lineHeight: '18px' }}>
              Another day
            </Box>
            <InputBase
              id={fieldId}
              type="date"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              data-another-day
              sx={{
                width: '100%', fontSize: '1rem', color: p.ink, borderBottom: `1px solid ${p.rule}`,
                '&.Mui-focused': { borderBottomColor: p.ink, boxShadow: `inset 0 -1px 0 ${p.ink}` },
                '& input': { boxSizing: 'border-box', minHeight: 44, py: 1.5, '&:focus-visible': { outline: 'none' } },
                '& input::-webkit-calendar-picker-indicator': { cursor: 'pointer' },
              }}
            />
          </Box>
          <Button type="submit" variant="contained" disabled={!value} sx={{ minHeight: 44, px: 4 }}>Move</Button>
        </Box>
        {current && (
          <Button
            onClick={() => pick(null, 'Date removed.')}
            sx={{ minHeight: 44, mt: 2, px: 1, color: p.grey, fontWeight: 600, justifySelf: 'start', textDecoration: 'underline', textUnderlineOffset: '3px' }}
          >
            No date
          </Button>
        )}
      </Box>
    </GeekSheet>
  );
}
