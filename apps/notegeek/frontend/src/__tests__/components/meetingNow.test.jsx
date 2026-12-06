import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { screen, fireEvent, waitFor } from '@testing-library/react';
import { useLocation } from 'react-router-dom';
import { renderWithProviders } from '../testUtils';

vi.mock('@geeksuite/user', async () => {
  const actual = await vi.importActual('@geeksuite/user');
  return { ...actual, useAppPreferences: () => ({ preferences: {} }) };
});

import MeetingNow from '../../components/meetingNow/MeetingNow';
import { MEETINGS_NOW, MEETING_NOTE_CANDIDATES } from '../../components/meetingNow/useMeetingsNow';

function Probe() {
  const loc = useLocation();
  return <span data-testid="probe">{loc.pathname + loc.search}</span>;
}

const hour = (offset) => new Date(Date.now() + offset * 3600000).toISOString();
const me = { name: 'Chef', email: 'me@example.com', me: true };
const alex = { name: 'Alex Smith', email: 'alex@example.com', me: false };
const sam = { name: 'Sam Lee', email: 'sam@example.com', me: false };
const m = (id, title, attendees, extra = {}) => ({
  id, title, start: hour(-0.25), end: hour(0.25), response: 'accepted', attendeeCount: attendees.length, organizer: attendees[1] || me, attendees, ...extra,
});

const calendar = (answer) => ({ request: { query: MEETINGS_NOW }, result: { data: { meetingsNow: { asOf: hour(0), stale: false, now: [], next: [], recent: [], ...answer } } } });
const notes = (meetingNotes = [], personNotes = []) => ({
  request: { query: MEETING_NOTE_CANDIDATES, variables: { meeting: 'meeting', people: 'fd/1on1' } },
  result: { data: { meetingNotes, personNotes } },
});

const show = (mocks) => renderWithProviders(<><MeetingNow /><Probe /></>, { mocks });

describe('MeetingNow', () => {
  it('a meeting that is on starts a note titled and tagged for it', async () => {
    show([calendar({ now: [m('e1', 'Platform weekly', [me, alex, sam])] }), notes()]);
    const row = await screen.findByRole('button', { name: /Now: Platform weekly\. Start note/ });
    fireEvent.click(row);
    expect(screen.getByTestId('probe').textContent).toBe('/notes/new?type=handwritten&meeting=1&for=Platform%20weekly');
  });

  it('a note already started for it today is opened, not started again', async () => {
    show([
      calendar({ now: [m('e1', 'Platform weekly', [me, alex, sam])] }),
      notes([{ id: 'n7', tags: ['meeting/platform-weekly'], createdAt: new Date().toISOString() }]),
    ]);
    fireEvent.click(await screen.findByRole('button', { name: /Now: Platform weekly\. Open note/ }));
    expect(screen.getByTestId('probe').textContent).toBe('/notes/n7');
  });

  it('a meeting with one person who has 1:1 notes opens as their 1:1', async () => {
    show([
      calendar({ now: [m('e2', 'Catch up', [me, alex])] }),
      notes([], [{ id: 'old', tags: ['fd/1on1/alex'], createdAt: '2026-11-01T10:00:00.000Z' }]),
    ]);
    const row = await screen.findByRole('button', { name: /Now: 1:1 with Alex\. Start note/ });
    expect(row.getAttribute('data-meeting-kind')).toBe('oneOnOne');
    fireEvent.click(row);
    expect(screen.getByTestId('probe').textContent).toBe('/notes/new?type=handwritten&oneOnOne=alex');
  });

  it('says so when the calendar has gone quiet', async () => {
    show([calendar({ stale: true, asOf: hour(-5), now: [m('e1', 'Platform weekly', [me, alex, sam])] }), notes()]);
    expect(await screen.findByText(/last sent 5 hours ago/)).toBeTruthy();
  });

  it('nothing on, nothing next: draws nothing', async () => {
    const { container } = show([calendar({})]);
    await waitFor(() => expect(container.querySelector('[data-testid="meeting-now"]')).toBeNull());
  });

  it('the gateway cannot be asked: draws nothing, and does not throw', async () => {
    const { container } = show([{ request: { query: MEETINGS_NOW }, error: new Error('offline') }]);
    await new Promise((r) => setTimeout(r, 20));
    expect(container.querySelector('[data-testid="meeting-now"]')).toBeNull();
  });
});
