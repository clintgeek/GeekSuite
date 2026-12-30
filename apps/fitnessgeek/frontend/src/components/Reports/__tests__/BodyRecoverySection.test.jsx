/**
 * Activity › Your last 90 days, with the service mocked: every change obeys
 * the smoothing rule, a person without the history sees nothing, and a failed
 * read is said as one.
 * All numbers are invented.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, fireEvent, waitFor } from '@testing-library/react';

process.env.TZ = 'America/Chicago';
vi.useFakeTimers({ toFake: ['Date'] });
vi.setSystemTime(new Date('2026-09-23T15:00:00-05:00'));

// Nivo cannot paint in jsdom; the sparkline is lazy anyway.
vi.mock('../BodyRecoverySparkline.jsx', () => ({
  default: ({ label, segments }) => <div data-testid="spark" data-segments={segments.length} aria-label={label} />,
}));

const influx = { getTrends: vi.fn() };
vi.mock('../../../services/influxService.js', () => ({ influxService: influx }));
vi.mock('../../../utils/logger.js', () => ({ default: { error: vi.fn(), debug: vi.fn() } }));

const { default: BodyRecoverySection, MORE_TRENDS_KEY } = await import('../BodyRecoverySection.jsx');

const END = '2026-09-23';
const ymd = (ago) => {
  const d = new Date(Date.UTC(2026, 8, 23 - ago));
  return d.toISOString().slice(0, 10);
};

/** 60 dense days: resting HR 60 a month ago, 56 this week. */
const TRENDS = {
  available: true,
  days: Array.from({ length: 60 }, (_, i) => {
    const ago = 59 - i;
    return {
      date: ymd(ago),
      restingHR: ago <= 6 ? 56 : ago >= 30 ? 60 : 58,
      overnightHRV: 40,
      sleepScore: 75,
      sleepHours: 7,
      steps: 8000,
      moderateMin: 20,
      vigorousMin: 5,
      activeKcal: 400,
      stressMean: 30,
      bodyBatteryHigh: 80,
      bodyBatteryLow: 20,
      spo2: 95,
      fitnessAge: ago === 3 ? 40 : null,
    };
  }),
  fitnessAge: { current: 40, chronological: 46, achievable: 37 },
};

beforeEach(() => {
  influx.getTrends.mockReset().mockResolvedValue(TRENDS);
  // The section's cards are behind "More activity trends"; these read them open.
  window.sessionStorage.setItem(MORE_TRENDS_KEY, '1');
});

const renderSection = () => render(<BodyRecoverySection />);

