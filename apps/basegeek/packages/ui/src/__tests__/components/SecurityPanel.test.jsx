import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SecurityPanel from '../../components/SecurityPanel';
import { renderWithProviders } from '../testUtils';
import api from '../../api';
import { startAuthentication, startRegistration } from '@simplewebauthn/browser';

vi.mock('../../api', () => ({ default: { get: vi.fn(), post: vi.fn(), delete: vi.fn() } }));
vi.mock('@simplewebauthn/browser', () => ({
  startAuthentication: vi.fn(),
  startRegistration: vi.fn(),
}));

const CHROME_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 Chrome/120 Safari/537.36';
const PIXEL = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36';

function serve({ status, passkeys = [], devices = [] }) {
  api.get.mockImplementation((url) => {
    if (url.endsWith('/status')) return Promise.resolve({ data: status });
    if (url.endsWith('/passkeys')) return Promise.resolve({ data: { passkeys } });
    if (url.endsWith('/devices')) return Promise.resolve({ data: { devices } });
    return Promise.reject(new Error(`unexpected GET ${url}`));
  });
}

const PK = (id, name) => ({ id, deviceName: name, createdAt: '2026-12-24T00:00:00Z', lastUsedAt: null });
const DEV = (family, ua, extra = {}) => ({ family, userAgent: ua, firstSeen: Date.now(), lastSeen: Date.now(), verified: false, thisDevice: false, ...extra });

describe('SecurityPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('no passkey yet: offers to add one, no confirm step', async () => {
    serve({ status: { passkeys: 0, recoveryCodesLeft: 0, verified: false } });
    renderWithProviders(<SecurityPanel number={4} />);
    expect(await screen.findByText(/None yet/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add a passkey' })).toBeEnabled();
    expect(screen.queryByText(/Confirm it.s you/)).not.toBeInTheDocument();
  });

  it('first enrollment shows the recovery codes once', async () => {
    serve({ status: { passkeys: 0, recoveryCodesLeft: 0, verified: false } });
    api.post.mockImplementation((url) => {
      if (url.endsWith('/register/options')) return Promise.resolve({ data: { challengeId: 'c1', options: { challenge: 'x' } } });
      if (url.endsWith('/register/verify')) return Promise.resolve({ data: { ok: true, recoveryCodes: ['AAAAA-BBBBB', 'CCCCC-DDDDD'] } });
      return Promise.reject(new Error(url));
    });
    startRegistration.mockResolvedValue({ id: 'cred' });
    renderWithProviders(<SecurityPanel number={4} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Add a passkey' }));
    expect(await screen.findByText('AAAAA-BBBBB')).toBeInTheDocument();
    expect(startRegistration).toHaveBeenCalledWith({ optionsJSON: { challenge: 'x' } });
    const verifyCall = api.post.mock.calls.find(([u]) => u.endsWith('/register/verify'));
    expect(verifyCall[1]).toMatchObject({ challengeId: 'c1', response: { id: 'cred' } });
  });

  it('unverified with a passkey: changes are locked until confirmed', async () => {
    serve({
      status: { passkeys: 2, recoveryCodesLeft: 10, verified: false },
      passkeys: [PK('p1', 'Pixel'), PK('p2', 'Mac')],
      devices: [DEV('f1', CHROME_MAC, { thisDevice: true }), DEV('f2', PIXEL)],
    });
    renderWithProviders(<SecurityPanel number={4} />);
    expect(await screen.findByText(/Confirm it.s you to change these/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete passkey Pixel' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Sign out Android · Chrome' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'New set' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Add a passkey' })).toBeDisabled();
  });

  it('confirm with passkey runs the ceremony and reloads', async () => {
    serve({ status: { passkeys: 1, recoveryCodesLeft: 10, verified: false }, passkeys: [PK('p1', 'Pixel')] });
    api.post.mockImplementation((url) => {
      if (url.endsWith('/verify/options')) return Promise.resolve({ data: { challengeId: 'c9', options: { challenge: 'y' } } });
      if (url.endsWith('/verify/verify')) return Promise.resolve({ data: { ok: true } });
      return Promise.reject(new Error(url));
    });
    startAuthentication.mockResolvedValue({ id: 'cred1' });
    renderWithProviders(<SecurityPanel number={4} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith(
      '/auth/second-factor/verify/verify',
      { challengeId: 'c9', response: { id: 'cred1' } },
    ));
    // status, passkeys, devices again after the check
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(6));
  });

  it('verified: the last passkey still cannot be deleted; another device can be signed out', async () => {
    serve({
      status: { passkeys: 1, recoveryCodesLeft: 9, verified: true },
      passkeys: [PK('p1', 'Pixel')],
      devices: [DEV('f1', CHROME_MAC, { thisDevice: true, verified: true }), DEV('f2', PIXEL)],
    });
    api.delete.mockResolvedValue({ data: { ok: true } });
    renderWithProviders(<SecurityPanel number={4} />);
    expect(await screen.findByRole('button', { name: 'Delete passkey Pixel' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: /Sign out Mac/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Sign out Android · Chrome' }));
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/auth/second-factor/devices/f2'));
    expect(screen.getByText('Recovery codes: 9 left')).toBeInTheDocument();
  });

  it('a dismissed passkey prompt shows no error', async () => {
    serve({ status: { passkeys: 1, recoveryCodesLeft: 10, verified: false }, passkeys: [PK('p1', 'Pixel')] });
    api.post.mockResolvedValue({ data: { challengeId: 'c', options: {} } });
    startAuthentication.mockRejectedValue(Object.assign(new Error('cancelled'), { name: 'NotAllowedError' }));
    renderWithProviders(<SecurityPanel number={4} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(startAuthentication).toHaveBeenCalled());
    expect(screen.queryByRole('alert', { name: /error/i })).not.toBeInTheDocument();
    expect(screen.queryByText('cancelled')).not.toBeInTheDocument();
  });
});
