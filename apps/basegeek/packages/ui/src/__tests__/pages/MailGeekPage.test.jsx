import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import MailGeekPage from '../../pages/MailGeekPage';
import { renderWithProviders } from '../testUtils';
import api from '../../api';

vi.mock('../../api', () => ({
  default: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

const STATUS = {
  upstream: { configured: true, host: 'smtp.x', port: 587, user: 'u', from: 'mail@clintgeek.com', ok: true, error: null, checkedAt: '2026-12-06T10:00:00Z' },
  smtp: { port: 1825, listening: true },
  counts: { sent24h: 7, failed24h: 2 },
};
const CLIENTS = [{ name: 'todogeek', note: 'reminders', enabled: true, createdAt: '2026-12-01T00:00:00Z', lastUsedAt: null, hourlyLimit: 20, dailyLimit: 100 }];
const ENTRIES = [{ id: 'e1', at: '2026-12-06T10:00:00Z', client: 'todogeek', door: 'http', to: ['a@b.co'], subject: 'Hello there', bytes: 10, tag: null, status: 'failed', error: 'mailbox full', messageId: null, ms: 5 }];

function route(map) {
  api.get.mockImplementation((url) => {
    const v = map[url];
    return v instanceof Error ? Promise.reject(v) : Promise.resolve({ data: v });
  });
}

describe('MailGeekPage', () => {
  beforeEach(() => {
    api.get.mockReset();
    api.post.mockReset();
  });

  it('renders status, clients and the send log from the API', async () => {
    route({ '/mailgeek/status': STATUS, '/mailgeek/clients': { clients: CLIENTS }, '/mailgeek/log': { entries: ENTRIES } });
    renderWithProviders(<MailGeekPage />);
    await waitFor(() => expect(screen.getByText('mail@clintgeek.com')).toBeInTheDocument());
    expect(screen.getByText('Connected')).toBeInTheDocument();
    expect(screen.getByText('port 1825')).toBeInTheDocument();
    expect(screen.getByText('todogeek')).toBeInTheDocument();
    expect(screen.getByText('Hello there')).toBeInTheDocument();
    expect(screen.getByText('mailbox full')).toBeInTheDocument();
  });

  it('says plainly that MailGeek is not configured on a 503', async () => {
    const err = Object.assign(new Error('x'), { response: { status: 503, data: { error: { code: 'MAILGEEK_NOT_CONFIGURED', message: 'm' } } } });
    route({ '/mailgeek/status': err, '/mailgeek/clients': err, '/mailgeek/log': err });
    renderWithProviders(<MailGeekPage />);
    await waitFor(() => expect(screen.getAllByText(/not set up on baseGeek yet/).length).toBeGreaterThan(0));
  });

  it('shows a newly created key once in a dialog with the warning', async () => {
    route({ '/mailgeek/status': STATUS, '/mailgeek/clients': { clients: [] }, '/mailgeek/log': { entries: [] } });
    api.post.mockResolvedValue({ data: { client: { name: 'newgeek' }, key: 'secret-key-123' } });
    renderWithProviders(<MailGeekPage />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Add client' }));
    await user.type(screen.getByLabelText('Name'), 'newgeek');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(screen.getByTestId('mailgeek-key')).toHaveTextContent('secret-key-123'));
    expect(screen.getByText(/will not be shown again/)).toBeInTheDocument();
    expect(api.post).toHaveBeenCalledWith('/mailgeek/clients', { name: 'newgeek' });
  });
});
