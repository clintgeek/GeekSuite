/**
 * Reports, UX review 2026-10-17 (ia-copy-data.md §3, D-5 to D-11; visual.md C10).
 *
 *   D-5  Food (with its own range toggle), and nothing about the body.
 *   D-8  The day ribbon: "Each day (5 logged)", "Oct 10–16", macros in words,
 *        "On target" when it was, nothing otherwise.
 *   D-9  Calories by meal per day, with protein; top foods say "over 7 days".
 *   D-10 Tiles: "1,760" / "a day", no tracked caps.
 *   D-11 A title by range. (The AI panels went in 2026-12.)
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material/styles';
import { createFitnessTheme } from '../../theme/theme.jsx';

const { reportsService, insightsService } = vi.hoisted(() => ({
  reportsService: { getOverview: vi.fn(), getTrends: vi.fn(), export: vi.fn() },
  insightsService: { getWeeklyReport: vi.fn(), getTrendWatch: vi.fn() },
}));
vi.mock('../../services/reportsService.js', () => ({ reportsService }));
vi.mock('../../services/goalsService.js', () => ({ goalsService: { getDerivedMacros: vi.fn(async () => ({ data: null })) } }));
vi.mock('../../services/insightsService.js', () => ({ insightsService }));
vi.mock('@geeksuite/ui', async (importOriginal) => ({
  ...(await importOriginal()),
  useToast: () => ({ notify: vi.fn() }),
}));
const { default: Reports } = await import('../Reports.jsx');

const day = (date, calories, protein = 165, carbs = 141, fat = 70) => ({ date, calories, protein, carbs, fat, fiber: 20 });
const overview = {
  range: { start: '2026-10-10', end: '2026-10-16', days: 7 },
  totals: {},
  averages: { calories: 1760.4, protein: 162.2 },
  daily: [
    day('2026-10-10', 1400),
    day('2026-10-12', 1700),
    day('2026-10-13', 1690),
    day('2026-10-15', 1980),
    day('2026-10-16', 1805, 165.4, 140.6, 70.2),
  ],
  // Totals over the range, as the gateway sends them; 5 logged days.
  meals: {
    lunch: { calories: 3050, protein: 200, count: 5 },
    breakfast: { calories: 2100, protein: 160, count: 5 },
  },
  topFoods: [{ name: 'Greek yogurt, plain', count: 5, calories: 650 }, { name: 'Toast', count: 1, calories: 80 }],
  goalCompliance: null,
  targets: { calories: 1700 },
  days_logged: 5,
};

const renderReports = () => render(
  <ThemeProvider theme={createFitnessTheme('light')}>
    <MemoryRouter><Reports /></MemoryRouter>
  </ThemeProvider>,
);

beforeEach(() => {
  vi.clearAllMocks();
  reportsService.getOverview.mockResolvedValue({ success: true, data: overview });
  reportsService.getTrends.mockResolvedValue({ success: true, data: { highlights: [] } });
  insightsService.getWeeklyReport.mockResolvedValue({ type: 'weekly_report', content: 'A steady week.', generatedAt: new Date(2026, 9, 17, 9, 40).toISOString() });
  insightsService.getTrendWatch.mockResolvedValue({ type: 'trend_watch', content: 'Protein is up.', generatedAt: new Date(2026, 9, 17, 9, 41).toISOString() });
});

describe('D-5 — order and intro', () => {
  it('Food, and nothing else: no AI notes, weight, blood pressure or watch cards', async () => {
    renderReports();
    expect(await screen.findByTestId('average-calories')).toBeInTheDocument();
    expect(screen.queryByTestId('reports-ai-notes')).toBeNull();
    expect(insightsService.getWeeklyReport).not.toHaveBeenCalled();
    expect(document.getElementById('body-recovery')).toBeNull();
    expect(document.body.textContent).not.toMatch(/last 90 days|blood pressure|resting heart rate|sleep|Weight/i);
  });

  it('the range toggle sits in the Food section header', async () => {
    renderReports();
    const food = await screen.findByTestId('reports-food');
    expect(within(food).getByRole('button', { name: '7 days' })).toBeInTheDocument();
    // The words are what shows, not "7d" behind an aria-label (review §2 toggle).
    expect(within(food).getByRole('button', { name: '30 days' })).toHaveTextContent(/^30 days$/);
  });

  it('the intro says what the page is, with no range sentence', async () => {
    renderReports();
    expect(screen.getByText('How your eating went.')).toBeInTheDocument();
    expect(screen.queryByText(/Deep dive/)).toBeNull();
    await screen.findByTestId('average-calories');
  });
});

describe('D-8 — the day ribbon', () => {
  it('title with the count, range without ISO dates', async () => {
    renderReports();
    expect(await screen.findByText('Each day (5 logged)')).toBeInTheDocument();
    expect(screen.getByTestId('day-ribbon-range')).toHaveTextContent('Oct 10–16');
    expect(screen.queryByText(/2026-10-1/)).toBeNull();
  });

  it('macros as three labelled numbers (no P/C/F initials), calories with commas and "cal"', async () => {
    renderReports();
    const cards = await screen.findAllByTestId('day-card');
    // newest first, so the card you see first is whole on a phone
    expect(cards[0]).toHaveTextContent('Fri');
    expect(cards[0]).toHaveTextContent('Oct 16');
    expect(cards[0]).toHaveTextContent('1,805cal');
    const macros = within(cards[0]).getByTestId('day-macros');
    expect(macros).toHaveTextContent('165gProtein141gCarbs70gFat');
    expect(macros).toHaveAccessibleName('165 g protein · 141 g carbs · 70 g fat');
    expect(screen.queryByText(/\bP \d+ · C \d+/)).toBeNull();
    expect(screen.queryByText(/kcal/)).toBeNull();
  });

  it('a day on target says so, and no other day is graded: no "over", no "under", no dot', async () => {
    renderReports();
    const cards = await screen.findAllByTestId('day-card');
    // against 1,700: 1805, 1980 (both above the band), 1690, 1700, 1400 (below)
    expect(cards.map((c) => within(c).queryByTestId('day-status')?.textContent ?? ''))
      .toEqual(['', '', 'On target', 'On target', '']);
    for (const card of cards) {
      expect(card.textContent).not.toMatch(/\bover\b|\bunder\b/);
      expect(card.dataset.over).toBeUndefined();
    }
    // "On target" is words alone, with no coloured dot beside it.
    expect(within(cards[2]).getByTestId('day-status').querySelectorAll('[aria-hidden]')).toHaveLength(0);
  });
});

describe('D-9 — meals and top foods', () => {
  it('calories by meal, average per logged day, with protein', async () => {
    renderReports();
    expect(await screen.findByText('Calories by meal, average per day')).toBeInTheDocument();
    const rows = screen.getAllByTestId('meal-row').map((r) => r.textContent);
    // meal order, not the server's key order; 2100 / 5 = 420, 160 / 5 = 32
    expect(rows).toEqual(['Breakfast · 420 cal a day · protein 32g', 'Lunch · 610 cal a day · protein 40g']);
  });

  it('a meal without a protein figure says nothing about protein', async () => {
    reportsService.getOverview.mockResolvedValue({ success: true, data: { ...overview, meals: { breakfast: { calories: 2100, count: 5 } } } });
    renderReports();
    expect((await screen.findAllByTestId('meal-row')).map((r) => r.textContent)).toEqual(['Breakfast · 420 cal a day']);
  });

  it('top foods are a total over the range, and a count of times', async () => {
    renderReports();
    const foods = await screen.findAllByTestId('top-food');
    expect(foods[0]).toHaveTextContent('650 cal over 7 days · 5 times');
    expect(foods[1]).toHaveTextContent('80 cal over 7 days · 1 time');
  });
});

describe('D-10 — tiles', () => {
  it('"Calories 1,715 a day", "Protein 165g a day"', async () => {
    renderReports();
    expect(await screen.findByTestId('average-calories')).toHaveTextContent('Calories1,715a day');
    fireEvent.click(screen.getByRole('button', { name: 'Protein, carbs and more' }));
    expect(screen.getByTestId('average-protein')).toHaveTextContent('Protein165g a day');
    expect(screen.queryByText(/avg \/ day/i)).toBeNull();
    expect(screen.getByTestId('report-days-counted')).toHaveTextContent(/^Average of 5 logged days\./);
    expect(screen.getByTestId('report-days-logged')).toHaveTextContent(/^Based on the days you logged\.$/);
  });
});

describe('D-11 — title and empty state', () => {
  it('the title follows the range', async () => {
    renderReports();
    expect(await screen.findByRole('heading', { name: 'This week' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '30 days' }));
    expect(await screen.findByRole('heading', { name: 'Last 30 days' })).toBeInTheDocument();
  });

  it('nothing logged: ONE friendly empty state, not five empty cards and two "nothing stands out"', async () => {
    reportsService.getOverview.mockResolvedValue({ success: true, data: { ...overview, averages: { calories: 0, protein: 0 }, daily: [], meals: {}, topFoods: [], days_logged: 0 } });
    renderReports();
    const empty = await screen.findByTestId('reports-empty');
    expect(empty).toHaveTextContent('Nothing logged in the last 7 days');
    expect(empty).toHaveTextContent('Log a few days and you’ll see how they compare here.');
    expect(within(empty).getByRole('link', { name: 'Log food' })).toHaveAttribute('href', '/dashboard');
    // Said once: no second "log a few days", no "nothing stands out", no
    // zeroed averages, no empty cards, no AI section, nothing to download.
    expect(screen.getAllByText(/Log a few days/)).toHaveLength(1);
    expect(screen.queryByText(/Nothing stands out/)).toBeNull();
    expect(screen.queryByTestId('average-calories')).toBeNull();
    expect(screen.queryByTestId('meal-breakdown')).toBeNull();
    expect(screen.queryByTestId('days-on-target')).toBeNull();
    expect(screen.queryByRole('button', { name: /How close|and more/ })).toBeNull();
    expect(screen.queryByTestId('reports-ai-notes')).toBeNull();
    expect(screen.queryByRole('button', { name: /spreadsheet/ })).toBeNull();
    expect(screen.queryByText('No data found.')).toBeNull();
    // The range can still be changed from here.
    expect(screen.getByRole('button', { name: '30 days' })).toBeInTheDocument();
  });

  it('no card is called "Trends" inside Trends, and "nothing stands out" is never said twice', async () => {
    renderReports();
    await screen.findByTestId('average-calories');
    expect(screen.queryByRole('heading', { name: 'Trends' })).toBeNull();
    // No highlights: the "What stands out" card is left out, not shown empty.
    expect(screen.queryByTestId('highlights')).toBeNull();
    expect(screen.queryByText(/Nothing stands out/)).toBeNull();
  });

  it('highlights, when there are some, get their card', async () => {
    reportsService.getTrends.mockResolvedValue({ success: true, data: { highlights: ['Protein is up 12% on last week.'] } });
    renderReports();
    expect(within(await screen.findByTestId('highlights')).getByText('Protein is up 12% on last week.')).toBeInTheDocument();
  });
});
