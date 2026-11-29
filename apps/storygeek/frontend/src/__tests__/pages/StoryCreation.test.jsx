import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThemeProvider } from '@mui/material/styles';
import { MemoryRouter, Routes, Route, useParams } from 'react-router-dom';
import { lightTheme } from '../testUtils';
import api from '../../api';
import useAISettingsStore from '../../store/aiSettingsStore';
import StoryCreation from '../../pages/StoryCreation';

vi.mock('../../api', () => ({
  default: { get: vi.fn(), post: vi.fn(), delete: vi.fn() },
}));

vi.mock('@geeksuite/auth', () => ({
  useAuth: () => ({ user: { id: 'user-1' } }),
}));

function PlayStub() {
  const { storyId } = useParams();
  return <p>playing {storyId}</p>;
}

function renderCreate() {
  return render(
    <ThemeProvider theme={lightTheme}>
      <MemoryRouter initialEntries={['/create']}>
        <Routes>
          <Route path="/create" element={<StoryCreation />} />
          <Route path="/play/:storyId" element={<PlayStub />} />
        </Routes>
      </MemoryRouter>
    </ThemeProvider>
  );
}

const promptField = () => screen.getByLabelText(/how it begins/i);
const begin = () => screen.getByRole('button', { name: /begin the tale/i });

beforeEach(() => {
  vi.clearAllMocks();
  useAISettingsStore.setState({ selectedProvider: null, selectedModelId: null });
});

// Overnight 2026-11-29: this page is now the only way to begin a tale (the
// list's New Tale dialog is gone), so the dialog's guarantees live here.
describe('StoryCreation — the one way to begin a tale', () => {
  it('keeps Begin disabled until there is a prompt, and the title is optional', () => {
    renderCreate();
    expect(begin()).toBeDisabled();
    fireEvent.change(promptField(), { target: { value: 'A wanderer arrives at a crossroads.' } });
    expect(begin()).toBeEnabled();
    expect(screen.getByLabelText(/title \(optional\)/i)).not.toBeRequired();
  });

  it('sends exactly the start body, with a blank title saved as "Untitled Story", then opens the tale', async () => {
    const user = userEvent.setup();
    api.post.mockResolvedValue({ data: { storyId: 'story-3' } });
    renderCreate();
    fireEvent.change(promptField(), { target: { value: 'A wanderer arrives at a crossroads.' } });
    await user.click(begin());

    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
    const [path, body] = api.post.mock.calls[0];
    expect(path).toBe('/stories/start');
    // Pinned exactly: `startStorySchema` is `.strict()`, so an extra key (the
    // old `userId`) 400s every create.
    expect(body).toEqual({
      title: 'Untitled Story',
      genre: 'Fantasy',
      prompt: 'A wanderer arrives at a crossroads.',
    });
    expect(await screen.findByText('playing story-3')).toBeInTheDocument();
  });

  it('sends the model pinned in Settings (the old list dialog dropped it)', async () => {
    const user = userEvent.setup();
    useAISettingsStore.setState({ selectedProvider: 'groq', selectedModelId: 'llama-x' });
    api.post.mockResolvedValue({ data: { storyId: 'story-4' } });
    renderCreate();
    fireEvent.change(promptField(), { target: { value: 'A ship in the fog.' } });
    await user.click(begin());
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
    expect(api.post.mock.calls[0][1]).toEqual(expect.objectContaining({ provider: 'groq', model: 'llama-x' }));
  });

  it('stays on the form with the narrator’s words when it declines (never /play/undefined)', async () => {
    const user = userEvent.setup();
    api.post.mockResolvedValue({ data: { type: 'ai_unavailable', message: 'The narrator is resting. Try again soon.' } });
    renderCreate();
    fireEvent.change(promptField(), { target: { value: 'A ship in the fog.' } });
    await user.click(begin());
    expect(await screen.findByText('The narrator is resting. Try again soon.')).toBeInTheDocument();
    expect(screen.queryByText(/playing/)).not.toBeInTheDocument();
    expect(promptField()).toHaveValue('A ship in the fog.');
  });

  it('surfaces the server message rather than a generic failure', async () => {
    const user = userEvent.setup();
    api.post.mockRejectedValue(new Error("Validation failed — (root): Unrecognized key(s) in object: 'userId'"));
    renderCreate();
    fireEvent.change(promptField(), { target: { value: 'A ship in the fog.' } });
    await user.click(begin());
    expect(await screen.findByText(/Unrecognized key/)).toBeInTheDocument();
  });

  it('a hook fills in the prompt, title and genre', async () => {
    const user = userEvent.setup();
    renderCreate();
    await user.click(screen.getByRole('button', { name: /void drifter/i }));
    expect(promptField().value).toMatch(/abandoned alien ship/);
    expect(screen.getByLabelText(/title \(optional\)/i)).toHaveValue('Void Drifter');
    expect(screen.getByRole('button', { name: /void drifter/i })).toHaveAttribute('aria-pressed', 'true');
  });

  it('keeps the extra direction one tap away, and still sends it when written', async () => {
    const user = userEvent.setup();
    api.post.mockResolvedValue({ data: { storyId: 'story-5' } });
    renderCreate();
    const more = screen.getByRole('button', { name: /more for the game master/i });
    expect(more).toHaveAttribute('aria-expanded', 'false');
    await user.click(more);
    expect(more).toHaveAttribute('aria-expanded', 'true');
    fireEvent.change(screen.getByLabelText(/tone, setting, characters/i), { target: { value: 'Grim and quiet.' } });
    fireEvent.change(promptField(), { target: { value: 'A ship in the fog.' } });
    await user.click(begin());
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
    expect(api.post.mock.calls[0][1]).toEqual(expect.objectContaining({ description: 'Grim and quiet.' }));
  });
});
