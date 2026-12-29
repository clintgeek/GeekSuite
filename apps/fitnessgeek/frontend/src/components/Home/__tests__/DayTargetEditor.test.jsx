/**
 * "Change today's target" is for one date. It used to write the weekday's slot
 * of the plan's weekly schedule, so raising one birthday Friday raised every
 * Friday. It writes one `day_overrides` entry now, keeps the other changed
 * days, and never touches the week.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const { getSettings, updateSettings } = vi.hoisted(() => ({
  getSettings: vi.fn(),
  updateSettings: vi.fn(),
}));
vi.mock('../../../services/settingsService.js', () => ({
  settingsService: { getSettings, updateSettings },
}));

import DayTargetEditor from '../DayTargetEditor.jsx';

const DAY = '2026-11-27';
const PLAN = { enabled: true, min_safe_calories: 1500, daily_calorie_target: 2000, weekly_schedule: Array(7).fill(2000) };
const stored = (nutrition_goal) => getSettings.mockResolvedValue({ data: { nutrition_goal } });
const saveAs = (value) => {
  fireEvent.change(screen.getByLabelText(/^Change /), { target: { value } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
};
const sent = async () => {
  await waitFor(() => expect(updateSettings).toHaveBeenCalledTimes(1));
  return updateSettings.mock.calls[0][0];
};

describe('DayTargetEditor', () => {
  beforeEach(() => {
    getSettings.mockReset();
    updateSettings.mockReset().mockResolvedValue({ success: true });
  });

  it('writes this date and nothing else of the plan', async () => {
    stored(PLAN);
    const onSaved = vi.fn();
    render(<DayTargetEditor day={DAY} goal={2000} planGoal={2000} onSaved={onSaved} />);
    saveAs('2400');
    expect(await sent()).toEqual({ nutrition_goal: { day_overrides: [{ date: DAY, calories: 2400 }] } });
    expect(await screen.findByText('Today’s target saved')).toBeInTheDocument();
    expect(onSaved).toHaveBeenCalled();
  });

  it('keeps the other changed days, replaces this one, and sends only date and calories', async () => {
    stored({ ...PLAN, day_overrides: [{ date: '2026-11-20', calories: 1800, __typename: 'X' }, { date: DAY, calories: 2200, __typename: 'X' }] });
    render(<DayTargetEditor day={DAY} goal={2200} planGoal={2000} changed />);
    saveAs('2400');
    expect((await sent()).nutrition_goal.day_overrides).toEqual([{ date: '2026-11-20', calories: 1800 }, { date: DAY, calories: 2400 }]);
  });

  it('"Back to your plan\'s number" takes this day out and leaves the others', async () => {
    stored({ ...PLAN, day_overrides: [{ date: '2026-11-20', calories: 1800 }, { date: DAY, calories: 2200 }] });
    render(<DayTargetEditor day={DAY} goal={2200} planGoal={2000} changed />);
    fireEvent.click(screen.getByRole('button', { name: 'Back to your plan’s number (2,000)' }));
    expect((await sent()).nutrition_goal.day_overrides).toEqual([{ date: '2026-11-20', calories: 1800 }]);
    expect(await screen.findByText('Today is back to your plan’s number')).toBeInTheDocument();
  });

  it('offers the way back only on a changed day, and typing the plan\'s number is a way back too', async () => {
    stored({ ...PLAN, day_overrides: [{ date: DAY, calories: 2200 }] });
    render(<DayTargetEditor day={DAY} goal={2200} planGoal={2000} />);
    expect(screen.queryByTestId('day-target-clear')).toBeNull();
    saveAs('2000');
    expect((await sent()).nutrition_goal.day_overrides).toEqual([]);
  });

  it('never goes under the plan\'s floor, and says what it saved', async () => {
    stored(PLAN);
    render(<DayTargetEditor day={DAY} goal={2000} planGoal={2000} />);
    saveAs('1000');
    expect((await sent()).nutrition_goal.day_overrides).toEqual([{ date: DAY, calories: 1500 }]);
    expect(await screen.findByText('Saved as 1,500, the lowest your plan goes')).toBeInTheDocument();
    expect(screen.getByLabelText('Change today’s target')).toHaveValue(1500);
  });

  it('names another day as "this day"', async () => {
    stored(PLAN);
    render(<DayTargetEditor day={DAY} isToday={false} goal={2000} planGoal={2000} />);
    fireEvent.change(screen.getByLabelText('Change this day’s target'), { target: { value: '2400' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('This day’s target saved')).toBeInTheDocument();
  });

  it.each([['', true], ['0', true], ['-5', true], ['1800', false]])('Save on "%s" is disabled: %s', (value, disabled) => {
    render(<DayTargetEditor day={DAY} goal={2000} planGoal={2000} />);
    fireEvent.change(screen.getByLabelText('Change today’s target'), { target: { value } });
    expect(screen.getByRole('button', { name: 'Save' }).disabled).toBe(disabled);
  });

  it.each([['could not be read', undefined], ['was removed meanwhile', { ...PLAN, enabled: false }]])('writes nothing when the plan %s', async (_, ng) => {
    stored(ng);
    render(<DayTargetEditor day={DAY} goal={2000} planGoal={2000} />);
    saveAs('2400');
    expect(await screen.findByText('Couldn’t save that. Try again.')).toBeInTheDocument();
    expect(updateSettings).not.toHaveBeenCalled();
  });
});
