/**
 * Airmail's small furniture: the envelope-edge stripe, the sender's stamp
 * (a monogram), and the postmark drawn on empty screens. All decorative
 * unless said otherwise, so all hidden from assistive tech.
 */
import React from 'react';
import { Box } from '@mui/material';
import { alpha } from '@mui/material/styles';
import { GeekEmptyState } from '@geeksuite/ui';
import { stripe, useAirmail } from './theme/airmail.js';

export function AirmailStripe({ sx }) {
  const a = useAirmail();
  return <Box aria-hidden sx={{ height: 4, flexShrink: 0, backgroundImage: stripe(a), ...sx }} />;
}

/** First letter or digit of a name, for the stamp. */
function initialOf(name) {
  const m = /[\p{L}\p{N}]/u.exec(String(name || ''));
  return m ? m[0].toUpperCase() : '?';
}

/** The sender's stamp. Solid airmail blue while the message is unread, a quiet tint once read. */
export function Stamp({ name, unread = false, size = 40 }) {
  const a = useAirmail();
  return (
    <Box
      aria-hidden
      sx={{
        width: size, height: size, flexShrink: 0, borderRadius: '10px', display: 'grid', placeItems: 'center',
        fontSize: size * 0.4, fontWeight: 700, lineHeight: 1, userSelect: 'none',
        bgcolor: unread ? a.accent : alpha(a.ink, a.tint.stamp),
        color: unread ? a.onAccent : a.ink2,
        transition: 'background-color 150ms ease, color 150ms ease',
      }}
    >
      {initialOf(name)}
    </Box>
  );
}

/** A cancelled-stamp postmark: two rings and the wavy lines beside them. */
export function Postmark({ size = 96 }) {
  const a = useAirmail();
  return (
    <Box component="svg" aria-hidden viewBox="0 0 160 96" sx={{ width: size * (160 / 96), height: size, color: a.border, display: 'block' }}
      fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <circle cx="48" cy="48" r="40" />
      <circle cx="48" cy="48" r="28" strokeDasharray="2 5" />
      <path d="M32 40h32v20H32z M32 41l16 11 16-11" strokeLinejoin="round" />
      {[30, 42, 54, 66].map((y) => (
        <path key={y} d={`M96 ${y}c8-6 14 6 22 0s14 6 22 0s10 4 16 1`} />
      ))}
    </Box>
  );
}

/**
 * An empty or waiting screen: the suite's empty state, with the postmark as
 * its ornament and the copy set the Airmail way (sans, not a heading).
 */
export function EmptyState({ title, hint }) {
  const a = useAirmail();
  return (
    <GeekEmptyState
      icon={<Postmark size={72} />}
      title={title}
      description={hint}
      titleSx={{ fontFamily: 'inherit', fontSize: '0.9375rem', fontWeight: 600, lineHeight: 1.5, letterSpacing: 0, color: a.ink, mb: hint ? '4px' : 0 }}
      descriptionSx={{ color: a.ink2 }}
      sx={{ py: '48px', px: '24px' }}
    />
  );
}
