// UX review 2026-11-18, FlockGeek 2: Home never said whether today's eggs
// were logged — the question a keeper opens the app with. A "Today" line
// under the greeting answers it.
//
// Overnight pass 2026-11-29: the same line now LOGS the day's eggs in one
// tap. While today is not logged it shows big count buttons built around the
// usual count at the pen; a tap records today's harvest at that pen, covering
// the days since the last harvest there, and the toast offers Undo.

import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import { MockedProvider } from '@apollo/client/testing';
import { localDateString } from '@geeksuite/utils';
import { GeekToastProvider } from '@geeksuite/ui';
import HomePage from '../pages/HomePage';
import userEvent from '@testing-library/user-event';
import { renderWithProviders, mockMatchMediaMatches } from './testUtils';
import {
  GET_BIRDS,
  GET_EGG_PRODUCTIONS,
  GET_HATCH_EVENTS,
  GET_LAST_EGG_PRODUCTION,
  GET_LOCATIONS,
} from '../graphql/queries';
import { DELETE_ENTITY, RECORD_EGG_PRODUCTION } from '../graphql/mutations';
import { LAST_PEN_KEY } from '../utils/harvestDefaults';

vi.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ user: { name: 'chef' } }) }));
// The sheet is stubbed: closed it renders nothing (as at md+); open, it offers
// one button that does what the real sheet does on a logged harvest — close
// itself through onOpenChange, then call onSuccess.
vi.mock('../components/QuickHarvestSheet', () => ({
  default: ({ open, onOpenChange, onSuccess }) =>
    open ? (
      <button type="button" onClick={() => { onOpenChange(false); onSuccess?.(); }}>
        Stub log harvest
      </button>
    ) : null,
}));

const egg = (id, date, eggsCount, locationId, daysObserved = 1) => ({
  id, date, eggsCount, daysObserved, locationId,
  avgEggWeightGrams: null, eggColor: null, eggSize: null, source: null, quality: null, notes: null,
});

