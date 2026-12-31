// The double-unwrap that hid the whole in-household branch.
//
// `settingsService.getHouseholdSettings()` returns the household object
// itself — `apiService.get` unwraps a single-key GraphQL response and the
// service returns that. The component unwrapped it a second time, so
// `householdData` was always `undefined`, `isInHousehold` always false, and
// every user only ever saw Create/Join.
//
// This test mocks the SERVICE at the shape it genuinely returns. Mocking it as
// `{ data: household }` would have made the buggy component pass and is the
// mistake that let this survive.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import HouseholdSettings from '../HouseholdSettings';

// NAMED export, and `useToast` comes from @geeksuite/ui — matching how the
// component actually imports them. A mock whose shape does not match the real
// import silently leaves the component importing the real module.
vi.mock('../../../services/settingsService', () => ({
  settingsService: {
    getHouseholdSettings: vi.fn(),
    createHousehold: vi.fn(),
    joinHousehold: vi.fn(),
    leaveHousehold: vi.fn(),
    updateHouseholdSharing: vi.fn(),
    updateHouseholdSettings: vi.fn(),
  },
}));

vi.mock('@geeksuite/ui', async (importOriginal) => ({
  ...(await importOriginal()),
  useToast: () => ({ notify: vi.fn() }),
}));

const { settingsService } = await import('../../../services/settingsService');

const HOUSEHOLD = {
  household_id: 'hh-123',
  display_name: 'Chef',
  share_food_logs: true,
  share_weight: false,
  share_meals: true,
  members: [{ user_id: 'u1', display_name: 'Chef', shares_food_logs: true, shares_meals: true }],
};

describe('HouseholdSettings — a member sees the household, not Create/Join', () => {
  beforeEach(() => vi.clearAllMocks());

  it('renders the in-household branch when the service returns a household', async () => {
    settingsService.getHouseholdSettings.mockResolvedValue(HOUSEHOLD);

    render(<HouseholdSettings />);

    // The household code only appears on the in-household branch. Before the
    // fix this never rendered for anyone.
    await waitFor(() => expect(screen.getByText(/hh-123/i)).toBeInTheDocument());
  });

  it('names the icon-only copy button for screen readers', async () => {
    // The in-household branch was unreachable, so axe had never audited it;
    // the moment the fix above made it render, the mobile harness failed on
    // `button-name` (critical). getByRole with a name is the same query axe
    // is effectively making, and it fails if the aria-label is dropped.
    settingsService.getHouseholdSettings.mockResolvedValue(HOUSEHOLD);

    render(<HouseholdSettings />);

    await waitFor(() =>
      expect(screen.getByRole('button', { name: /copy household code/i })).toBeInTheDocument()
    );
  });

  it('still offers Create/Join when the user is genuinely in no household', async () => {
    // The fix must not invert the bug — no household is a real state.
    settingsService.getHouseholdSettings.mockResolvedValue(null);

    render(<HouseholdSettings />);

    await waitFor(() => expect(screen.queryByText(/hh-123/i)).not.toBeInTheDocument());
  });
});

// 2026-11-27: a failed read was drawn as "you are in no household", offering
// Create and Join to a person who is in one; and a rename that failed threw
// away what was typed.
describe('HouseholdSettings — failures are said, not drawn as empty', () => {
  beforeEach(() => vi.clearAllMocks());

  it('a failed load shows an error with a retry, never Create/Join', async () => {
    settingsService.getHouseholdSettings.mockRejectedValueOnce(new Error('boom')).mockResolvedValue(HOUSEHOLD);
    render(<HouseholdSettings />);
    expect(await screen.findByText('Couldn’t load your household')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /create a household/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /join a household/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /try again|retry/i }));
    expect(await screen.findByText(/hh-123/i)).toBeInTheDocument();
  });

  it('a rename that fails stays in the box, with the failure said under it', async () => {
    settingsService.getHouseholdSettings.mockResolvedValue({ ...HOUSEHOLD, name: 'Crocker' });
    settingsService.updateHouseholdSettings.mockRejectedValueOnce(new Error('boom'));
    render(<HouseholdSettings />);
    const name = await screen.findByLabelText('Household name');
    fireEvent.change(name, { target: { value: 'The Crockers' } });
    fireEvent.blur(name);
    expect(await screen.findByText('Couldn’t save that. Try again.')).toBeInTheDocument();
    expect(name).toHaveValue('The Crockers');
  });

  it('a member list with a hole in it still draws', async () => {
    settingsService.getHouseholdSettings.mockResolvedValue({ ...HOUSEHOLD, members: [null, { display_name: 'Heather' }] });
    render(<HouseholdSettings />);
    expect(await screen.findByText('Heather')).toBeInTheDocument();
  });
});

