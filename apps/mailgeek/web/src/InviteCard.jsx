import React from 'react';
import { Box, Typography } from '@mui/material';
import EventOutlinedIcon from '@mui/icons-material/EventOutlined';
import { useAirmail } from './theme/airmail.js';

const DAY = { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' };
const TIME = { hour: 'numeric', minute: '2-digit' };

/**
 * A moment of an invite as a Date to format, and whether it has a time.
 *   'utc'  an instant: shown in this device's own time.
 *   'wall' a clock time somewhere (or nowhere named): shown as written, never shifted.
 *   'date' a whole day.
 */
function moment(value, kind) {
  if (typeof value !== 'string') return null;
  if (kind === 'utc') { const d = new Date(value); return Number.isNaN(d.getTime()) ? null : { d, timed: true }; }
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(value);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] || 0), Number(m[5] || 0));
  return Number.isNaN(d.getTime()) ? null : { d, timed: kind !== 'date' && m[4] != null };
}

/** "Thu, 17 Dec 2026, 6:00 PM – 7:30 PM (Europe/London)", in the reader's own language. */
export function inviteWhen(invite, locale) {
  const start = moment(invite?.start, invite?.kind);
  if (!start) return '';
  const end = moment(invite.end, invite.kind);
  const day = (x) => x.d.toLocaleDateString(locale, DAY);
  const time = (x) => x.d.toLocaleTimeString(locale, TIME);
  const sameDay = end && end.d.toDateString() === start.d.toDateString();
  let text;
  if (!start.timed) {
    // An all-day event ends on the morning after its last day.
    const last = end ? new Date(end.d.getFullYear(), end.d.getMonth(), end.d.getDate() - 1) : null;
    text = last && last > start.d ? `${day(start)} – ${day({ d: last })}` : day(start);
  } else if (!end || end.d <= start.d) text = `${day(start)}, ${time(start)}`;
  else if (sameDay) text = `${day(start)}, ${time(start)} – ${time(end)}`;
  else text = `${day(start)}, ${time(start)} – ${day(end)}, ${time(end)}`;
  // A clock time written for somewhere else is not this device's time: say whose it is.
  return invite.kind === 'wall' && invite.tz ? `${text} (${invite.tz})` : text;
}

/** A calendar invite, read only (DAILY_USE_SPEC D4): what, when, where, who from. */
export default function InviteCard({ invite }) {
  const a = useAirmail();
  if (!invite) return null;
  const when = inviteWhen(invite);
  if (!when) return null;
  const who = invite.organizer ? (invite.organizer.name || invite.organizer.address) : '';
  const row = (label, value) => (value ? (
    <Box sx={{ display: 'flex', gap: '8px', fontSize: '0.875rem', lineHeight: 1.45 }}>
      <Box component="dt" sx={{ flexShrink: 0, width: 52, color: a.ink2 }}>{label}</Box>
      <Box component="dd" sx={{ m: 0, minWidth: 0, wordBreak: 'break-word' }}>{value}</Box>
    </Box>
  ) : null);
  return (
    <Box component="section" aria-label="Calendar invitation" data-invite sx={{ display: 'flex', gap: '12px', p: '12px 14px', mb: '16px', border: `1px solid ${a.rule}`, borderLeft: `3px solid ${invite.cancelled ? a.red : a.accent}`, borderRadius: '8px', bgcolor: a.sheet }}>
      <EventOutlinedIcon sx={{ color: invite.cancelled ? a.red : a.accent, flexShrink: 0, mt: '2px' }} />
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Typography sx={{ fontWeight: 700, fontSize: '0.9375rem', lineHeight: 1.35, wordBreak: 'break-word', ...(invite.cancelled && { textDecoration: 'line-through' }) }}>
          {invite.summary || 'Event'}
        </Typography>
        {invite.cancelled && <Typography sx={{ fontSize: '0.8125rem', fontWeight: 700, color: a.red }}>Cancelled</Typography>}
        <Box component="dl" sx={{ m: 0, mt: '6px', display: 'grid', gap: '2px' }}>
          {row('When', `${when}${invite.repeats ? ' · Repeats' : ''}`)}
          {row('Where', invite.location)}
          {row('From', who)}
        </Box>
      </Box>
    </Box>
  );
}
