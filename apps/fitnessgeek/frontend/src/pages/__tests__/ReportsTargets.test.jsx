/**
 * Reports — the day ribbon colours against the plan's targets, and the
 * averages say how many days they are from (2026-09-23). The ribbon read
 * `overview.targets`, which nothing returned, so its compliance legend and
 * macro fills never once rendered.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

let overview;
vi.mock('../../services/reportsService.js', () => ({
  reportsService: {
    getOverview: vi.fn(async () => ({ success: true, data: overview })),
    getTrends: vi.fn(async () => ({ success: true, data: { highlights: [] } })),
    export: vi.fn(),
  },
}));
vi.mock('../../services/goalsService.js', () => ({ goalsService: { getDerivedMacros: vi.fn(async () => ({ data: null })) } }));
vi.mock('../../services/insightsService.js', () => ({
  insightsService: {
    getWeeklyReport: vi.fn(async () => null),
    getTrendWatch: vi.fn(async () => null),
  },
}));
vi.mock('@geeksuite/ui', async (importOriginal) => ({
  ...(await importOriginal()),
  useToast: () => ({ notify: vi.fn() }),
}));
const { default: Reports } = await import('../Reports.jsx');

const day = (date, calories) => ({ date, calories, protein: 150, carbs: 150, fat: 70, fiber: 20, sugar: 30, sodium: 2100, net_carbs: 130 });
const base = {
  range: { start: '2026-09-17', end: '2026-09-23', days: 7 },
  totals: {}, averages: { calories: 1800, protein: 150, carbs: 150, fat: 70, fiber: 20, sugar: 30, net_carbs: 130, sodium: 2100 },
  daily: [day('2026-09-20', 1700), day('2026-09-21', 1900), day('2026-09-22', 1750), day('2026-09-23', 1850)],
  meals: {}, topFoods: [], goalCompliance: null,
};
const renderReports = () => render(<MemoryRouter><Reports /></MemoryRouter>);

describe('Reports targets and coverage', () => {
  it('with the plan\'s targets, each day says how it went in plain words', async () => {
    overview = { ...base, days_logged: 4, targets: { calories: 1691, protein: 178, carbs: 150, fat: 77, fiber: 25 } };
    renderReports();
    // newest first: 1850, 1750, 1900, 1700 against 1,691. Only the two days
    // inside the band say anything.
    expect((await screen.findAllByTestId('day-status')).map((n) => n.textContent))
      .toEqual(['On target', 'On target']);
    expect(document.body.textContent).not.toMatch(/\d (over|under)\b/);
  });

  it('says how many logged days the averages are from', async () => {
    overview = { ...base, days_logged: 4, targets: null };
    renderReports();
    expect(await screen.findByTestId('report-days-logged')).toHaveTextContent('Based on the days you logged.');
    fireEvent.click(screen.getByRole('button', { name: 'Protein, carbs and more' }));
    expect(screen.getByTestId('report-days-counted')).toHaveTextContent(/^Average of 4 logged days\./);
    expect(screen.queryByTestId('day-status')).toBeNull();
  });
});

describe('Reports averages include sodium and net carbs (TRENDS_PLAN D6)', () => {
  it('labels both, with the unit on the number', async () => {
    overview = { ...base, days_logged: 4, targets: null };
    renderReports();
    fireEvent.click(await screen.findByRole('button', { name: 'Protein, carbs and more' }));
    expect(screen.getByTestId('average-sodium')).toHaveTextContent('Sodium2,100mg a day');
    expect(screen.getByTestId('average-net_carbs')).toHaveTextContent('Net carbs130g a day');
  });
});

