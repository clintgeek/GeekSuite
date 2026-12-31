/**
 * Every open of the app sends this device's subscription again, with the time
 * zone it is in now, so reminders follow travel. Never a permission prompt.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import { stubPush, unstubPush } from '../test/pushStub.js';

vi.mock('../services/remindersService.js', () => ({
  remindersService: { saveSubscription: vi.fn(async () => ({})) },
}));
vi.mock('../services/streakService', () => ({ streakService: { recordLogin: vi.fn(async () => ({})) } }));
const auth = vi.hoisted(() => ({ user: { id: 'u1' } }));
vi.mock('@geeksuite/auth', () => ({ useAuth: () => auth }));

const { remindersService } = await import('../services/remindersService.js');
const { default: AuthListener } = await import('../components/AuthListener.jsx');
const settle = () => new Promise((r) => setTimeout(r, 20));
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;

beforeEach(() => { vi.clearAllMocks(); auth.user = { id: 'u1' }; });
afterEach(unstubPush);

describe('on open', () => {
  it('saves an existing subscription again, with the time zone', async () => {
    const push = stubPush({ permission: 'granted', subscribed: true });
    render(<AuthListener />);
    await waitFor(() => expect(remindersService.saveSubscription).toHaveBeenCalledTimes(1));
    expect(remindersService.saveSubscription).toHaveBeenCalledWith(expect.objectContaining({
      endpoint: 'https://push.example.test/abc', keys: { p256dh: 'p-key', auth: 'a-key' }, timeZone: zone,
    }));
    expect(push.notification.requestPermission).not.toHaveBeenCalled();
  });

  it.each([
    ['permission not asked yet', { permission: 'default', subscribed: true }],
    ['permission refused', { permission: 'denied', subscribed: true }],
    ['no subscription', { permission: 'granted', subscribed: false }],
  ])('does nothing with %s', async (_, options) => {
    const push = stubPush(options);
    render(<AuthListener />);
    await settle();
    expect(remindersService.saveSubscription).not.toHaveBeenCalled();
    expect(push.notification.requestPermission).not.toHaveBeenCalled();
    expect(push.pushManager.subscribe).not.toHaveBeenCalled();
  });

  it('does nothing when nobody is signed in', async () => {
    stubPush({ permission: 'granted', subscribed: true });
    auth.user = null;
    render(<AuthListener />);
    await settle();
    expect(remindersService.saveSubscription).not.toHaveBeenCalled();
  });
});
