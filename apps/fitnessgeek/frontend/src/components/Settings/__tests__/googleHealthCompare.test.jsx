import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import GoogleHealthCompare, { summarize, METRICS } from '../GoogleHealthCompare.jsx';

vi.mock('../../../services/googleHealthClient.js', () => ({ googleHealthClient: { compare: vi.fn() } }));
const { googleHealthClient: api } = await import('../../../services/googleHealthClient.js');

// Made-up numbers (public repo).
const side = (o = {}) => ({ steps: 8000, distanceM: 6000, totalKcal: 2500, restingHr: 55, sleepMin: 400, ...o });
const agree = (o = {}) => ({ steps: true, distanceM: true, totalKcal: true, restingHr: true, sleepMin: true, ...o });
const payload = (over = {}) => ({
  start: '2026-12-20', end: '2026-12-22', garmin: { available: true },
  days: [
    { date: '2026-12-20', partial: false, google: null, garmin: side(), agree: agree({ steps: null, distanceM: null, totalKcal: null, restingHr: null, sleepMin: null }) },
    { date: '2026-12-21', partial: false, google: side({ steps: 9000 }), garmin: side(), agree: agree({ steps: false }) },
    { date: '2026-12-22', partial: true, google: side(), garmin: side(), agree: agree() },
  ],
  ...over,
});

describe('GoogleHealthCompare', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows both raw numbers, newest first, and says "differs" in words', async () => {
    api.compare.mockResolvedValue(payload());
    render(<GoogleHealthCompare />);
    await screen.findByTestId('google-health-compare');
    const rows = screen.getAllByTestId(/^compare-row-/);
    expect(rows[0]).toHaveAttribute('data-testid', 'compare-row-2026-12-22');
    const r21 = screen.getByTestId('compare-row-2026-12-21');
    expect(within(r21).getByText('9,000')).toBeInTheDocument();
    expect(within(r21).getByText('8,000')).toBeInTheDocument();
    expect(within(r21).getByText('differs')).toBeInTheDocument();
  });

  it('a day with no Google reading shows a dash and no verdict, and does not count against the summary', async () => {
    api.compare.mockResolvedValue(payload());
    render(<GoogleHealthCompare />);
    const r20 = await screen.findByTestId('compare-row-2026-12-20');
    expect(within(r20).getByText('—')).toBeInTheDocument();
    expect(within(r20).queryByText(/close|differs/)).toBeNull();
    expect(screen.getByTestId('google-health-compare-summary')).toHaveTextContent('Steps: close on 1 of 2 days with both readings.');
  });

  it("today is labelled as a running total", async () => {
    api.compare.mockResolvedValue(payload());
    render(<GoogleHealthCompare />);
    expect(await screen.findByTestId('compare-row-2026-12-22')).toHaveTextContent('(so far)');
  });

  it('switching metric re-formats the columns (sleep as hours and minutes)', async () => {
    api.compare.mockResolvedValue(payload());
    render(<GoogleHealthCompare />);
    await screen.findByTestId('google-health-compare');
    fireEvent.click(screen.getByText('Sleep'));
    expect(within(screen.getByTestId('compare-row-2026-12-22')).getAllByText('6h 40m')).toHaveLength(2);
    expect(screen.getByTestId('google-health-compare-summary')).toHaveTextContent('Sleep: close on 2 of 2 days');
  });

  it('Garmin off: says so and still shows the Google side', async () => {
    api.compare.mockResolvedValue(payload({ garmin: { available: false, reason: 'not_enabled' }, days: [{ date: '2026-12-22', partial: true, google: side(), garmin: null, agree: agree({ steps: null }) }] }));
    render(<GoogleHealthCompare />);
    expect(await screen.findByText(/switched off for your account/)).toBeInTheDocument();
    expect(within(screen.getByTestId('compare-row-2026-12-22')).getByText('8,000')).toBeInTheDocument();
  });

  it('a load failure is a visible error', async () => {
    api.compare.mockRejectedValue(new Error('down'));
    render(<GoogleHealthCompare />);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });

  it('summarize counts only judged days', () => {
    expect(summarize(payload().days, 'steps')).toEqual({ close: 1, judged: 2 });
  });
});

describe('sleep formatting', () => {
  const fmt = METRICS.find((m) => m.key === 'sleepMin').fmt;
  it('rounds the total first: never "6h 60m" (Gemmy #3140)', () => {
    expect(fmt(419.6)).toBe('7h 00m');
    expect(fmt(419.4)).toBe('6h 59m');
    expect(fmt(425)).toBe('7h 05m');
  });
});
