/**
 * Review 2026-12: a very high reading lost its advice the moment it was saved.
 *
 * The page's advice followed the 7-day average, so 190/125 inside a mild week
 * got "A little above normal. Nothing urgent". Driven through the page: type
 * the reading, save it, and read what the page says.
 */
import React from 'react';
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

process.env.TZ = 'America/Chicago';

let rows;
vi.mock('../../../services/bpService.js', () => ({
  bpService: {
    getBPLogs: vi.fn(async () => ({ success: true, data: [...rows] })),
    createBPLog: vi.fn(async (r) => {
      const row = { id: `new${rows.length}`, ...r, log_date: `${r.date}T00:00:00.000Z` };
      rows.push(row);
      return { success: true, data: row };
    }),
  },
}));
vi.mock('../../../services/fitnessGeekService.js', () => ({ fitnessGeekService: { getGarminHeartRate: async () => ({ series: [] }) } }));
vi.mock('@geeksuite/ui', async (importOriginal) => ({ ...(await importOriginal()), useToast: () => ({ notify: vi.fn() }), useGeekPrimaryAction: () => {} }));
vi.mock('../BPChartNivo.jsx', () => ({ default: () => null }));

const { default: BloodPressure } = await import('../../../pages/BloodPressure.jsx');
const { activeCrisis } = await import('../bpStats.js');
const { bpGuidance } = await import('../../../utils/bpUtils.js');
const ADVICE = bpGuidance('Crisis').text;

const NOW = new Date('2026-10-17T18:00:00-05:00');
const at = (day, time, systolic, diastolic) => ({
  id: `${day}${time}`, systolic, diastolic, log_date: `${day}T00:00:00.000Z`, measured_at: new Date(`${day}T${time}:00-05:00`).toISOString(),
});
const MILD_WEEK = ['11', '12', '13', '14', '15', '16'].map((d) => at(`2026-10-${d}`, '08:00', 122, 76));

const openPage = () => render(<MemoryRouter><BloodPressure /></MemoryRouter>);
const log = async (systolic, diastolic) => {
  const card = (await screen.findAllByLabelText('Top number (systolic)'))[0].closest('form');
  fireEvent.change(within(card).getByLabelText('Top number (systolic)'), { target: { value: String(systolic) } });
  fireEvent.change(within(card).getByLabelText('Bottom number (diastolic)'), { target: { value: String(diastolic) } });
  fireEvent.submit(card);
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  rows = [...MILD_WEEK];
});
afterAll(() => vi.useRealTimers());

describe('a very high reading, saved', () => {
  it('keeps its advice in a mild week, and drops it after a later, lower reading', async () => {
    openPage();
    expect(await screen.findByTestId('bp-now')).toHaveTextContent('122/76');
    expect(screen.queryByTestId('bp-crisis')).toBeNull();

    await log(190, 125);
    const panel = await screen.findByTestId('bp-crisis');
    expect(panel).toHaveTextContent('Your reading of 190/125, today 6:00');
    expect(panel).toHaveTextContent(ADVICE);
    // The average is still mild, and its mild words are not beside the advice.
    expect(screen.getByTestId('bp-now')).toHaveTextContent('132/83');
    expect(screen.queryByTestId('bp-guidance')).toBeNull();

    vi.setSystemTime(new Date(NOW.getTime() + 10 * 60000));
    await log(138, 86);
    await waitFor(() => expect(screen.queryByTestId('bp-crisis')).toBeNull());
    expect(document.body.textContent).not.toContain('call 911');
  });

  it('a second reading that is still very high keeps it', () => {
    const second = at('2026-10-17', '17:30', 185, 118);
    expect(activeCrisis([at('2026-10-17', '17:00', 190, 125), second], NOW)).toMatchObject({ systolic: 185 });
  });

  it('runs out after 24 hours', () => {
    expect(activeCrisis([at('2026-10-16', '18:30', 190, 125)], NOW)).not.toBeNull();
    expect(activeCrisis([at('2026-10-16', '17:30', 190, 125)], NOW)).toBeNull();
  });

  it('either number is enough, and the band is over 180 or over 120', () => {
    expect(activeCrisis([at('2026-10-17', '17:00', 150, 121)], NOW)).not.toBeNull();
    expect(activeCrisis([at('2026-10-17', '17:00', 180, 120)], NOW)).toBeNull();
  });

  it('with no time recorded, a reading from the same day does not prove it came down', () => {
    const untimed = { id: 'u', systolic: 190, diastolic: 125, log_date: '2026-10-17T00:00:00.000Z', measured_at: '2026-10-17T00:00:00.000Z' };
    expect(activeCrisis([untimed, at('2026-10-17', '08:00', 120, 76)], NOW)).toBe(untimed);
  });
});

describe('too few readings to average', () => {
  it('one reading is the last reading, not an average, and asks for more', async () => {
    rows = [at('2026-10-17', '08:00', 134, 84)];
    openPage();
    expect(await screen.findByTestId('bp-now-label')).toHaveTextContent(/^Last reading$/);
    expect(screen.getByTestId('bp-headline')).toHaveTextContent(
      /You have 1 reading in the last 7 days, too few to call an average\. Take one on 2 more days to see it\.$/,
    );
    expect(document.body.textContent).not.toMatch(/Average, last/);
  });

  it('four readings on one evening are still one day', async () => {
    rows = ['17:00', '17:10', '17:20', '17:30'].map((t) => at('2026-10-17', t, 134, 84));
    openPage();
    expect(await screen.findByTestId('bp-headline')).toHaveTextContent('You have 4 readings on 1 day in the last 7 days');
    cleanup();
  });
});
