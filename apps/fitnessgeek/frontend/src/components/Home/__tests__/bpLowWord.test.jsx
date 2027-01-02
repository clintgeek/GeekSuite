/**
 * Today's blood pressure word is the Blood pressure page's. Today had its own
 * rule ("below 90 or below 60 is Low"), so 138/58 read "Low" here and "High
 * (stage 1)" there. "Low" is only for a reading whose range is normal.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const { getBPLogs } = vi.hoisted(() => ({ getBPLogs: vi.fn() }));
vi.mock('../../../services/bpService.js', () => ({ bpService: { getBPLogs } }));
vi.mock('../../../services/fitnessGeekService.js', () => ({
  fitnessGeekService: {
    getDailySummary: async () => ({ data: { totals: {} } }), getGarminDaily: async () => null, getLogsForDate: async () => [],
  },
}));
vi.mock('../../../services/goalsService.js', () => ({ goalsService: { getDerivedMacros: async () => ({ data: {} }) } }));
vi.mock('../../../services/weightService.js', () => ({ weightService: { getWeightStats: async () => ({}), getWeightLogs: async () => ({ data: [] }) } }));
vi.mock('../../../services/streakService.js', () => ({ streakService: { getLoginStreak: async () => null } }));
vi.mock('../../../offline/savedDay.js', () => ({ savedDay: async () => null, saveDay: () => {} }));

const { useDayData } = await import('../useDayData.js');
const { default: YourNumbers } = await import('../YourNumbers.jsx');

const DAY = '2026-10-17';
function Tile() {
  const { data, checkIns } = useDayData({ day: DAY, today: DAY });
  return <YourNumbers today={DAY} stats={data.stats} checkIns={checkIns} />;
}

describe('the blood pressure word on Today', () => {
  it.each([
    [138, 58, 'High (stage 1)', 'Low'],
    [124, 58, 'A little high', 'Low'],
    [145, 58, 'High (stage 2)', 'Low'],
    [88, 82, 'High (stage 1)', 'Low'],
    [88, 58, 'Low', 'Normal'],
    [112, 58, 'Low', 'Normal'],
    [112, 72, 'Normal', 'Low'],
  ])('%i/%i reads "%s", not "%s"', async (systolic, diastolic, word, not) => {
    getBPLogs.mockResolvedValue({ data: [{ id: 'b', systolic, diastolic, log_date: `${DAY}T00:00:00.000Z`, measured_at: `${DAY}T13:00:00.000Z` }] });
    render(<MemoryRouter><Tile /></MemoryRouter>);
    expect(await screen.findByText(`${systolic}/${diastolic}`)).toBeInTheDocument();
    expect(screen.getByText(word)).toBeInTheDocument();
    expect(screen.queryByText(not)).toBeNull();
  });
});