describe('Your last 90 days', () => {
  it('labels itself as the last 90 days, with no apology for the range toggle (D-5)', async () => {
    renderSection();
    expect(screen.getByRole('heading', { name: 'Your last 90 days' })).toBeInTheDocument();
    expect(screen.queryByText(/toggle/)).toBeNull();
    await screen.findByTestId('trend-restingHR');
  });

  it('states the comparison week once, at the top (D-6)', async () => {
    renderSection();
    expect(screen.getByTestId('body-recovery-window')).toHaveTextContent(
      'Each number is a 7-day average, compared with the same week a month ago (Aug 18–24).',
    );
    await screen.findByTestId('trend-restingHR');
  });

  // Garmin's history starting 32 days back (the harness fixture's shape): the
  // cards compare with the first week there is, Aug 23–29, and the header
  // said "Aug 18–24" above them — two different weeks (d-fixes). The header
  // states the week the cards actually use.
  it('the header names the week the cards compare with, even when the history starts later', async () => {
    influx.getTrends.mockResolvedValue({ ...TRENDS, days: TRENDS.days.slice(-32) });
    renderSection();
    const card = await screen.findByTestId('trend-restingHR');
    const header = screen.getByTestId('body-recovery-window');
    expect(header).toHaveTextContent('Each number is a 7-day average, compared with the week of Aug 23–29.');
    expect(within(card).queryByText(/vs /)).toBeNull();
    expect(within(card).queryByText(/Aug 18/)).toBeNull();
  });

  it('asks for 90 days ending on the local calendar day', async () => {
    renderSection();
    await screen.findByTestId('trend-restingHR');
    expect(influx.getTrends).toHaveBeenCalledWith({ days: 90, end: END });
  });

  it('resting HR: the 7-day mean, and the change against the week ~30 days earlier', async () => {
    renderSection();
    const card = await screen.findByTestId('trend-restingHR');
    expect(within(card).getByText('56')).toBeInTheDocument();
    expect(within(card).getByText('−4 bpm')).toBeInTheDocument();
    // The header named the week; the card doesn't repeat it (D-6).
    expect(within(card).queryByText(/Aug 18/)).toBeNull();
    expect(within(card).getByText(/Lower is better/)).toBeInTheDocument();
  });

  it('intensity minutes are a 7-day total, moderate + 2 × vigorous, against 150', async () => {
    renderSection();
    const card = await screen.findByTestId('trend-intensity');
    // (20 + 2 × 5) × 7 = 210
    expect(within(card).getByText('210')).toBeInTheDocument();
    // A sum, so not called an average (D-7): "210 min in the last 7 days".
    expect(within(card).getByText('min')).toBeInTheDocument();
    expect(within(card).getByText('in the last 7 days')).toBeInTheDocument();
    expect(within(card).queryByText(/min \/ week|7-day average/)).toBeNull();
    expect(within(card).getByText(/At or above the 150-minute guideline/)).toBeInTheDocument();
    expect(within(card).getByText(/vigorous minutes counted twice/)).toBeInTheDocument();
  });

  it('fitness age against actual age, dated', async () => {
    renderSection();
    const card = await screen.findByTestId('trend-fitness-age');
    expect(within(card).getByText('6 years younger than your age (46)')).toBeInTheDocument();
    expect(within(card).getByText(/as of Sep 20/)).toBeInTheDocument();
  });

  it('never shows SpO2 or breathing', async () => {
    renderSection();
    await screen.findByTestId('trend-restingHR');
    expect(screen.queryByText(/spo2|pulse ox|breathing|respiration/i)).toBeNull();
  });

  it('is the watch and nothing else: no weight, body scan or blood pressure cards', async () => {
    renderSection();
    await screen.findByTestId('trend-restingHR');
    expect(screen.getByText('Movement')).toBeInTheDocument();
    expect(screen.getByText('Heart and sleep')).toBeInTheDocument();
    for (const id of ['trend-weight', 'trend-body-comp', 'trend-bp']) expect(screen.queryByTestId(id)).toBeNull();
    expect(screen.queryByText(/weight|blood pressure|recovery/i)).toBeNull();
  });

  it.each([
    ['a 200 that says not_enabled', () => influx.getTrends.mockResolvedValue({ available: false, reason: 'not_enabled', days: [] })],
    ['a 403', () => influx.getTrends.mockRejectedValue(Object.assign(new Error('Forbidden'), { response: { status: 403 } }))],
  ])('no history to read (%s): the section is not there at all', async (_name, arrange) => {
    arrange();
    const { container } = renderSection();
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it.each([
    ['the data server is down', () => influx.getTrends.mockResolvedValueOnce({ available: false, days: [] })],
    ['the request failed', () => influx.getTrends.mockRejectedValueOnce(new Error('boom'))],
  ])('%s: said as a failure, with a retry that works', async (_name, arrange) => {
    arrange();
    renderSection();
    expect(await screen.findByTestId('garmin-unavailable')).toHaveTextContent('Couldn’t load your last 90 days. The rest of this page is up to date.');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByTestId('trend-restingHR')).toBeInTheDocument();
  });

  it('breaks the sparkline across a long gap', async () => {
    const gapped = {
      ...TRENDS,
      days: TRENDS.days.map((d, i) => (i >= 20 && i < 40 ? { ...d, restingHR: null } : d)),
    };
    influx.getTrends.mockResolvedValue(gapped);
    renderSection();
    const card = await screen.findByTestId('trend-restingHR');
    expect(await within(card).findByTestId('spark')).toHaveAttribute('data-segments', '2');
  });
});

describe('"More activity trends"', () => {
  const button = () => screen.findByRole('button', { name: 'More activity trends' });

  it('is closed until asked for, and nothing of the 90 days is drawn', async () => {
    window.sessionStorage.clear();
    renderSection();
    expect(await button()).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Your last 90 days')).toBeNull();
    expect(screen.queryByTestId('trend-restingHR')).toBeNull();
    fireEvent.click(await button());
    expect(screen.getByText('Your last 90 days')).toBeInTheDocument();
    expect(screen.getByTestId('trend-restingHR')).toBeInTheDocument();
  });

  it('stays as it was left for this session, and no longer', async () => {
    window.sessionStorage.clear();
    const first = renderSection();
    fireEvent.click(await button());
    first.unmount();
    const second = renderSection();
    expect(await button()).toHaveAttribute('aria-expanded', 'true');
    second.unmount();
    expect(window.localStorage.getItem(MORE_TRENDS_KEY)).toBeNull();
    window.sessionStorage.clear(); // the next session
    renderSection();
    expect(await button()).toHaveAttribute('aria-expanded', 'false');
  });
});
