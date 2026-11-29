import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, within, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThemeProvider } from '@mui/material/styles';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { lightTheme } from '../testUtils';
import api from '../../api';
import StoryList, { lastPlayedLabel } from '../../pages/StoryList';

vi.mock('../../api', () => ({
  default: { get: vi.fn(), post: vi.fn(), delete: vi.fn() },
}));

vi.mock('@geeksuite/auth', () => ({
  useAuth: () => ({ user: { id: 'user-1' } }),
}));

const registerPrimaryAction = vi.fn();
// Partial mock: testUtils' theme (createStoryTheme) calls createGeekSuiteTheme
// from this same module at import time, so the real exports must survive —
// only useGeekPrimaryAction is overridden here.
vi.mock('@geeksuite/ui', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    useGeekPrimaryAction: (config) => registerPrimaryAction(config),
  };
});

const { GeekToastProvider, GEEK_TOAST_ACTION_DURATION } = await import('@geeksuite/ui');

const storyFixtures = [
  {
    _id: 'story-1',
    title: 'The Fog-Bound Crossroads',
    genre: 'Fantasy',
    status: 'active',
    stats: { totalInteractions: 4, totalDiceRolls: 1 },
    worldState: { currentSituation: 'A crow watches from the mist.' },
    updatedAt: '2026-08-01T00:00:00.000Z',
  },
  {
    _id: 'story-2',
    title: 'Neon Dead Drop',
    genre: 'Cyberpunk',
    status: 'paused',
    stats: { totalInteractions: 0, totalDiceRolls: 0 },
    worldState: {},
    updatedAt: '2026-08-02T00:00:00.000Z',
  },
];

function renderStoryList() {
  return render(
    <ThemeProvider theme={lightTheme}>
      <MemoryRouter initialEntries={['/']}>
        {/* The real provider, not the no-op fallback: `handleDeleteStory` and
            the undo report failures through `useToast()`, so
            without it a test cannot tell a surfaced error from a swallowed
            one. Layout.jsx wraps the page the same way in the real app. */}
        <GeekToastProvider>
          <Routes>
            <Route path="/" element={<StoryList />} />
            <Route path="/create" element={<p>create page</p>} />
          </Routes>
        </GeekToastProvider>
      </MemoryRouter>
    </ThemeProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  api.get.mockResolvedValue({ data: storyFixtures });
});
afterEach(() => { vi.useRealTimers(); delete globalThis.jest; });