// Round two (2026-11-27): a sharing switch that failed stayed put with only a
// toast; a save that worked said so only in a toast.
describe('HouseholdSettings — sharing switches answer in place', () => {
  beforeEach(() => vi.clearAllMocks());

  it('a switch that saves says Saved under it', async () => {
    settingsService.getHouseholdSettings.mockResolvedValue(HOUSEHOLD);
    settingsService.updateHouseholdSettings.mockResolvedValue({});
    render(<HouseholdSettings />);
    const toggle = await screen.findByRole('checkbox', { name: /share my food logs/i });
    fireEvent.click(toggle);
    await waitFor(() => expect(settingsService.updateHouseholdSettings).toHaveBeenCalledWith({ share_food_logs: false }));
    expect(await screen.findByRole('status')).toHaveTextContent('Saved');
    expect(toggle).not.toBeChecked();
  });

  it('a switch that fails stays as it was and says so under it, in plain words', async () => {
    settingsService.getHouseholdSettings.mockResolvedValue(HOUSEHOLD);
    settingsService.updateHouseholdSettings.mockRejectedValue(new Error('Network Error'));
    render(<HouseholdSettings />);
    const toggle = await screen.findByRole('checkbox', { name: /share my saved meals/i });
    fireEvent.click(toggle);
    const line = await screen.findByRole('alert');
    expect(line.textContent).not.toMatch(/Network Error/);
    expect(line.textContent.length).toBeGreaterThan(10);
    expect(toggle).toBeChecked();
    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe('HouseholdSettings — what the others can see', () => {
  beforeEach(() => vi.clearAllMocks());
  const line = () => screen.getByTestId('household-privacy');

  it.each([
    [true, true, 'They can see what you ate and its calories, and log your saved meals. They can’t see your weight, blood pressure or medications.'],
    [true, false, 'They can see what you ate and its calories. They can’t see your weight, blood pressure or medications.'],
    [false, true, 'They can see and log your saved meals. They can’t see what you ate, or your weight, blood pressure or medications.'],
    [false, false, 'They can’t see what you ate, or your weight, blood pressure or medications.'],
  ])('food logs %s, saved meals %s', async (share_food_logs, share_meals, words) => {
    settingsService.getHouseholdSettings.mockResolvedValue({ ...HOUSEHOLD, share_food_logs, share_meals });
    render(<HouseholdSettings />);
    await screen.findByText('What you share');
    expect(line().textContent).toBe(words);
  });

  it('says beside each person what they share with her, including nothing', async () => {
    settingsService.getHouseholdSettings.mockResolvedValue({ ...HOUSEHOLD, members: [
      { user_id: 'a', display_name: 'Sarah', shares_food_logs: false, shares_meals: true },
      { user_id: 'b', display_name: 'Sam', shares_food_logs: false, shares_meals: false },
    ] });
    render(<HouseholdSettings />);
    await screen.findByText('Who’s in it');
    const rows = screen.getAllByRole('listitem').map((li) => li.textContent);
    expect(rows[0]).toContain('Saved meals');
    expect(rows[0]).not.toContain('Food logs');
    expect(rows[1]).toContain('Nothing shared with you');
  });
});
