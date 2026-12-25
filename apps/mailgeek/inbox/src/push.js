// New-mail pushes (INBOX_SPEC §4.4). Pure planning (what to say) is split
// from sending (to whom) so the anti-storm rules are tested on their own.
//
// Rules: nothing during a backfill or a UIDVALIDITY rebuild; nothing for a
// message already \Seen or that arrived (INTERNALDATE) more than 15 minutes
// ago; more than 3 in one sync → one summary. Payload = sender name and
// subject only. Every send first drops subscriptions whose basegeek device
// (family) was signed out, and fails closed if basegeek can't say.

import { checkPushEndpoint } from './netcheck.js';

export const FRESH_MS = 15 * 60 * 1000;
export const SUMMARY_OVER = 3;
const TITLE_MAX = 80;
const BODY_MAX = 140;

const clip = (s, n) => {
  const t = String(s || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim(); // eslint-disable-line no-control-regex
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/**
 * @param {Array<{ uid: number, from?: {name:string,address:string}[], subject?: string, seen?: boolean, internalDate?: string|Date }>} msgs
 * @param {{ now?: Date, quiet?: boolean }} [opts] quiet = backfill / rebuild
 * @returns {Array<{ title: string, body: string, url: string, tag: string }>}
 */
export function planPushes(msgs, { now = new Date(), quiet = false } = {}) {
  if (quiet) return [];
  const fresh = (msgs || []).filter((m) => {
    if (m.seen) return false;
    const t = m.internalDate ? new Date(m.internalDate).getTime() : NaN;
    return Number.isFinite(t) && now.getTime() - t <= FRESH_MS && t - now.getTime() <= FRESH_MS;
  });
  if (fresh.length === 0) return [];
  if (fresh.length > SUMMARY_OVER) {
    return [{ title: 'MailGeek', body: `${fresh.length} new messages`, url: '/', tag: 'mailgeek-summary' }];
  }
  return fresh.map((m) => {
    const f = m.from?.[0] || {};
    return {
      title: clip(f.name || f.address || 'New mail', TITLE_MAX),
      body: clip(m.subject || '(no subject)', BODY_MAX),
      url: `/?folder=INBOX&uid=${Number(m.uid)}`,
      tag: `mailgeek-${Number(m.uid)}`,
    };
  });
}

/**
 * Ask basegeek which of these device families are still signed in.
 * POST /api/internal/families/live, Bearer = the inbox service key.
 * Returns a Set, or throws (the caller then sends nothing).
 */
export function createFamilyCheck({ baseGeekUrl, serviceKey, userId, fetchImpl = fetch, timeoutMs = 5000 }) {
  return async function liveFamilies(families) {
    if (!serviceKey) throw new Error('family_check_not_configured');
    const res = await fetchImpl(`${baseGeekUrl}/api/internal/families/live`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${serviceKey}` },
      body: JSON.stringify({ userId, families }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.status !== 200) throw new Error(`family_check_${res.status}`);
    const data = await res.json();
    if (!Array.isArray(data?.live)) throw new Error('family_check_bad_answer');
    return new Set(data.live.map(String));
  };
}

/**
 * @param {object} deps
 * @param {ReturnType<import('./pushStore.js').createPushStore>} deps.store
 * @param {{ sendNotification: Function, setVapidDetails?: Function }} deps.webpush
 * @param {{ publicKey: string, privateKey: string, subject: string }} deps.vapid
 * @param {(families: string[]) => Promise<Set<string>>} deps.liveFamilies
 * @param {(url: string) => Promise<string>} [deps.checkEndpoint]
 */
export function createPusher(deps) {
  const { store, webpush, vapid, liveFamilies } = deps;
  const logger = deps.logger || console;
  const checkEndpoint = deps.checkEndpoint || checkPushEndpoint;
  const options = { vapidDetails: { subject: vapid.subject, publicKey: vapid.publicKey, privateKey: vapid.privateKey }, TTL: 3600, timeout: 10000 };

  /** Send each payload to every live subscription (or only `onlyFamily`'s). */
  async function send(payloads, { onlyFamily = null } = {}) {
    const out = { sent: 0, dropped: 0, failed: 0 };
    if (!payloads.length) return out;
    let subs = store.list();
    if (onlyFamily) subs = subs.filter((s) => s.family === onlyFamily);
    if (!subs.length) return out;

    let live;
    try {
      live = await liveFamilies([...new Set(subs.map((s) => s.family))]);
    } catch (err) {
      logger.warn?.({ err: { message: err?.message } }, 'push: device check unavailable, nothing sent');
      out.failed = subs.length * payloads.length;
      return out;
    }
    const dead = subs.filter((s) => !live.has(s.family));
    if (dead.length) {
      const ids = new Set(dead.map((s) => s.id));
      out.dropped += store.removeWhere((s) => ids.has(s.id));
      subs = subs.filter((s) => !ids.has(s.id));
    }

    for (const sub of subs) {
      try {
        await checkEndpoint(sub.endpoint);
      } catch {
        out.dropped += store.removeWhere((s) => s.id === sub.id);
        continue;
      }
      for (const p of payloads) {
        try {
          await webpush.sendNotification({ endpoint: sub.endpoint, keys: sub.keys }, JSON.stringify(p), options);
          out.sent++;
        } catch (err) {
          if (err?.statusCode === 404 || err?.statusCode === 410) {
            out.dropped += store.removeWhere((s) => s.id === sub.id);
            break;
          }
          out.failed++;
          logger.warn?.({ status: err?.statusCode || null }, 'push: send failed');
        }
      }
    }
    return out;
  }

  return { send };
}
