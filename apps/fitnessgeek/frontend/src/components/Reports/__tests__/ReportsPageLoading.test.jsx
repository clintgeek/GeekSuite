/**
 * Reports page — review 2026-10-16, P2.
 *
 *   - A failure shows plain words (errorMessage), never raw GraphQL text.
 *   - Every window — the CSV included — is anchored on the
 *     LOCAL calendar day, sent as `start`.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { localDateStringDaysAgo } from '@geeksuite/utils';

const { reportsService, insightsService, notify } = vi.hoisted(() => ({
  reportsService: { getOverview: vi.fn(), getTrends: vi.fn(), export: vi.fn() },
  insightsService: { getWeeklyReport: vi.fn(), getTrendWatch: vi.fn() },
  notify: vi.fn(),
}));

vi.mock('../../../services/reportsService.js', () => ({ reportsService }));
vi.mock('../../../services/goalsService.js', () => ({ goalsService: { getDerivedMacros: vi.fn(async () => ({ data: null })) } }));
vi.mock('../../../services/insightsService.js', () => ({ insightsService }));
vi.mock('@geeksuite/ui', async (importOriginal) => ({
  ...(await importOriginal()),
  useToast: () => ({ notify }),
}));
const { default: Reports } = await import('../../../pages/Reports.jsx');

const overview = {
  range: { start: '2026-10-10', end: '2026-10-16', days: 7 },
  totals: {},
  averages: { calories: 1800, protein: 120 },
  daily: [{ date: '2026-10-15', calories: 1800, protein: 120 }],
  meals: {},
  topFoods: [],
  goalCompliance: null,
  days_logged: 1,
};
/** What an ApolloError looks like when the server text is internal. */
const rawGraphQLError = (text) => Object.assign(new Error(text), { graphQLErrors: [{ message: text }] });

const renderReports = () => render(<MemoryRouter><Reports /></MemoryRouter>);

beforeEach(() => {
  vi.clearAllMocks();
  reportsService.getOverview.mockResolvedValue({ success: true, data: overview });
  reportsService.getTrends.mockResolvedValue({ success: true, data: { highlights: [] } });
  insightsService.getWeeklyReport.mockResolvedValue(null);
  insightsService.getTrendWatch.mockResolvedValue(null);
});

// The two AI panels under the food report went in 2026-12: the one AI note is
// the card on Today. Opening Trends must not spend a model call.
describe('Reports — no AI here', () => {
  it('asks no model for anything, and draws no notes', async () => {
    renderReports();
    expect((await screen.findAllByText('a day')).length).toBeGreaterThan(0);
    expect(insightsService.getWeeklyReport).not.toHaveBeenCalled();
    expect(insightsService.getTrendWatch).not.toHaveBeenCalled();
    expect(screen.queryByText(/A note on your week|Written by AI/)).toBeNull();
  });
});

describe('Reports — failures in plain words', () => {
  it('a report failure shows a sentence, not raw GraphQL text', async () => {
    const raw = rawGraphQLError('Cast to ObjectId failed for value "x" (type string) at path "_id"');
    reportsService.getOverview.mockRejectedValue(raw);
    reportsService.getTrends.mockRejectedValue(raw);
    renderReports();
    expect(await screen.findByText('Couldn’t load your reports. Try again.')).toBeInTheDocument();
    expect(screen.queryByText(/Cast to ObjectId/)).toBeNull();
  });
});

describe('Reports — every window is the local calendar', () => {
  it('the report sends a local `start`', async () => {
    renderReports();
    await waitFor(() => expect(reportsService.getTrends).toHaveBeenCalledWith({ days: 7, start: localDateStringDaysAgo(6) }));
    expect(reportsService.getOverview).toHaveBeenCalledWith({ days: 7, start: localDateStringDaysAgo(6) });
  });

  it('the download is a quiet link at the foot of the page, sends a local `start`, and a failure says so in words', async () => {
    reportsService.export.mockRejectedValue(Object.assign(new Error('Request failed with status code 500'), { response: { status: 500 } }));
    renderReports();
    const button = await screen.findByRole('button', { name: 'Download as a spreadsheet' });
    expect(screen.queryByText(/Export CSV/)).toBeNull();
    // Last on the page: after the food report, not
    // the first action under the title.
    const follows = (a, b) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(screen.getByTestId('reports-food'), button)).toBe(true);
    expect(within(screen.getByTestId('reports-food')).queryByRole('button', { name: /spreadsheet|export/i })).toBeNull();
    await waitFor(() => expect(button).not.toBeDisabled());
    fireEvent.click(button);
    await waitFor(() => expect(notify).toHaveBeenCalled());
    expect(reportsService.export).toHaveBeenCalledWith({ days: 7, start: localDateStringDaysAgo(6) });
    expect(notify).toHaveBeenCalledWith('Couldn’t download the report. Try again.', { tone: 'error' });
  });
});

describe('Reports — a failed read is never an empty week', () => {
  it('the overview failing alone is the report failing: no "nothing logged", no "no meals"', async () => {
    // Only BOTH halves failing used to count. With the overview down and the
    // highlights up, the page drew an empty day ribbon and "No meals logged
    // in this range" over a week that had plenty.
    reportsService.getOverview.mockRejectedValue(new Error('Request failed with status code 502'));
    renderReports();
    expect(await screen.findByText('Couldn’t load your reports')).toBeInTheDocument();
    expect(screen.queryByText(/No meals logged|Nothing logged in these days|No food logs/)).toBeNull();
    expect(screen.queryByTestId('meal-breakdown')).toBeNull();
    expect(screen.queryByText(/status code/)).toBeNull();
    // And the retry brings it back.
    reportsService.getOverview.mockResolvedValue({ success: true, data: overview });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect((await screen.findAllByText('a day')).length).toBeGreaterThan(0);
  });

  it('the highlights failing alone says so in their panel, not "Nothing stands out yet"', async () => {
    reportsService.getTrends.mockRejectedValue(new Error('boom'));
    renderReports();
    expect(await screen.findByTestId('highlights-failed')).toBeInTheDocument();
    expect(screen.getAllByText('a day').length).toBeGreaterThan(0);
  });
});

describe('Reports — under the Trends tabs', () => {
  it('does not repeat "Food" under the tab that already says it, nor the intro line', async () => {
    render(<MemoryRouter><Reports embedded /></MemoryRouter>);
    expect((await screen.findAllByText('a day')).length).toBeGreaterThan(0);
    expect(screen.queryByText('Food')).toBeNull();
    expect(screen.queryByText(/How your eating went/)).toBeNull();
    expect(screen.getByRole('heading', { name: 'This week', level: 2 })).toBeInTheDocument();
  });
});
