// Small browser helpers for push (Notifications.jsx).

export function urlBase64ToUint8Array(base64) {
  const pad = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

export function pushSupport(win = typeof window !== 'undefined' ? window : {}) {
  const nav = win.navigator || {};
  if (!('serviceWorker' in nav) || !('PushManager' in win) || !('Notification' in win)) {
    const ios = /iPhone|iPad|iPod/.test(nav.userAgent || '');
    return { ok: false, reason: ios ? 'ios-home-screen' : 'unsupported' };
  }
  return { ok: true };
}

export function deviceLabel(ua = typeof navigator !== 'undefined' ? navigator.userAgent : '') {
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? 'Android phone' : 'Android tablet';
  if (/Macintosh/.test(ua)) return 'Mac';
  if (/Windows/.test(ua)) return 'Windows PC';
  if (/Linux/.test(ua)) return 'Linux PC';
  return 'Device';
}
