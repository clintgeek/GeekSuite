import logger from '../../lib/logger.js';

/**
 * Web push, for every app that sends reminders from this process. One VAPID
 * key pair serves them all; what is kept per app is the list of devices, so a
 * phone that asked for one app's reminders never gets another's.
 */

export const vapidPublicKey = () => process.env.VAPID_PUBLIC_KEY || null;

/** True when both halves of the VAPID key pair are present. */
export const isPushConfigured = () =>
  Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);

/** The `web-push` package with this server's keys set. Tests hand in a stub instead. */
export async function loadWebPush() {
  const webpush = (await import('web-push')).default;
  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT || 'mailto:admin@clintgeek.com',
    process.env.VAPID_PUBLIC_KEY,
    process.env.VAPID_PRIVATE_KEY
  );
  return webpush;
}

/** web-push waits for ever unless it is told how long. */
export const PUSH_TIMEOUT_MS = 10000;

/**
 * Push one payload to one device: 'sent', 'pruned' or 'failed'.
 *
 * A 404 or 410 from the push service means the endpoint is permanently gone
 * (browser uninstalled, permission revoked, subscription rotated), so its row
 * is deleted rather than retried. Every other failure is logged and left
 * alone, because it may well be transient.
 */
export async function sendPush({ transport, model, subscription, payload, options, label }) {
  try {
    await transport.sendNotification(
      {
        endpoint: subscription.endpoint,
        keys: { p256dh: subscription.keys.p256dh, auth: subscription.keys.auth },
      },
      JSON.stringify(payload),
      { timeout: PUSH_TIMEOUT_MS, ...options }
    );
    return 'sent';
  } catch (err) {
    const status = err?.statusCode ?? err?.status;
    if (status === 404 || status === 410) {
      await model.deleteOne({ endpoint: subscription.endpoint });
      return 'pruned';
    }
    logger.warn({ err, endpoint: subscription.endpoint }, `[${label}] push failed`);
    return 'failed';
  }
}
