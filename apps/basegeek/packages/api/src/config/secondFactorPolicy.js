import { VALID_APPS } from './validApps.js';

/**
 * Which apps require a passkey (PASSKEY_GATE_SPEC §4).
 *
 * The policy lives in basegeek's env, not in Mongo: `PUT /api/apps/:name` is
 * behind a password-only admin check, so a policy stored in the registry could
 * be switched off with a stolen password (Gemmy #3279). Changing the env needs
 * a shell on Server and a container recreate.
 *
 *   SECOND_FACTOR_APPS      comma list of app ids, e.g. "mailgeek"
 *   SECOND_FACTOR_ALL_APPS  "true" gates every app (exempt routes still pass)
 *
 * An unparsable value throws, and server.js refuses to start: a typo must not
 * quietly turn the gate off.
 *
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {{ all: boolean, apps: string[] }}
 */
export function parseSecondFactorPolicy(env = process.env) {
  const rawAll = String(env.SECOND_FACTOR_ALL_APPS ?? '').trim().toLowerCase();
  let all;
  if (rawAll === '' || rawAll === 'false' || rawAll === '0') all = false;
  else if (rawAll === 'true' || rawAll === '1') all = true;
  else throw new Error(`SECOND_FACTOR_ALL_APPS must be true or false, got "${env.SECOND_FACTOR_ALL_APPS}"`);

  const rawApps = String(env.SECOND_FACTOR_APPS ?? '').trim();
  const apps = rawApps ? rawApps.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean) : [];
  for (const app of apps) {
    if (!VALID_APPS.includes(app)) {
      throw new Error(`SECOND_FACTOR_APPS names an unknown app "${app}"`);
    }
  }
  return { all, apps: [...new Set(apps)] };
}

let cached = null;

/** The policy for this process. Parsed once; throws if the env is bad. */
export function getSecondFactorPolicy() {
  if (!cached) cached = parseSecondFactorPolicy(process.env);
  return cached;
}

/** Test hook: forget the parsed policy so the next call re-reads env. */
export function resetSecondFactorPolicyForTests() {
  cached = null;
}

/** Does this app require a passkey-verified session? */
export function appRequiresSecondFactor(app) {
  const policy = getSecondFactorPolicy();
  if (policy.all) return true;
  if (typeof app !== 'string') return false;
  return policy.apps.includes(app.trim().toLowerCase());
}
