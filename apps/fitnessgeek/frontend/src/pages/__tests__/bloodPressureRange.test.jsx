/**
 * "Last 30 days" is the 30 days up to today, as in the averages beside it.
 * It was the 30 days before the LATEST READING, and 31 of them.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const getBPLogs = vi.fn();
let chart = [];
let report = [];
vi.mock('../../services/bpService.js', () => ({ bpService: { getBPLogs: (...a) => getBPLogs(...a) } }));
vi.mock('../../services/fitnessGeekService.js', () => ({ fitnessGeekService: { getGarminHeartRate: async () => ({ series: [] }) } }));
vi.mock('@geeksuite/ui', async (importOriginal) => ({ ...(await importOriginal()), useToast: () => ({ notify: vi.fn() }) }));
vi.mock('../../components/BloodPressure/BPChartNivo.jsx', () => ({ default: ({ data }) => { chart = data.map((l) => l.id); return null; } }));
vi.mock('../../components/BloodPressure/BPReport.jsx', () => ({ default: ({ bpLogs }) => { report = bpLogs.map((l) => l.id); return null; } }));

const { default: BloodPressure } = await import('../BloodPressure.jsx');

const row = (day) => ({ id: day, systolic: 124, diastolic: 76, log_date: `${day}T00:00:00.000Z`, measured_at: `${day}T13:00:00.000Z` });
const show = (...days) => {
  getBPLogs.mockResolvedValue({ success: true, data: days.map(row) });
  render(<MemoryRouter><BloodPressure /></MemoryRouter>);
};
const title = () => screen.findByTestId('bp-donut-title');

beforeEach(() => {
  chart = [];
  report = [];
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 9, 17, 12)); // 30 days: Sep 18 to Oct 17
});
afterEach(() => vi.useRealTimers());

describe('the blood pressure range', () => {
  it('on Oct 17 with a latest reading of Oct 3, "last 30 days" is 2 readings, not 3 (Sep 10 is out)', async () => {
    show('2026-10-03', '2026-10-01', '2026-09-10');
    expect(await title()).toHaveTextContent('Readings by range, last 30 days');
    expect(screen.getByTestId('bp-range-row')).toHaveTextContent('2 readings');
    await waitFor(() => expect([...chart].sort()).toEqual(['2026-10-01', '2026-10-03']));
    fireEvent.click(screen.getByRole('button', { name: 'View report' }));
    await waitFor(() => expect([...report].sort()).toEqual(['2026-10-01', '2026-10-03']));
  });

  it('is 30 days, not 31: with a reading today, Sep 18 is in and Sep 17 is out', async () => {
    show('2026-10-17', '2026-09-18', '2026-09-17');
    await title();
    expect(screen.getByTestId('bp-range-row')).toHaveTextContent('2 readings');
  });

  it('opens on the year when the last 30 days have nothing, where it opened on "last 30 days"', async () => {
    show('2026-07-03', '2026-07-01');
    expect(await title()).toHaveTextContent('last year');
    fireEvent.click(screen.getByRole('button', { name: '7 days' }));
    expect(await screen.findByText('No readings in the last 7 days')).toBeInTheDocument();
  });
});
