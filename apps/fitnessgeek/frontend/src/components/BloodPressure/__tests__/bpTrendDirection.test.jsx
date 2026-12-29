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
});
