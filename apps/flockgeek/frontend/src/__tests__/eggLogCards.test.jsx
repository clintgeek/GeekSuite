// Overnight pass 2026-11-29: on a phone a harvest card listed every column
// (LOCATION, EGGS, DAYS, RATE, NOTES "-"), two records to a screen. It is now
// its date over one line: "9 eggs · North Coop", with the days and rate only
// when the harvest covers more than one day, and the note only when there is
// one. The past-day entry is worded for what it is.

import { describe, it, expect, vi, afterEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import { MockedProvider } from '@apollo/client/testing';
import EggLogPage from '../pages/EggLogPage';
import { GET_EGG_PRODUCTIONS, GET_LOCATIONS, GET_LAST_EGG_PRODUCTION } from '../graphql/queries';
import { renderWithProviders, mockMatchMediaMatches } from './testUtils';

vi.mock('../components/QuickHarvestSheet', () => ({ default: () => null }));

const egg = (id, date, eggsCount, daysObserved, notes = null) => ({
  id, date, eggsCount, daysObserved, locationId: 'north',
  avgEggWeightGrams: null, eggColor: null, eggSize: null, source: null, quality: null, notes,
});

const mocks = [
  {
    request: { query: GET_EGG_PRODUCTIONS },
    variableMatcher: () => true,
    maxUsageCount: Number.POSITIVE_INFINITY,
    result: {
      data: {
        eggProductions: [
          egg('e1', '2026-11-26T00:00:00.000Z', 9, 1),
          egg('e2', '2026-11-25T00:00:00.000Z', 27, 3, 'One cracked'),
        ],
      },
    },
  },
  {
    request: { query: GET_LOCATIONS, variables: {} },
    result: { data: { flockLocations: [{ id: 'north', name: 'North Coop', type: 'coop', capacity: null, isActive: true, description: null, notes: null }] } },
  },
  {
    request: { query: GET_LAST_EGG_PRODUCTION },
    variableMatcher: () => true,
    maxUsageCount: Number.POSITIVE_INFINITY,
    result: { data: { lastEggProduction: null } },
  },
];

let restore;
afterEach(() => { restore?.(); restore = undefined; });

describe('Egg log on a phone', () => {
  it('shows each harvest as its date over one summary line', async () => {
    restore = mockMatchMediaMatches(true);
    renderWithProviders(
      <MockedProvider mocks={mocks}>
        <EggLogPage />
      </MockedProvider>
    );
    const summaries = await screen.findAllByTestId('card-summary');
    expect(summaries).toHaveLength(2);
    expect(summaries[0]).toHaveTextContent(/^9 eggs · North Coop$/);
    expect(summaries[1]).toHaveTextContent('27 eggs · North Coop · 3 days, 9.0/day');
    expect(within(summaries[1]).getByText('One cracked')).toBeInTheDocument();
    expect(screen.queryByText('Notes')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Log an earlier day' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /detailed entry/i })).not.toBeInTheDocument();
  }, 30000);
});
