import React from 'react';
import { Box, Button, Typography } from '@mui/material';
import { Surface } from '../primitives';
import SignInButton from '../FoodSearch/SignInButton.jsx';
import { mealOnDayShort } from '../FoodLog/dayWords.js';
import { displayName } from '../FoodSearch/entries.js';
import { mealWord } from '../../utils/plainWords.js';

/** What became of a waiting entry the server wouldn't take, or only took part of. */
export function noticeWords({ op, kind, what, mealType, date, missed }, today) {
  const meal = mealWord(mealType);
  const where = date && date !== today ? mealOnDayShort(meal, date, today) : meal;
  if (kind === 'partial') return `I added “${what}” to ${where}, but couldn’t work out ${missed.join(', ')}.`;
  if (op === 'describe') return `I couldn’t find a food in “${what}”, so nothing was added to ${where}.`;
  if (op === 'copyMeal') return `That meal couldn’t be copied to ${where}. It may have been changed or removed since.`;
  return `${displayName(what)} couldn’t be added to ${where}. It may have been deleted since you tapped it.`;
}

/**
 * Said on Today until it is read: food that was waiting and could not be
 * logged (nothing is ever dropped in silence), and food that waits for a
 * sign-in.
 */
export default function WaitingNotices({ notices = [], needsSignIn = false, waiting = 0, today, onDismiss, onSayAgain }) {
  if (!notices.length && !(needsSignIn && waiting)) return null;
  const row = { display: 'flex', flexDirection: 'column', gap: 2 };
  return (
    <>
      {needsSignIn && waiting > 0 && (
        <Surface role="status" data-testid="waiting-sign-in" sx={row}>
          <Typography sx={{ fontSize: '1rem', lineHeight: 1.4 }}>
            Some food is waiting to be sent. It’s safe on this phone. Sign in and it will go.
          </Typography>
          <Box><SignInButton /></Box>
        </Surface>
      )}
      {notices.map((notice) => (
        <Surface key={notice.id} role="status" data-testid="not-logged" sx={row}>
          <Typography sx={{ fontSize: '1rem', lineHeight: 1.4, overflowWrap: 'anywhere' }}>{noticeWords(notice, today)}</Typography>
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 2 }}>
            {notice.op === 'describe' && (
              <Button variant="outlined" onClick={() => onSayAgain(notice)} sx={{ minHeight: 44, fontWeight: 700 }}>
                {notice.kind === 'partial' ? 'Add the rest' : 'Say it another way'}
              </Button>
            )}
            <Button onClick={() => onDismiss(notice.id)} sx={{ minHeight: 44, fontWeight: 700 }}>OK</Button>
          </Box>
        </Surface>
      ))}
    </>
  );
}
