/**
 * Review 2026-12, the report's own honesty: the spreadsheet called "readings"
 * held weekly ranges, there was no average anywhere, and the key to the
 * categories left out the most serious one.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

process.env.TZ = 'America/Chicago';
vi.mock('../../../services/userService.js', () => ({ userService: { getProfile: vi.fn(async () => null) } }));
vi.mock('../BPChartNivo.jsx', () => ({ default: () => null }));
const { default: BPReport } = await import('../BPReport.jsx');

const row = (day, time, systolic, diastolic, extra = {}) => ({
  id: day + time, systolic, diastolic, log_date: `${day}T00:00:00.000Z`,
  measured_at: time ? new Date(`${day}T${time}:00-05:00`).toISOString() : `${day}T00:00:00.000Z`, ...extra,
});
const LOGS = [
  row('2026-10-15', '19:30', 132, 82, { pulse: 70 }),
  row('2026-10-14', '07:05', 128, 80, { pulse: 66, notes: 'after "two" coffees, late' }),
  row('2026-10-13', '', 190, 124, { notes: '=1+1' }),
];

let saved;
beforeEach(() => {
  saved = null;
  URL.createObjectURL = vi.fn((blob) => { saved = { blob }; return 'blob:x'; });
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function click() { saved.name = this.download; });
});
afterEach(() => vi.restoreAllMocks());

const readText = (blob) => new Promise((resolve) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result);
  r.readAsText(blob);
});

describe('BP report', () => {
  it('the spreadsheet holds the readings themselves, oldest first', async () => {
    render(<BPReport bpLogs={LOGS} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Save every reading as a spreadsheet', hidden: true }));
    expect(saved.name).toMatch(/^blood-pressure-readings-\d{4}-\d\d-\d\d\.csv$/);
    expect((await readText(saved.blob)).replace(/^\uFEFF/, '').split('\r\n')).toEqual([
      'Date,Time,Systolic (mmHg),Diastolic (mmHg),Pulse (bpm),Note',
      // No time was recorded for this one, so none is made up; and a note is text, never a formula.
      "2026-10-13,,190,124,,'=1+1",
      '2026-10-14,07:05,128,80,66,"after ""two"" coffees, late"',
      '2026-10-15,19:30,132,82,70,',
      '',
    ]);
  });

  it('offers no "text" file that is really Markdown', () => {
    render(<BPReport bpLogs={LOGS} onClose={() => {}} />);
    expect(screen.queryByRole('button', { name: /as text/i, hidden: true })).toBeNull();
  });

  it('gives the average with its count, or says there are too few', () => {
    const { rerender } = render(<BPReport bpLogs={LOGS} onClose={() => {}} />);
    expect(screen.getByTestId('bp-report-average')).toHaveTextContent('Average 150/95, from 3 readings');
    rerender(<BPReport bpLogs={LOGS.slice(0, 1)} onClose={() => {}} />);
    expect(screen.getByTestId('bp-report-average')).toHaveTextContent('1 reading: too few to average.');
  });

  it('the key names every category in plain words, the most serious too', () => {
    render(<BPReport bpLogs={[LOGS[1]]} onClose={() => {}} />);
    expect(screen.getByText('Very high (crisis)')).toBeInTheDocument();
    expect(screen.getByText('(over 180, or over 120)')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/Stage \d|Elevated/);
  });
});
