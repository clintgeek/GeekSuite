import { googleHealthClient } from './googleHealthClient.js';

// Which source the daily screens read: 'garmin' (the default, via the
// gateway) or 'google' (via the fitnessgeek backend's REST seam, which holds
// the switch; see DOCS/GOOGLE_HEALTH_PLAN.md "Phase 2 step 3").
//
// One status read serves every screen for a minute. Anything other than a
// clear "google" answer means garmin: an unconfigured server, a failed read,
// or no connection all leave the Garmin path exactly as it was.
const TTL_MS = 60_000;
const STATUS_WAIT_MS = 3_000;
let cached = null; // { at, promise }

export function currentSource({ now = Date.now() } = {}) {
  if (!cached || now - cached.at > TTL_MS) {
    // A status read that hangs (server down, captive portal) must not hold
    // the Garmin reads hostage: after STATUS_WAIT_MS the answer is garmin.
    const asked = googleHealthClient.status()
      .then((s) => (s?.configured && s.source === 'google' ? 'google' : 'garmin'))
      .catch(() => 'garmin');
    let timer;
    const late = new Promise((resolve) => { timer = setTimeout(() => resolve('garmin'), STATUS_WAIT_MS); });
    const promise = Promise.race([asked, late]).finally(() => clearTimeout(timer));
    cached = { at: now, promise };
  }
  return cached.promise;
}

/** After a switch (or a disconnect) the next read must ask again. */
export function forgetSource() {
  cached = null;
}
