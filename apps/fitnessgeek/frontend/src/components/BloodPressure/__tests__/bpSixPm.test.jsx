/**
 * A reading taken at exactly 6:00 PM Central is stored at 00:00 UTC of the
 * NEXT day. That looked like a backfilled row (day known, time not), so the
 * reading lost its time everywhere and editing it moved it to tomorrow. The
 * row's own day tells the two apart: a backfilled row's `measured_at` is its
 * `log_date`, an evening reading's is the day after it.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

process.env.TZ = 'America/Chicago';

const { isDayResolutionInstant, splitInstantToLocal, formatLocalTime, readingWhen } = await import('../bpTimeUtils.js');
const { default: BPLogList } = await import('../BPLogList.jsx');
const { default: AddBPDialog } = await import('../AddBPDialog.jsx');
const { buildDoctorSummary } = await import('../../DoctorSummary/doctorSummary.js');

const row = (log_date, measured_at, extra = {}) => ({ id: measured_at, systolic: 131, diastolic: 84, pulse: 62, log_date: `${log_date}T00:00:00.000Z`, measured_at, ...extra });
const WINTER = row('2027-01-01', '2027-01-02T00:00:00.000Z'); // 6:00 PM CST
const SUMMER = row('2026-07-01', '2026-07-02T00:00:27.000Z'); // 7:00 PM CDT
const BACKFILLED = row('2026-10-07', '2026-10-07T00:00:00.000Z');
const NUDGED = row('2026-10-07', '2026-10-07T00:00:02.000Z'); // the backfill's collision nudge

describe('a reading at the first minute of the UTC day', () => {
  it('has a time unless that UTC day is the row’s own day (any viewer zone)', () => {
    expect([WINTER, SUMMER, BACKFILLED, NUDGED].map(isDayResolutionInstant)).toEqual([false, false, true, true]);
  });

  it('6:00 PM on Jan 1 splits to Jan 1 18:00, not Jan 2 with no time', () => {
    expect(splitInstantToLocal(WINTER)).toEqual({ date: '2027-01-01', time: '18:00' });
    expect(splitInstantToLocal(SUMMER)).toEqual({ date: '2026-07-01', time: '19:00' });
    expect(splitInstantToLocal(BACKFILLED)).toEqual({ date: '2026-10-07', time: '' });
  });

  it('says "6:00 PM" and "today 6:00 PM", where it said "" and "today"', () => {
    expect(formatLocalTime(WINTER)).toMatch(/^6:00\sPM$/);
    expect(readingWhen(WINTER, '2027-01-01')).toMatch(/^today 6:00\sPM$/);
    expect(readingWhen(BACKFILLED, '2026-10-08')).toBe('yesterday');
  });

  it('the list shows 6:00 PM, where it showed no time', () => {
    render(<BPLogList logs={[WINTER]} onDelete={() => {}} />);
    expect(screen.getAllByText(/6:00\sPM/).length).toBeGreaterThan(0);
  });

  it('correcting 131 to 129 saves it on Jan 1 at the same instant, not on Jan 2', async () => {
    const onAdd = vi.fn(async () => {});
    render(<AddBPDialog open mode="edit" initialValues={WINTER} onClose={() => {}} onAdd={onAdd} />);
    fireEvent.change(screen.getByLabelText(/systolic/i), { target: { value: '129' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onAdd).toHaveBeenCalled());
    expect(onAdd.mock.calls[0][0]).toMatchObject({ systolic: 129, date: '2027-01-01', measured_at: WINTER.measured_at });
  });

  it('the doctor’s evening average counts 6:00 PM readings: 131/84 from 3, not "No readings"', () => {
    const bp = [WINTER, row('2026-12-31', '2027-01-01T00:00:00.000Z'), row('2026-12-30', '2026-12-31T00:00:00.000Z')];
    const { sections, readings } = buildDoctorSummary({ days: 30, today: '2027-01-01', bp, meds: [], weights: [] });
    expect(Object.fromEntries(sections[0].lines)['Evening average (5 PM to midnight)']).toBe('131/84, from 3 readings');
    expect(readings[0].when).toBe('Jan 1, 6:00 PM');
  });
});
