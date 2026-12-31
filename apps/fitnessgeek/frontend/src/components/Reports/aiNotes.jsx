import React from 'react';
import { Typography } from '@mui/material';

/**
 * "A note on your week" — the one name for what the AI writes, which is one
 * closed row on Today since 2026-12 (UX review
 * 2026-10-17, D-11). Reports and the Home card used four "coach" names
 * between them, and no panel said what it was written from, when, or that
 * it can be wrong. These helpers say all three, the same way everywhere.
 */

export const AI_NOTES_NAME = 'A note on your week';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * "from your last 7 days of food logs": what the note was really written
 * from. `what` names the logs, so a food note never claims the rest.
 */
export function lastDaysSource(days, what = 'logs') {
  const n = Number(days);
  if (n === 1) return `from your last day of ${what}`;
  return `from your last ${n} days of ${what}`;
}

/**
 * When it was written: "9:40 AM" today, "Oct 16, 9:40 PM" on another day
 * (the same clock style as the rest of the app).
 * Panels are cached for hours, so an evening note can still be up next
 * morning — and then the time alone would be a fib.
 */
export function writtenAt(generatedAt, now = new Date()) {
  if (!generatedAt) return null;
  const d = generatedAt instanceof Date ? generatedAt : new Date(generatedAt);
  if (Number.isNaN(d.getTime())) return null;
  const h = d.getHours();
  const time = `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
  const sameDay = d.getFullYear() === now.getFullYear()
    && d.getMonth() === now.getMonth()
    && d.getDate() === now.getDate();
  return sameDay ? time : `${MONTHS[d.getMonth()]} ${d.getDate()}, ${time}`;
}

/**
 * "Written by AI from your last 7 days of food logs · 9:40 AM · It can be wrong —
 * check the numbers above."
 */
export function aiFooterText({ source, generatedAt, now } = {}) {
  const when = writtenAt(generatedAt, now);
  return [
    `Written by AI ${source}`,
    when,
    'It can be wrong — check the numbers above.',
  ].filter(Boolean).join(' · ');
}

/** The footer line an AI note ends with. */
export function AINoteFooter({ source, generatedAt, sx }) {
  return (
    <Typography
      data-testid="ai-note-footer"
      sx={{ color: 'text.secondary', fontSize: '0.75rem', lineHeight: 1.5, mt: 1.5, ...sx }}
    >
      {aiFooterText({ source, generatedAt })}
    </Typography>
  );
}
