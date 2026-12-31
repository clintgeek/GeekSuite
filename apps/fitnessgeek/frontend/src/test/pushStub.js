// A browser that can do web push, as far as the app can tell. No test talks
// to a push service: the subscription is this object.
import { vi } from 'vitest';

export function stubPush({ permission = 'default', answer = 'granted', subscribed = false, ios = false, standalone = false, supported = true } = {}) {
  const subscription = {
    endpoint: 'https://push.example.test/abc',
    toJSON() { return { endpoint: this.endpoint, keys: { p256dh: 'p-key', auth: 'a-key' } }; },
    unsubscribe: vi.fn(async () => { state.current = null; return true; }),
  };
  const state = { current: subscribed ? subscription : null };
  const pushManager = {
    getSubscription: vi.fn(async () => state.current),
    subscribe: vi.fn(async () => { state.current = subscription; return subscription; }),
  };
  const registration = { pushManager };
  const notification = {
    permission,
    requestPermission: vi.fn(async () => { notification.permission = answer; return answer; }),
  };
  if (supported) {
    vi.stubGlobal('Notification', notification);
    vi.stubGlobal('PushManager', function PushManager() {});
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { ready: Promise.resolve(registration), getRegistration: async () => registration },
    });
  }
  if (ios) {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1');
    Object.defineProperty(navigator, 'standalone', { configurable: true, value: standalone });
  }
  return { subscription, pushManager, notification, state };
}

export function unstubPush() {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete navigator.serviceWorker;
  delete navigator.standalone;
}
