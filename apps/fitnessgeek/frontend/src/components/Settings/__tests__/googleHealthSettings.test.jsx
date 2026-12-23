import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import GoogleHealthSettings from '../GoogleHealthSettings.jsx';

vi.mock('../../../services/googleHealthClient.js', () => ({
  googleHealthClient: { status: vi.fn(), connectUrl: vi.fn(), syncNow: vi.fn(), disconnect: vi.fn(), compare: vi.fn() },
}));
const { googleHealthClient: api } = await import('../../../services/googleHealthClient.js');

const status = (over) => ({ configured: true, connected: false, status: 'not_connected', reason: null, lastSyncAt: null, lastSyncError: null, ...over });

describe('GoogleHealthSettings', () => {
  beforeEach(() => vi.clearAllMocks());

  it('draws nothing when the server has no Google credentials (shipping it changes no one\'s page)', async () => {
    api.status.mockResolvedValue(status({ configured: false }));
    const { container } = render(<GoogleHealthSettings returnResult={null} />);
    await waitFor(() => expect(api.status).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it('draws nothing, quietly, when the status read fails', async () => {
    api.status.mockRejectedValue(new Error('down'));
    const { container } = render(<GoogleHealthSettings returnResult={null} />);
    await waitFor(() => expect(api.status).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it('not connected: offers Connect and says it is read-only', async () => {
    api.status.mockResolvedValue(status());
    render(<GoogleHealthSettings returnResult={null} />);
    expect(await screen.findByRole('button', { name: 'Connect Google Health' })).toBeTruthy();
    expect(screen.getByText(/never writes/i)).toBeTruthy();
  });

  it('needs_reconnect is a visible warning, never a quiet stale card', async () => {
    api.status.mockResolvedValue(status({ status: 'needs_reconnect', reason: 'invalid_grant' }));
    render(<GoogleHealthSettings returnResult={null} />);
    expect(await screen.findByTestId('google-health-reconnect')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reconnect Google Health' })).toBeTruthy();
    expect(screen.getByTestId('google-health-reconnect').textContent).toMatch(/out of date/);
  });

  it('connected: shows last update, Update now, and Disconnect asks before it does anything', async () => {
    api.status.mockResolvedValue(status({ connected: true, status: 'connected', lastSyncAt: new Date().toISOString() }));
    api.disconnect.mockResolvedValue({ removed: true });
    render(<GoogleHealthSettings returnResult={null} />);
    expect(await screen.findByTestId('google-health-synced')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
    expect(api.disconnect).not.toHaveBeenCalled(); // asked first
    fireEvent.click(screen.getByRole('button', { name: 'Yes, disconnect' }));
    await waitFor(() => expect(api.disconnect).toHaveBeenCalledTimes(1));
  });

  it('a failed sync says so in words', async () => {
    api.status.mockResolvedValue(status({ connected: true, status: 'connected' }));
    api.syncNow.mockRejectedValue(new Error('x'));
    render(<GoogleHealthSettings returnResult={null} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Update now' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
  });

  it('shows what the OAuth callback reported', async () => {
    api.status.mockResolvedValue(status());
    render(<GoogleHealthSettings returnResult="scopes" />);
    expect(await screen.findByText(/all three permissions/i)).toBeTruthy();
  });

  it('connected: the Garmin comparison is behind a toggle and loads only when opened', async () => {
    api.status.mockResolvedValue(status({ connected: true, status: 'connected' }));
    api.compare.mockResolvedValue({ garmin: { available: true }, days: [] });
    render(<GoogleHealthSettings returnResult={null} />);
    const toggle = await screen.findByTestId('google-health-compare-toggle');
    expect(api.compare).not.toHaveBeenCalled();
    fireEvent.click(toggle);
    expect(await screen.findByTestId('google-health-compare')).toBeInTheDocument();
    expect(api.compare).toHaveBeenCalledWith(14);
  });

  it('not connected: no comparison offered', async () => {
    api.status.mockResolvedValue(status());
    render(<GoogleHealthSettings returnResult={null} />);
    await screen.findByTestId('google-health-settings');
    expect(screen.queryByTestId('google-health-compare-toggle')).toBeNull();
  });
});
