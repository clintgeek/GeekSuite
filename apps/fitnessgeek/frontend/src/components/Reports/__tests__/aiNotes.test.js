/**
 * "Notes from the AI" footer (UX review 2026-10-17, D-11).
 */
import { describe, it, expect } from 'vitest';
import { aiFooterText, lastDaysSource, writtenAt } from '../aiNotes.jsx';

it('a food note says food logs', () => {
  expect(lastDaysSource(7, 'food logs')).toBe('from your last 7 days of food logs');
});

describe('writtenAt', () => {
  const now = new Date(2026, 9, 17, 12, 0);
  it('a time today, "9:40 AM" style', () => {
    expect(writtenAt(new Date(2026, 9, 17, 9, 40), now)).toBe('9:40 AM');
    expect(writtenAt(new Date(2026, 9, 17, 0, 5), now)).toBe('12:05 AM');
    expect(writtenAt(new Date(2026, 9, 17, 12, 0), now)).toBe('12:00 PM');
  });
  it('another day carries its date, never ISO', () => {
    expect(writtenAt(new Date(2026, 9, 16, 21, 40).toISOString(), now)).toBe('Oct 16, 9:40 PM');
  });
  it('nothing for a missing or broken time', () => {
    expect(writtenAt(null, now)).toBeNull();
    expect(writtenAt('not a date', now)).toBeNull();
  });
});

describe('aiFooterText', () => {
  it('source · time · it can be wrong', () => {
    expect(aiFooterText({ source: lastDaysSource(7), generatedAt: new Date(2026, 9, 17, 9, 40), now: new Date(2026, 9, 17, 12) }))
      .toBe('Written by AI from your last 7 days of logs · 9:40 AM · It can be wrong — check the numbers above.');
  });
  it('drops the time when there is none', () => {
    expect(aiFooterText({ source: lastDaysSource(14) }))
      .toBe('Written by AI from your last 14 days of logs · It can be wrong — check the numbers above.');
  });
});
