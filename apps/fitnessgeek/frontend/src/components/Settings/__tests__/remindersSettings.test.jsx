/**
 * Settings › Reminders: a switch and a time per reminder, all off until asked
 * for. Permission is asked only when one is turned on; turning the last one off
 * removes this device. Writes go to setFitnessReminders, only what changed.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { stubPush, unstubPush } from '../../../test/pushStub.js';

vi.mock('../../../services/remindersService.js', () => ({
  remindersService: {
    getReminders: vi.fn(),
    setReminders: vi.fn(),
    getVapidKey: vi.fn(),
    saveSubscription: vi.fn(),
    removeSubscription: vi.fn(),
  },
}));
vi.mock('../../../services/medsService.js', () => ({ medsService: { list: vi.fn() } }));

const { remindersService } = await import('../../../services/remindersService.js');
const { medsService } = await import('../../../services/medsService.js');
const { default: RemindersSettings } = await import('../RemindersSettings.jsx');

const prefs = (on = {}) => {
  const group = (name, times) => Object.fromEntries(Object.entries(times).map(([k, at]) => [k, { on: false, at, ...on[`${name}.${k}`] }]));
  return {
    meals: group('meals', { breakfast: '08:30', lunch: '12:30', dinner: '19:00' }),
    meds: group('meds', { morning: '08:00', afternoon: '13:00', evening: '19:00', bedtime: '22:00' }),
  };
};
const MEDS = [
  { id: 'm1', display_name: 'Lisinopril', times_of_day: ['morning'] },
  { id: 'm2', display_name: 'Statin', times_of_day: ['bedtime'] },
  { id: 'm3', display_name: 'Ibuprofen', times_of_day: ['evening'], schedule_kind: 'as_needed' },
  { id: 'm4', display_name: 'Old one', times_of_day: ['afternoon'], stopped_on: '2020-01-01' },
];

const toggle = (name) => screen.getByRole('checkbox', { name: new RegExp(`^${name}`) });
const find = (name) => screen.findByRole('checkbox', { name: new RegExp(`^${name}`) });

beforeEach(() => {
  vi.clearAllMocks();
  remindersService.getReminders.mockResolvedValue(prefs());
  remindersService.setReminders.mockResolvedValue(prefs());
  remindersService.getVapidKey.mockResolvedValue('BEl6-_8');
  remindersService.saveSubscription.mockResolvedValue({ id: 's1' });
  remindersService.removeSubscription.mockResolvedValue(true);
  medsService.list.mockResolvedValue(MEDS);
});
afterEach(unstubPush);

describe('what is shown', () => {
  it('every meal off, with no time fields, and nothing asked for', async () => {
    const push = stubPush();
    render(<RemindersSettings />);
    for (const name of ['Breakfast', 'Lunch', 'Dinner']) expect(await find(name)).not.toBeChecked();
    expect(screen.queryByLabelText(/reminder time/)).toBeNull();
    expect(push.notification.requestPermission).not.toHaveBeenCalled();
    expect(remindersService.setReminders).not.toHaveBeenCalled();
  });

  it('a medication row only for a time of day with something to take', async () => {
    stubPush();
    render(<RemindersSettings />);
    expect(await find('Morning medication')).toBeInTheDocument();
    expect(toggle('Bedtime medication')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: /Afternoon medication/ })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: /Evening medication/ })).toBeNull();
    expect(screen.queryByText(/Lisinopril/)).toBeNull();
  });

  it('keeps a row that is on, so it can be turned off', async () => {
    stubPush({ permission: 'granted', subscribed: true });
    medsService.list.mockResolvedValue([]);
    remindersService.getReminders.mockResolvedValue(prefs({ 'meds.evening': { on: true } }));
    render(<RemindersSettings />);
    expect(await find('Evening medication')).toBeChecked();
    expect(screen.queryByRole('checkbox', { name: /Morning medication/ })).toBeNull();
  });

  it('a failed read offers a retry and no switches', async () => {
    stubPush();
    remindersService.getReminders.mockRejectedValueOnce(new Error('nope'));
    render(<RemindersSettings />);
    fireEvent.click(await screen.findByRole('button', { name: /try again|retry/i }));
    expect(await find('Breakfast')).toBeInTheDocument();
  });
});

describe('turning one on', () => {
  it('asks permission, saves this device with its time zone, then the one switch', async () => {
    const push = stubPush();
    render(<RemindersSettings />);
    fireEvent.click(await find('Lunch'));
    await waitFor(() => expect(remindersService.setReminders).toHaveBeenCalledWith({ meals: { lunch: { on: true } } }));
    expect(push.notification.requestPermission).toHaveBeenCalledTimes(1);
    expect(push.pushManager.subscribe).toHaveBeenCalledWith(expect.objectContaining({ userVisibleOnly: true }));
    expect(remindersService.saveSubscription).toHaveBeenCalledWith(expect.objectContaining({
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    }));
    expect(toggle('Lunch')).toBeChecked();
    expect(screen.getByLabelText('Lunch reminder time')).toHaveValue('12:30');
    expect(await screen.findByText('Saved')).toBeInTheDocument();
  });

  it('refused: stays off, nothing saved, and says how to allow them', async () => {
    stubPush({ answer: 'denied' });
    render(<RemindersSettings />);
    fireEvent.click(await find('Lunch'));
    expect(await screen.findByTestId('reminders-blocked')).toHaveTextContent(/blocked.*settings/i);
    expect(toggle('Lunch')).not.toBeChecked();
    expect(remindersService.setReminders).not.toHaveBeenCalled();
    expect(remindersService.saveSubscription).not.toHaveBeenCalled();
  });

  it('dismissed: stays off and says so', async () => {
    stubPush({ answer: 'default' });
    render(<RemindersSettings />);
    fireEvent.click(await find('Lunch'));
    expect(await screen.findByText(/weren’t allowed/i)).toBeInTheDocument();
    expect(toggle('Lunch')).not.toBeChecked();
    expect(remindersService.setReminders).not.toHaveBeenCalled();
  });

  it('a device that cannot be saved leaves the switch off and says so', async () => {
    stubPush();
    remindersService.saveSubscription.mockRejectedValue(new Error('offline'));
    render(<RemindersSettings />);
    fireEvent.click(await find('Lunch'));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Couldn’t/);
    expect(toggle('Lunch')).not.toBeChecked();
    expect(remindersService.setReminders).not.toHaveBeenCalled();
  });
});

describe('turning off, and times', () => {
  beforeEach(() => {
    remindersService.getReminders.mockResolvedValue(prefs({ 'meals.lunch': { on: true }, 'meals.dinner': { on: true } }));
  });

  it('removes this device only when the last one goes off', async () => {
    const push = stubPush({ permission: 'granted', subscribed: true });
    render(<RemindersSettings />);
    fireEvent.click(await find('Lunch'));
    await waitFor(() => expect(remindersService.setReminders).toHaveBeenCalledWith({ meals: { lunch: { on: false } } }));
    expect(remindersService.removeSubscription).not.toHaveBeenCalled();
    fireEvent.click(toggle('Dinner'));
    await waitFor(() => expect(remindersService.removeSubscription).toHaveBeenCalledWith('https://push.example.test/abc'));
    await waitFor(() => expect(push.subscription.unsubscribe).toHaveBeenCalled());
  });

  it('saves a changed time, only the time', async () => {
    stubPush({ permission: 'granted', subscribed: true });
    render(<RemindersSettings />);
    const field = await screen.findByLabelText('Lunch reminder time');
    fireEvent.change(field, { target: { value: '13:15' } });
    fireEvent.blur(field);
    await waitFor(() => expect(remindersService.setReminders).toHaveBeenCalledWith({ meals: { lunch: { at: '13:15' } } }));
    expect(remindersService.setReminders).toHaveBeenCalledTimes(1);
  });

  it('a time left on screen is saved when the page goes', async () => {
    stubPush({ permission: 'granted', subscribed: true });
    const view = render(<RemindersSettings />);
    fireEvent.change(await screen.findByLabelText('Lunch reminder time'), { target: { value: '13:15' } });
    view.unmount();
    await waitFor(() => expect(remindersService.setReminders).toHaveBeenCalledWith({ meals: { lunch: { at: '13:15' } } }));
  });

  it('a failed switch goes back and says so', async () => {
    stubPush({ permission: 'granted', subscribed: true });
    remindersService.setReminders.mockRejectedValue(new Error('down'));
    render(<RemindersSettings />);
    fireEvent.click(await find('Lunch'));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Couldn’t/);
    expect(toggle('Lunch')).toBeChecked();
  });

  it('on, but not for this device: one button sends them here', async () => {
    const push = stubPush();
    render(<RemindersSettings />);
    const here = await screen.findByTestId('reminders-not-here');
    expect(push.notification.requestPermission).not.toHaveBeenCalled();
    fireEvent.click(within(here).getByRole('button'));
    await waitFor(() => expect(remindersService.saveSubscription).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByTestId('reminders-not-here')).toBeNull());
    expect(remindersService.setReminders).not.toHaveBeenCalled();
  });
});

describe('where reminders cannot arrive', () => {
  it('a browser without push: plain words, and nothing to turn on', async () => {
    stubPush({ supported: false });
    render(<RemindersSettings />);
    expect(await find('Lunch')).toBeDisabled();
    expect(screen.getByTestId('reminders-unsupported')).toHaveTextContent(/can’t show reminders/);
  });

  it('an iPhone not on the Home Screen: says to add it first', async () => {
    stubPush({ ios: true, supported: false });
    render(<RemindersSettings />);
    expect(await find('Lunch')).toBeDisabled();
    expect(screen.getByTestId('reminders-ios')).toHaveTextContent(/Add to Home Screen/);
  });

  it('a server with no push keys says so', async () => {
    stubPush();
    remindersService.getVapidKey.mockResolvedValue(null);
    render(<RemindersSettings />);
    expect(await screen.findByTestId('reminders-server-off')).toBeInTheDocument();
    expect(toggle('Lunch')).toBeDisabled();
  });
});
