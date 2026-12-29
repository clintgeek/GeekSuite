/** The page handed to a doctor (review 2026-12, B6): facts, with their counts. */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

process.env.TZ = 'America/Chicago';
const { api } = vi.hoisted(() => ({ api: { bp: vi.fn(), meds: vi.fn(), weights: vi.fn(), me: vi.fn() } }));
vi.mock('../../../services/bpService.js', () => ({ bpService: { getBPLogs: api.bp } }));
vi.mock('../../../services/medsService.js', () => ({ medsService: { list: api.meds } }));
vi.mock('../../../services/weightService.js', () => ({ weightService: { getWeightLogs: api.weights } }));
vi.mock('../../../services/userService.js', () => ({ userService: { getProfile: api.me } }));
const { default: DoctorSummary } = await import('../DoctorSummary.jsx');
const { buildDoctorSummary } = await import('../doctorSummary.js');
const { summaryPdf } = await import('../summaryPdf.js');
const { currentAverage } = await import('../../Weight/weightTrend.js');

const TODAY = '2026-10-17';
const bp = (day, time, systolic, diastolic, pulse = 66) => ({
  id: day + time, systolic, diastolic, pulse, log_date: `${day}T00:00:00.000Z`, measured_at: new Date(`${day}T${time}:00-05:00`).toISOString(),
});
const BP = [
  bp('2026-10-17', '07:42', 118, 74), bp('2026-10-16', '07:30', 128, 80), bp('2026-10-15', '07:30', 126, 78),
  bp('2026-10-15', '20:00', 190, 125), bp('2026-10-14', '20:00', 136, 84),
  bp('2026-08-20', '07:30', 150, 95), // 90 days, not 30
];
const weight = (day, weight_value) => ({ id: day, weight_value, log_date: `${day}T00:00:00.000Z`, source: 'manual' });
const WEIGHTS = [weight('2026-09-15', 224), weight('2026-09-20', 222), weight('2026-10-10', 219), weight('2026-10-16', 217)];
const MEDS = [
  { id: 'a', display_name: 'Lisinopril', strength: 'Lisinopril 10 MG Oral Tablet', times_of_day: ['morning'] },
  { id: 'b', display_name: 'Metformin 500 mg', strength: '500 MG', times_of_day: ['morning', 'evening'] },
  { id: 'c', display_name: 'Semaglutide', schedule_kind: 'some_days', schedule_days: ['mon'], times_of_day: [] },
  { id: 'd', display_name: 'Amlodipine', strength: '5 MG', times_of_day: [], stopped_on: '2026-10-01' },
];

const open = () => render(<MemoryRouter><DoctorSummary /></MemoryRouter>);
const lines = () => Object.fromEntries(screen.getAllByTestId('summary-line').map((l) => [l.querySelector('dt').textContent, l.querySelector('dd').textContent]));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-17T18:00:00-05:00'));
  api.bp.mockReset().mockResolvedValue({ success: true, data: BP });
  api.meds.mockReset().mockResolvedValue(MEDS);
  api.weights.mockReset().mockResolvedValue({ success: true, data: WEIGHTS });
  api.me.mockReset().mockResolvedValue({ name: 'Pat Example', profile: { age: 52, gender: 'female' } });
});
afterAll(() => vi.useRealTimers());

describe('the doctor’s summary', () => {
  it('names the person and the dates, and gives the average with its count and the crisis row', async () => {
    open();
    const page = await screen.findByTestId('doctor-summary');
    expect(page).toHaveTextContent('Pat Example');
    expect(page).toHaveTextContent('52 yr · Female · Sep 18 – Oct 17, 2026');
    const said = lines();
    expect(said.Average).toBe('140/88, from 5 readings');
    expect(said['Very high (crisis): over 180, or over 120']).toBe('1 reading');
    expect(said['Normal: under 120 and under 80']).toBe('1 reading');
    expect(said.Highest).toBe('190/125 on Oct 15, 8:00 PM');
    expect(said.Lowest).toBe('118/74 on Oct 17, 7:42 AM');
    expect(said['Morning average (4 AM to noon)']).toBe('124/77, from 3 readings');
    // Two evenings are not enough, and it says so.
    expect(said['Evening average (5 PM to midnight)']).toBe('Too few to average: 2 readings on 2 days');
    expect(screen.getAllByTestId('summary-reading')).toHaveLength(5);
    expect(screen.getAllByTestId('summary-reading')[1]).toHaveTextContent('Oct 16, 7:30 AM128/80pulse 66');
  });

  it('lists what is taken with strength and when, and what was stopped', async () => {
    open();
    await screen.findByTestId('doctor-summary');
    expect(lines()).toMatchObject({
      'Lisinopril 10 mg': 'Every day, morning',
      'Metformin 500 mg': 'Every day, morning and evening',
      Semaglutide: 'Mondays',
      'Amlodipine 5 mg': 'Stopped Oct 1, 2026',
    });
  });

  it('weight is the Weight page’s own 7-day average, at each end of the dates', async () => {
    open();
    await screen.findByTestId('doctor-summary');
    // Sep 20's average includes the weigh-in five days before it.
    expect(currentAverage(WEIGHTS.slice(0, 2))).toBe(223);
    expect(lines()).toMatchObject({ 'Start, Sep 20': '223.0 lb', 'End, Oct 16': '218.0 lb', Change: 'Down 5.0 lb' });
  });

  it('90 days takes in the older reading without asking again', async () => {
    open();
    await screen.findByTestId('doctor-summary');
    fireEvent.click(screen.getByRole('button', { name: '90 days' }));
    expect(lines().Average).toBe('141/89, from 6 readings');
    expect(api.bp).toHaveBeenCalledTimes(1);
    expect(api.bp).toHaveBeenCalledWith({ startDate: '2026-07-20' });
  });

  it('with nothing recorded it says so plainly', async () => {
    api.bp.mockResolvedValue({ success: true, data: [] });
    api.meds.mockResolvedValue([]);
    api.weights.mockResolvedValue({ success: true, data: [] });
    open();
    const page = await screen.findByTestId('doctor-summary');
    expect(page).toHaveTextContent('No readings in these dates.');
    expect(page).toHaveTextContent('None listed in FitnessGeek.');
    expect(page).toHaveTextContent('No weigh-ins in these dates.');
    expect(page).not.toHaveTextContent(/NaN|undefined|null|0\/0/);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a list that did not load is never shown as empty', async () => {
    api.meds.mockRejectedValue(new Error('502'));
    open();
    const page = await screen.findByTestId('doctor-summary');
    expect(page).toHaveTextContent('Couldn’t be loaded, so it is missing from this summary.');
    expect(page).not.toHaveTextContent('None listed');
    api.meds.mockResolvedValue(MEDS);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.getByTestId('doctor-summary')).toHaveTextContent('Metformin 500 mg'));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('the PDF', () => {
  it('90 days of two readings a day fits on two pages', async () => {
    const many = Array.from({ length: 180 }, (_, i) => {
      const d = new Date(Date.UTC(2026, 9, 17) - Math.floor(i / 2) * 86400000).toISOString().slice(0, 10);
      return bp(d, i % 2 ? '20:00' : '07:30', 120 + (i % 20), 76);
    });
    const doc = await summaryPdf(buildDoctorSummary({ days: 90, today: TODAY, name: 'Pat Example', bp: many, meds: MEDS, weights: WEIGHTS }));
    expect(doc.getNumberOfPages()).toBe(2);
  });
});
