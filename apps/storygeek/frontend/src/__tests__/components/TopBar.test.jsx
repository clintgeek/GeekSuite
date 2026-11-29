import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { MemoryRouter } from 'react-router-dom';
import { lightTheme } from '../testUtils';
import usePlayTitleStore from '../../store/playTitleStore';
import TopBar from '../../components/TopBar';

vi.mock('@geeksuite/auth', () => {
  const value = { user: { id: 'u1', name: 'Chef' }, isAuthenticated: true, logout: () => {} };
  return { useAuth: () => value };
});
vi.mock('@geeksuite/user', () => ({
  useThemeMode: () => ({ theme: 'light', toggleTheme: () => {} }),
}));

function setPhone(phone) {
  window.matchMedia = vi.fn().mockImplementation((query) => ({
    matches: phone ? /max-width/.test(query) : /min-width/.test(query),
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }));
}

function renderAt(path) {
  return render(
    <ThemeProvider theme={lightTheme}>
      <MemoryRouter initialEntries={[path]}>
        <TopBar />
      </MemoryRouter>
    </ThemeProvider>
  );
}

const title = () => document.querySelector('[data-geek-topbar="title"]');

beforeEach(() => { usePlayTitleStore.setState({ title: null }); });

// Overnight 2026-11-29: a phone's play screen names the tale in the top bar
// instead of spending a second header row on it.
describe('TopBar title', () => {
  it('names the open tale on a phone', () => {
    setPhone(true);
    usePlayTitleStore.setState({ title: 'The Salt Road' });
    renderAt('/play/s1');
    expect(title()).toHaveTextContent('The Salt Road');
  });

  it('keeps the route title at desktop widths, where the page prints the name large', () => {
    setPhone(false);
    usePlayTitleStore.setState({ title: 'The Salt Road' });
    renderAt('/play/s1');
    expect(title()).toHaveTextContent('At the Table');
  });

  it('falls back to the route title while the tale is loading, and off the play screen', () => {
    setPhone(true);
    renderAt('/play/s1');
    expect(title()).toHaveTextContent('At the Table');
  });

  it('never shows a tale name on another page', () => {
    setPhone(true);
    usePlayTitleStore.setState({ title: 'The Salt Road' });
    renderAt('/');
    expect(screen.queryByText('The Salt Road')).not.toBeInTheDocument();
    expect(title()).toHaveTextContent('Your Tales');
  });
});