describe('StoryList', () => {
  it('registers the FAB with the "New Tale" label', async () => {
    renderStoryList();
    await waitFor(() => expect(registerPrimaryAction).toHaveBeenCalled());
    expect(registerPrimaryAction).toHaveBeenCalledWith(
      expect.objectContaining({ label: 'New Tale' })
    );
  });

  it('renders a card per story from the fixture', async () => {
    renderStoryList();
    expect(await screen.findByText('The Fog-Bound Crossroads')).toBeInTheDocument();
    expect(screen.getByText('Neon Dead Drop')).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith('/stories/user/user-1');
  });

  // Overnight 2026-11-29: one way to begin a tale. The New Tale dialog that
  // used to open here is gone; its guarantees (exact start body, blank title,
  // server message) moved to StoryCreation.test.jsx with the form itself.
  it('New Tale goes to the Set the Scene page instead of opening a dialog', async () => {
    const user = userEvent.setup();
    renderStoryList();
    await screen.findByText('The Fog-Bound Crossroads');

    await user.click(screen.getByRole('button', { name: /new tale/i }));
    expect(await screen.findByText('create page')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('the FAB goes to the Set the Scene page too', async () => {
    renderStoryList();
    await screen.findByText('The Fog-Bound Crossroads');
    const fab = registerPrimaryAction.mock.calls.at(-1)?.[0];
    act(() => fab.onClick());
    expect(await screen.findByText('create page')).toBeInTheDocument();
  });

  it('leads with the most recently played unfinished tale, with a filled Continue', async () => {
    const finishedNewest = {
      _id: 'story-0', title: 'Already Told', genre: 'Horror', status: 'completed',
      stats: { totalInteractions: 9 }, worldState: {}, updatedAt: '2026-08-05T00:00:00.000Z',
    };
    api.get.mockResolvedValue({ data: [finishedNewest, ...storyFixtures] });
    renderStoryList();
    const lead = await screen.findByRole('region', { name: /pick up where you left off/i });
    // A finished tale is never the one to carry on, even when it is newest.
    expect(within(lead).getByText('The Fog-Bound Crossroads')).toBeInTheDocument();
    expect(within(lead).queryByText('Already Told')).not.toBeInTheDocument();
    const cont = within(lead).getByRole('button', { name: 'Continue' });
    expect(cont.className).toMatch(/MuiButton-contained/);
    // The rest sit under "Other tales".
    const rest = screen.getByRole('region', { name: /other tales/i });
    expect(within(rest).getByText('Already Told')).toBeInTheDocument();
    expect(within(rest).getByText('Neon Dead Drop')).toBeInTheDocument();
  });

  it('tags only the tales that are not simply under way', async () => {
    renderStoryList();
    const active = (await screen.findByText('The Fog-Bound Crossroads')).closest('article');
    expect(within(active).queryByText(/^active$/i)).not.toBeInTheDocument();
    const paused = screen.getByText('Neon Dead Drop').closest('article');
    expect(within(paused).getByText('Paused')).toBeInTheDocument();
  });

  it('deletes a story through the delete confirm dialog', async () => {
    const user = userEvent.setup();
    api.delete.mockResolvedValue({});
    renderStoryList();
    // The delete control is icon-only, so its accessible name has to carry the
    // title — one "Delete" per card would be unusable with a screen reader
    // (a11y pass, 2026-09-05).
    await screen.findByText('Neon Dead Drop');
    const deleteButton = screen.getByRole('button', { name: 'Delete Neon Dead Drop' });

    await user.click(deleteButton);

    const confirmDialog = await screen.findByRole('dialog');
    expect(within(confirmDialog).getByText(/Neon Dead Drop/)).toBeInTheDocument();

    await user.click(within(confirmDialog).getByRole('button', { name: /^delete$/i }));

    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/stories/story-2'));
  });

  // S-D5 (2026-11-16): a delete goes to Recently deleted for 30 days, and the
  // confirm says so — "lost to the void … permanently destroyed" was the
  // wording of the hard delete this replaced.
  //
  // The toast's life is a clock: on real timers, a loaded machine could let
  // it run out between the toast appearing and the click (it did, 2026-11-17,
  // when the life was 4 s). The clock is faked here and moved on by hand to
  // the last millisecond of the life a toast with an action gets: Undo must
  // still be there to press. Testing Library only drives fake timers when it
  // sees a `jest` global, hence the two-line shim (vitest has none).
  it('says the tale can be restored for 30 days, and offers Undo after the delete', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    globalThis.jest = { advanceTimersByTime: (ms) => vi.advanceTimersByTime(ms) };
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    api.delete.mockResolvedValue({});
    api.post.mockResolvedValue({ data: { message: 'Story restored' } });
    renderStoryList();
    await screen.findByText('Neon Dead Drop');
    await user.click(screen.getByRole('button', { name: 'Delete Neon Dead Drop' }));

    const confirmDialog = await screen.findByRole('dialog');
    expect(within(confirmDialog).getByText(/Recently deleted/)).toBeInTheDocument();
    expect(within(confirmDialog).getByText(/restored from there for 30 days/i)).toBeInTheDocument();
    expect(within(confirmDialog).queryByText(/permanently/i)).not.toBeInTheDocument();

    // The toast is raised after this press, so until `pressed + life` it stands.
    const pressed = Date.now();
    await user.click(within(confirmDialog).getByRole('button', { name: /^delete$/i }));
    const undo = await screen.findByRole('button', { name: /^undo$/i });
    act(() => { vi.advanceTimersByTime(pressed + GEEK_TOAST_ACTION_DURATION - 1 - Date.now()); });
    expect(undo).toBeInTheDocument();
    await user.click(undo);
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/stories/story-2/restore'));
  });

  it('links to Recently deleted, even from an empty shelf', async () => {
    api.get.mockResolvedValue({ data: [] });
    renderStoryList();
    const link = await screen.findByRole('link', { name: /recently deleted/i });
    expect(link).toHaveAttribute('href', '/deleted');
  });

  // TODO_ORDER #15: the load-error branch now renders `GeekErrorState` with a
  // real retry, replacing the empty-shelves card a failed load used to show
  // indistinguishably from a genuinely empty library.
  it('names every delete button after the tale it deletes', async () => {
    renderStoryList();
    await screen.findByText('The Fog-Bound Crossroads');

    expect(screen.getByRole('button', { name: 'Delete The Fog-Bound Crossroads' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete Neon Dead Drop' })).toBeInTheDocument();
  });

  it('shows GeekEmptyState when the library is genuinely empty', async () => {
    api.get.mockResolvedValue({ data: [] });
    renderStoryList();
    expect(await screen.findByText('No tale on the table yet')).toBeInTheDocument();
    expect(document.querySelector('[data-geek-empty-state]')).not.toBeNull();
  });

  it('shows GeekErrorState with a working retry when the load fails', async () => {
    const user = userEvent.setup();
    // Persistent (not `-Once`): the retry below fires a second load, and any
    // future refactor that adds another is covered too. (The comment here used
    // to claim StoryList's effect "re-fires on its own re-renders" — it does
    // not: it is keyed on `user?.id`, a string, per the repo's effects-depend-
    // on-`user?.id` rule. The mock above also returns one frozen object.)
    api.get.mockRejectedValue(new Error('network down'));
    renderStoryList();

    expect(await screen.findByText(/shelves won't open/i)).toBeInTheDocument();
    expect(document.querySelector('[data-geek-error-state]')).not.toBeNull();

    api.get.mockResolvedValue({ data: storyFixtures });
    await user.click(screen.getByRole('button', { name: /try again/i }));

    expect(await screen.findByText('The Fog-Bound Crossroads')).toBeInTheDocument();
  });
});

// UX review 2026-11-18, StoryGeek #8: an 88-turn finished tale said
// "Continue" and "The opening scene is still being set".
describe('StoryList — finished and under-way tales', () => {
  const finished = {
    _id: 'story-9', title: 'The House on Ashfield Lane', genre: 'Horror', status: 'completed',
    stats: { totalInteractions: 88, totalDiceRolls: 12 }, worldState: {},
    updatedAt: '2026-08-03T00:00:00.000Z',
  };
  const underWay = {
    _id: 'story-8', title: 'The Salt Road', genre: 'Adventure', status: 'active',
    stats: { totalInteractions: 41, totalDiceRolls: 3 }, worldState: {},
    updatedAt: '2026-08-04T00:00:00.000Z',
  };

  it('a completed tale offers Read and never says the opening is still being set', async () => {
    api.get.mockResolvedValue({ data: [finished] });
    renderStoryList();
    const card = (await screen.findByText('The House on Ashfield Lane')).closest('article');
    expect(within(card).getByRole('button', { name: 'Read' })).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument();
    expect(within(card).queryByText(/still being set/i)).not.toBeInTheDocument();
    expect(within(card).getByText('The tale has reached its end.')).toBeInTheDocument();
  });

  it('a tale with turns and no situation is under way, not being set up', async () => {
    api.get.mockResolvedValue({ data: [underWay, storyFixtures[1]] });
    renderStoryList();
    const card = (await screen.findByText('The Salt Road')).closest('article');
    expect(within(card).getByText('The tale is under way.')).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Continue' })).toBeInTheDocument();
    // A tale with no turns yet still says its opening is being set.
    const fresh = screen.getByText('Neon Dead Drop').closest('article');
    expect(within(fresh).getByText('The opening scene is still being set.')).toBeInTheDocument();
  });
});

// Local calendar days, not 24-hour blocks (the brief's "dates are local days").
describe('lastPlayedLabel', () => {
  const now = new Date(2026, 10, 29, 8, 0); // 29 Nov 2026, 08:00 local
  it('counts calendar days', () => {
    expect(lastPlayedLabel(new Date(2026, 10, 29, 0, 5), now)).toBe('today');
    expect(lastPlayedLabel(new Date(2026, 10, 28, 23, 30), now)).toBe('yesterday');
    expect(lastPlayedLabel(new Date(2026, 10, 25, 12, 0), now)).toBe('4 days ago');
  });
  it('falls back to a date after a week, with the year only when it differs', () => {
    expect(lastPlayedLabel(new Date(2026, 10, 2, 12, 0), now)).toBe('Nov 2');
    expect(lastPlayedLabel(new Date(2025, 10, 2, 12, 0), now)).toBe('Nov 2, 2025');
  });
});
