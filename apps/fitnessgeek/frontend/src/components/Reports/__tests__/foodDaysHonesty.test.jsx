/**
 * Trends > Food, review 2026-12.
 *
 * Averages counted today at 9am and one-entry days as whole days, and "Days on
 * target" graded each day within 5% of the week's MEAN target, so a Friday
 * eaten exactly to a weekend-heavy plan was a miss.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';
import { render, screen, within, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

process.env.TZ = 'America/Chicago';
const { reportsService, goalsService } = vi.hoisted(() => ({
  reportsService: { getOverview: vi.fn(), getTrends: vi.fn(), export: vi.fn() },
  goalsService: { getDerivedMacros: vi.fn() },
}));
vi.mock('../../../services/reportsService.js', () => ({ reportsService }));
vi.mock('../../../services/goalsService.js', () => ({ goalsService }));
vi.mock('@geeksuite/ui', async (importOriginal) => ({ ...(await importOriginal()), useToast: () => ({ notify: vi.fn() }) }));
const { default: Reports } = await import('../../../pages/Reports.jsx');

// 2026-10-16 is a Friday; today is Saturday the 17th, one big breakfast in.
const day = (date, calories, extra = {}) => ({
  date, calories, protein: 150, carbs: 150, fat: 60, fiber: 20, sugar: 30, sodium: 2000, net_carbs: 130, entries: 6, ...extra,
});
const DAILY = [
  day('2026-10-13', 1500), // Tue, on its 1,500
  day('2026-10-14', 300, { protein: 5 }), // Wed, a coffee and a bar
  day('2026-10-15', 1500), // Thu, on its 1,500
  day('2026-10-16', 2400), // Fri, on its 2,400
  day('2026-10-17', 900, { protein: 10 }), // today, so far: past 800, and still not over
];
const report = (daily, meals) => ({
  range: { start: '2026-10-11', end: '2026-10-17', days: 7 }, daily, meals, topFoods: [], days_logged: daily.length,
  // What the gateway sends: the mean over all five, and the flat mean target.
  averages: { calories: 1190 }, targets: { calories: 1757, fiber: 20 }, goalCompliance: { calories: { goal: 1757, daysWithin: 0, percentage: 0 } },
});
const slot = (target_calories, i) => ({ dayIndex: i, target_calories, protein_g: 150, fat_g: 60, carbs_g: 150 });
// Monday first: 1,500 on weekdays, 2,400 from Friday to Sunday... a weekend-heavy plan.
const PLAN = { weekly: [1500, 1500, 1500, 1500, 2400, 2400, 2400].map(slot), day_overrides: [] };

const open = () => render(<MemoryRouter><Reports /></MemoryRouter>);
// Both disclosures start closed; `tap` opens the one a test is about.
const tap = async (name) => fireEvent.click(await screen.findByRole('button', { name }));
const MORE = 'Protein, carbs and more';
const CLOSE = 'How close to your target';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-17T09:00:00-05:00'));
  vi.clearAllMocks();
  reportsService.getOverview.mockImplementation(async ({ days }) => ({
    data: days === 7
      ? report(DAILY, { breakfast: { calories: 2900, protein: 50 }, dinner: { calories: 3700, protein: 300 } })
      : report(DAILY.slice(0, 4), { breakfast: { calories: 2000, protein: 40 }, dinner: { calories: 3700, protein: 300 } }),
  }));
  reportsService.getTrends.mockResolvedValue({ data: { highlights: [] } });
  goalsService.getDerivedMacros.mockResolvedValue({ success: true, data: PLAN });
});
afterAll(() => vi.useRealTimers());

describe('the averages', () => {
  it('open on calories alone, with the other averages and the scorecard closed', async () => {
    open();
    expect(await screen.findByTestId('average-calories')).toHaveTextContent('Calories1,800a day');
    expect(screen.queryByTestId('average-protein')).toBeNull();
    expect(screen.queryByTestId('days-on-target')).toBeNull();
    expect(screen.queryByTestId('report-estimates-note')).toBeNull();
    expect(screen.getByRole('button', { name: MORE })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('button', { name: CLOSE })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByTestId('report-days-logged')).toHaveTextContent(/^Based on the days you logged\.$/);
    expect(document.body.textContent).not.toMatch(/under 800|short ones|of 3 days/);
  });

  it('leave out today and a day with next to nothing logged, and say so behind the tap', async () => {
    open();
    await tap(MORE);
    expect(screen.getByTestId('average-calories')).toHaveTextContent('Calories1,800a day'); // (1500 + 1500 + 2400) / 3
    expect(screen.getByTestId('average-protein')).toHaveTextContent('150g a day');
    expect(screen.getByTestId('report-days-counted')).toHaveTextContent('Average of 3 logged days. Today, and days with under 800 calories logged, don’t count.');
  });

  it('stays open across a change of range', async () => {
    open();
    await tap(MORE);
    fireEvent.click(screen.getByRole('button', { name: '30 days' }));
    expect(await screen.findByTestId('average-protein')).toBeInTheDocument();
  });

  it('by meal, today is left out too: the window asked for ends yesterday', async () => {
    open();
    const rows = (await screen.findAllByTestId('meal-row')).map((r) => r.textContent);
    expect(reportsService.getOverview).toHaveBeenCalledWith({ days: 6, start: '2026-10-11' });
    expect(rows).toEqual(['Breakfast · 500 cal a day · protein 10g', 'Dinner · 925 cal a day · protein 75g']);
    expect(screen.getByTestId('meal-days')).toHaveTextContent(/^Based on the days you logged\.$/);
  });

  it('say the nutrition is partly estimated', async () => {
    open();
    await tap(MORE);
    expect(screen.getByTestId('report-estimates-note')).toHaveTextContent(
      /^Some of these numbers are our estimates\. Older entries may be missing sodium, sugar or fiber\.$/,
    );
  });

  it('with only today logged there is no average, not a small one', async () => {
    reportsService.getOverview.mockImplementation(async ({ days }) => ({ data: days === 7 ? report(DAILY.slice(4), {}) : report([], {}) }));
    open();
    expect(await screen.findByTestId('report-days-logged')).toHaveTextContent('No full days to average yet.');
    expect(screen.queryByTestId('average-calories')).toBeNull();
    expect(screen.queryByRole('button', { name: MORE })).toBeNull();
    await tap(CLOSE);
    expect(screen.getByTestId('days-on-target')).toHaveTextContent('No full days to count yet.');
  });
});

describe('days on target', () => {
  it("grade each day against that day's own target", async () => {
    open();
    await tap(CLOSE);
    // Against the week's mean, 1,757 +/- 5%, none of the three was a hit.
    expect(await screen.findByTestId('on-target-calories')).toHaveTextContent('3 of 3 days');
    expect(screen.getByTestId('on-target-band')).toHaveTextContent('A day counts when it’s close to its own target: no more than 15% below it or 5% above.');
  });

  it('going well over on protein is not a missed day; going well over on calories is', async () => {
    reportsService.getOverview.mockImplementation(async () => ({
      data: report([
        day('2026-10-13', 2000, { protein: 260 }), // 1,500 target: calories over; protein 173%
        day('2026-10-15', 1500, { protein: 128 }), // protein 85.3%: on target
        day('2026-10-16', 2400, { protein: 127 }), // protein 84.7%: under
      ], {}),
    }));
    open();
    await tap(CLOSE);
    expect(await screen.findByTestId('on-target-protein')).toHaveTextContent('2 of 3 days');
    expect(screen.getByTestId('on-target-calories')).toHaveTextContent('2 of 3 days');
    expect(screen.getByTestId('on-target-band')).toHaveTextContent('For protein, more is fine: anything from 15% below counts.');
  });

  it('a target changed for one date is used on that date', async () => {
    goalsService.getDerivedMacros.mockResolvedValue({ data: { ...PLAN, day_overrides: [{ ...slot(3000, 4), date: '2026-10-16' }] } });
    open();
    await tap(CLOSE);
    expect(await screen.findByTestId('on-target-calories')).toHaveTextContent('2 of 3 days');
  });

  it('the day cards use the same targets, and do not grade a day that is not over', async () => {
    open();
    const cards = await screen.findAllByTestId('day-status');
    expect(cards.map((c) => c.textContent)).toEqual(['So far today', 'On target', 'On target', 'Part of a day', 'On target']);
  });

  it('if the plan does not load, it says what it graded against instead', async () => {
    goalsService.getDerivedMacros.mockRejectedValue(new Error('offline'));
    open();
    await tap(CLOSE);
    // Friday's 2,400 is a miss against the plan's average day.
    expect(await screen.findByTestId('on-target-calories')).toHaveTextContent('2 of 3 days');
    expect(screen.getByTestId('on-target-band')).toHaveTextContent('Couldn’t load each day’s own target');
  });
});

it('a year of food is one request', async () => {
  reportsService.export.mockResolvedValue(new Blob(['x']));
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  open();
  await screen.findByTestId('average-calories');
  fireEvent.click(within(document.body).getByRole('button', { name: 'Download the last year' }));
  await waitFor(() => expect(reportsService.export).toHaveBeenCalledTimes(1));
  expect(reportsService.export).toHaveBeenCalledWith({ days: 365, start: '2025-10-18' });
});
