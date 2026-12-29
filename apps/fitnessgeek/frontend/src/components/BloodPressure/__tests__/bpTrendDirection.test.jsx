/**
 * Review 2026-12: the trend read its two halves the wrong way round.
 *
 * Readings are sorted newest first, and the newer half was treated as the
 * older one, so a pressure that had climbed from the 120s to the 150s said
 * "Coming down", and one that had fallen said "Going up". No test named the
 * direction, only the row's label.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

process.env.TZ = 'America/Chicago';
const { default: BPInsights } = await import('../BPInsights.jsx');

// One reading a day, oldest first, ending today (2026-10-17).
const readings = (systolics) => systolics.map((systolic, i) => {
  const day = `2026-10-${String(17 - (systolics.length - 1 - i)).padStart(2, '0')}`;
  return { id: `r${i}`, systolic, diastolic: 80, log_date: `${day}T00:00:00.000Z`, measured_at: `${day}T13:00:00.000Z` };
});

const trendRow = () => screen.getByText('Trend, last 30 days').parentElement;

describe('BPInsights trend direction', () => {
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-17T18:00:00-05:00'));
  });
  afterAll(() => vi.useRealTimers());

  it('says "Going up" when the newer readings are higher than the older ones', () => {
    render(<BPInsights bpLogs={readings([120, 124, 130, 138, 144, 150])} />);
    expect(trendRow()).toHaveTextContent('Going up');
    expect(trendRow()).not.toHaveTextContent('Coming down');
  });

  it('says "Coming down" when the newer readings are lower than the older ones', () => {
    render(<BPInsights bpLogs={readings([150, 144, 138, 130, 124, 120])} />);
    expect(trendRow()).toHaveTextContent('Coming down');
    expect(trendRow()).not.toHaveTextContent('Going up');
  });

  it('does not depend on the order the readings arrive in', () => {
    render(<BPInsights bpLogs={[...readings([120, 124, 130, 138, 144, 150])].reverse()} />);
    expect(trendRow()).toHaveTextContent('Going up');
  });

  it('says "Steady" when the two halves are within 3 points', () => {
    render(<BPInsights bpLogs={readings([128, 130, 129, 131, 130, 129])} />);
    expect(trendRow()).toHaveTextContent('Steady');
  });

  it('says what it compared', () => {
    render(<BPInsights bpLogs={readings([120, 124, 130, 138, 144, 150])} />);
    expect(screen.getByTestId('bp-trend-basis')).toHaveTextContent(
      'Top number: the newest 3 readings average 144, the 3 before them 125. Within 3 counts as steady.',
    );
  });

  // Four readings used to be enough, two against two.
  it.each([
    // Ten days apart, so it is the count and not the span that is too small.
    ['too few readings in each half', readings([120, 122, 148, 150, 152]).map((r, i) => {
      const day = new Date(Date.parse('2026-10-17T13:00:00Z') - i * 2.5 * 86400000).toISOString();
      return { ...r, log_date: `${day.slice(0, 10)}T00:00:00.000Z`, measured_at: day };
    })],
    ['six readings crowded into three days', [...readings([120, 135, 150]), ...readings([121, 136, 151]).map((r) => ({ ...r, id: `${r.id}b`, measured_at: r.measured_at.replace('T13', 'T23') }))]],
    ['one reading', readings([150])],
  ])('gives no trend for %s', (_why, logs) => {
    render(<BPInsights bpLogs={logs} />);
    expect(screen.getByTestId('bp-trend')).toHaveTextContent('Trend, last 30 days Not enough readings yet');
    expect(document.body.textContent).not.toMatch(/Going up|Coming down|Steady/);
  });
});