/** A local calendar day `offset` days from today, stored as the gateway stores it. */
const dayIso = (offset) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${localDateString(d)}T00:00:00.000Z`;
};

const NORTH = { id: 'north', name: 'North Coop', type: 'coop', capacity: null, isActive: true, description: null, notes: null };
const SOUTH = { id: 'south', name: 'South Run', type: 'run', capacity: null, isActive: true, description: null, notes: null };

/**
 * `eggs` answers the first egg read; `afterLog`, if given, answers the refetch
 * after a log. `last` is the gateway's last harvest at the pen.
 */
function mocks({ eggs, afterLog, locations = [NORTH], last = null, onRecord, onDelete }) {
  const list = [
    { request: { query: GET_BIRDS, variables: {} }, result: { data: { birds: [] } } },
    { request: { query: GET_HATCH_EVENTS, variables: {} }, result: { data: { hatchEvents: [] } } },
    { request: { query: GET_EGG_PRODUCTIONS }, variableMatcher: () => true, result: { data: { eggProductions: eggs } } },
    { request: { query: GET_LOCATIONS, variables: {} }, result: { data: { flockLocations: locations } } },
    {
      request: { query: GET_LAST_EGG_PRODUCTION },
      variableMatcher: () => true,
      maxUsageCount: Number.POSITIVE_INFINITY,
      result: { data: { lastEggProduction: last } },
    },
    {
      request: { query: RECORD_EGG_PRODUCTION },
      variableMatcher: (vars) => { onRecord?.(vars); return true; },
      result: { data: { recordEggProduction: { id: 'new1' } } },
    },
    {
      request: { query: DELETE_ENTITY },
      variableMatcher: (vars) => { onDelete?.(vars); return true; },
      result: { data: { deleteFlockEntity: true } },
    },
  ];
  if (afterLog) {
    list.push({ request: { query: GET_EGG_PRODUCTIONS }, variableMatcher: () => true, result: { data: { eggProductions: afterLog } } });
    // ...and once more after an Undo.
    list.push({ request: { query: GET_EGG_PRODUCTIONS }, variableMatcher: () => true, result: { data: { eggProductions: eggs } } });
  }
  return list;
}

const render = (opts) =>
  renderWithProviders(
    <MockedProvider mocks={mocks(opts)}>
      <GeekToastProvider>
        <HomePage />
      </GeekToastProvider>
    </MockedProvider>
  );

const REAL_TZ = process.env.TZ;
beforeEach(() => window.localStorage.clear());
afterEach(() => {
  vi.useRealTimers();
  if (REAL_TZ === undefined) delete process.env.TZ;
  else process.env.TZ = REAL_TZ;
});

describe('Home — Today', () => {
  it('with one pen, offers one-tap counts around the usual count there, and Other', async () => {
    render({ eggs: [egg('e1', dayIso(-1), 8, 'north'), egg('e2', dayIso(-2), 8, 'north')], last: egg('e1', dayIso(-1), 8, 'north') });
    const today = await screen.findByTestId('home-today');
    expect(within(today).getByText('How many eggs from North Coop?')).toBeInTheDocument();
    const group = within(today).getByRole('group', { name: 'How many eggs from North Coop?' });
    const names = within(group).getAllByRole('button').map((b) => b.getAttribute('aria-label'));
    expect(names).toEqual(['Log 6 eggs', 'Log 7 eggs', 'Log 8 eggs', 'Log 9 eggs', 'Log 10 eggs']);
    // At md+ "Other" goes to the Egg log, where the full harvest panel lives.
    expect(within(today).getByRole('link', { name: 'Other' })).toHaveAttribute('href', '/egg-log');
  });

  it('one tap logs today at that pen, offers Undo, and the line then says it is logged', async () => {
    const user = userEvent.setup();
    const onRecord = vi.fn();
    const onDelete = vi.fn();
    const last = egg('e1', dayIso(-1), 8, 'north');
    render({
      eggs: [last],
      afterLog: [egg('new1', dayIso(0), 9, 'north'), last],
      last,
      onRecord,
      onDelete,
    });
    const button = await screen.findByRole('button', { name: 'Log 9 eggs' });
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);

    await waitFor(() => expect(onRecord).toHaveBeenCalled());
    expect(onRecord.mock.calls.at(-1)[0]).toEqual({
      date: localDateString(new Date()),
      eggsCount: 9,
      daysObserved: 1,
      locationId: 'north',
    });
    expect(await screen.findByText('Logged 9 eggs · North Coop')).toBeInTheDocument();
    const today = screen.getByTestId('home-today');
    await waitFor(() => expect(today).toHaveTextContent('Today: 9 eggs · North Coop'));
    // The pressed button is gone; focus is on the line that says what landed.
    await waitFor(() => expect(document.activeElement).toBe(today));
    // The pen is remembered for the sheet and for tomorrow.
    expect(window.localStorage.getItem(LAST_PEN_KEY)).toBe('north');

    await user.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(onDelete).toHaveBeenCalled());
    expect(onDelete.mock.calls.at(-1)[0]).toEqual({ type: 'eggproduction', id: 'new1' });
    expect(await screen.findByText('Removed the 9 eggs')).toBeInTheDocument();
  }, 30000);

  it('a harvest after a gap covers the days since the last one, and says so first', async () => {
    const user = userEvent.setup();
    const onRecord = vi.fn();
    const last = egg('e1', dayIso(-3), 24, 'north', 1);
    render({ eggs: [last], last, onRecord });
    expect(await screen.findByText(/Counts as 3 days, since the last harvest/)).toBeInTheDocument();
    const [button] = await screen.findAllByRole('button', { name: /^Log \d+ eggs$/ });
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);
    await waitFor(() => expect(onRecord).toHaveBeenCalled());
    expect(onRecord.mock.calls.at(-1)[0].daysObserved).toBe(3);
  }, 30000);

  it('with two pens and none remembered, does not guess: it offers the sheet instead', async () => {
    render({ eggs: [egg('e1', dayIso(-1), 8, 'north')], locations: [NORTH, SOUTH] });
    const today = await screen.findByTestId('home-today');
    await waitFor(() => expect(today).toHaveTextContent('Today: not logged yet'));
    expect(screen.queryByRole('button', { name: /^Log \d+ eggs?$/ })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Log eggs' })).toHaveAttribute('href', '/egg-log');
  });

  it('with two pens, uses the pen last logged on this device', async () => {
    window.localStorage.setItem(LAST_PEN_KEY, 'south');
    render({ eggs: [egg('e1', dayIso(-1), 4, 'south')], locations: [NORTH, SOUTH], last: egg('e1', dayIso(-1), 4, 'south') });
    expect(await screen.findByText('How many eggs from South Run?')).toBeInTheDocument();
  });

  // Pinned to a US evening (review 2026-11-20): 21:00 on 19 Nov in Chicago is
  // already 20 Nov in UTC. A harvest logged tonight is stored as 19 Nov (the
  // local day, at UTC midnight), so "today" must be the local day. Run on a
  // UTC machine, the old version of this test could not tell the two apart.
  it("says how many eggs are in today, and from which pen — today being the local day", async () => {
    process.env.TZ = 'America/Chicago';
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-20T03:00:00.000Z'));
    expect(localDateString(new Date())).toBe('2026-11-19');

    render({ eggs: [egg('e1', '2026-11-19T00:00:00.000Z', 9, 'north'), egg('e0', '2020-01-01T00:00:00.000Z', 8, 'north')] });
    const today = await screen.findByTestId('home-today');
    expect(await screen.findByText(/9 eggs · North Coop/)).toBeInTheDocument();
    expect(today).not.toHaveTextContent('How many eggs');
  });

  it("does not count tomorrow's UTC day as today on a US evening", async () => {
    process.env.TZ = 'America/Chicago';
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-20T03:00:00.000Z'));

    render({ eggs: [egg('e1', '2026-11-20T00:00:00.000Z', 9, 'north')] });
    const today = await screen.findByTestId('home-today');
    await waitFor(() => expect(today).toHaveTextContent('How many eggs from North Coop?'));
  });

  // Review 2026-11-20: on the phone the Today line's "Log eggs" opens the
  // sheet in place; once the log lands that button is gone, so the sheet's
  // focus return dropped to the page body. Focus goes to the Today line.
  it('after logging from the Today line on a phone, focus is on the Today line', async () => {
    const restore = mockMatchMediaMatches(true);
    try {
      const user = userEvent.setup();
      render({ eggs: [egg('e1', dayIso(-1), 8, 'north')], locations: [NORTH, SOUTH] });
      const today = await screen.findByTestId('home-today');
      await user.click(await screen.findByRole('button', { name: 'Log eggs' }));
      await user.click(await screen.findByRole('button', { name: 'Stub log harvest' }));
      await waitFor(() => expect(document.activeElement).toBe(today));
    } finally {
      restore();
    }
  }, 30000);

  it('on a phone, Other opens the harvest sheet in place', async () => {
    const restore = mockMatchMediaMatches(true);
    try {
      const user = userEvent.setup();
      render({ eggs: [egg('e1', dayIso(-1), 8, 'north')], last: egg('e1', dayIso(-1), 8, 'north') });
      await user.click(await screen.findByRole('button', { name: 'Other' }));
      expect(await screen.findByRole('button', { name: 'Stub log harvest' })).toBeInTheDocument();
    } finally {
      restore();
    }
  }, 30000);
});
