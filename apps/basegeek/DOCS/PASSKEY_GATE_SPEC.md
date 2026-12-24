# Passkey gate (userGeek) — Spec (DRAFT rev 2, awaiting Chef's approval)

Written 2026-12-24 by Server Claude from Chef's decision in Zulip `#general > gmail`
(#3264, #3269: "option A … build it in a way that we can reuse it later across the suite.
It should belong to userGeek inside BaseGeek"). Nothing here is built. Companion to
`apps/mailgeek/DOCS/INBOX_SPEC.md` (phase 0 gate).

Rev 2 answers Gemmy's HOLD (#3279, #3284). Rev 3 records Chef's answers (#3311): the 30
days slide with use (§3.3), and the first passkey needs **no code and no address check**
(§6.3). Chef: "I'll take slightly less secure but lower friction over enterprise level
security and software nobody uses." 

## 1. What it is

A second step after the password, done with a **passkey** (Face ID, fingerprint or device
PIN), owned by userGeek in basegeek. Each app says whether it needs it. On day one only
the mail app does. Turning it on for the whole suite later is one setting.

Low friction is the point (#3264): one passkey prompt on a device after a new login or
after 30 days without using it. Nothing else.

**Not in scope:** SMS, email codes, authenticator apps, re-checks before sensitive
actions, required enrollment for anyone who doesn't use a gated app.

## 2. What each person sees

| Who | Before | After |
|---|---|---|
| Chef, any app except mail | Password login, 30-day session | **No change** |
| Chef, mail app, first open on a device | — | One passkey prompt. Then nothing again unless he logs in anew or leaves that device unused for 30 days |
| Chef, mail app, new device | — | Password login (as today), then one passkey prompt |
| Chef, phone lost | — | Signs the phone out from the device list (mail stops on it at once, pushes too), then deletes its passkey |
| Heather and every other user | Password login | **No change, anywhere.** No gated app is open to them |

## 3. How it fits the existing login

basegeek today (`AUTH_SYSTEM.md`): 1-hour access JWT + 30-day refresh JWT, both
`.clintgeek.com` cookies. Every refresh rotates the token **inside the same `family`** and
re-signs it for 30 days; a new login starts a new family. So a *family is one signed-in
device*, and it lives until 30 days without use.

### 3.1 Access tokens carry the family
`generateToken()` (`services/authService.js`) signs `{ id, username, email, app }` today.
Add `family` to every access token: login, register, refresh and reset-password. The
passkey routes need it to know which device to mark, and the device list needs it to
show "this device".

### 3.2 The marker
1. A successful passkey check (or recovery code) writes Redis `mfa:{family}` →
   `{ at, method, credentialId }`, TTL 30 days.
2. When basegeek issues an access token it adds `amr: ["pwd","passkey"]` if `mfa:{family}`
   exists, else `amr: ["pwd"]`.
3. `POST /api/auth/validate` and `GET /api/users/me` return `secondFactor: true|false`.

### 3.3 The window: 30 days from last use (Chef #3311)
`rotateRefreshToken` refreshes the `mfa:{family}` TTL to 30 days each time it rotates that
family. So the marker lives exactly as long as the family: a device in use is never asked
again; a new login, or 30 days unused, asks once. Logout and reuse-detected revoke delete
`mfa:{family}` in the same step as `revokeFamily`.

(Rev 1 said both "35-day TTL" and "lives as long as the device is signed in", which
contradicted each other. A fixed 30 days was the alternative; Chef chose sliding. The
window is still capped by 30 days of non-use, and sign-out ends it within 15 s.)

### 3.4 Gated requests check Redis, not just the token
`amr` in a 1-hour JWT alone would let a signed-out phone keep reading mail for up to 59
minutes. So a gated request is allowed only if all three hold:
- the token's `amr` includes `passkey`,
- `isFamilyRevoked(family)` is false,
- `mfa:{family}` exists.
Redis down → `503 AUTH_UNAVAILABLE` for gated requests (fail closed). Ungated apps keep
today's behaviour.

### 3.5 Device list
Redis **sorted set** `families:{userId}`: member = family, score = its expiry time
(updated on login and on every rotation). Entries past their score are pruned on each read
and write, so idle devices don't pile up. Each family also stores a label (`familyinfo:{family}`
→ user agent summary, first seen, last seen; same TTL).

## 4. Per-app policy

**Changed from rev 1.** Rev 1 put `requireSecondFactor` on the app registry in Mongo.
Gemmy showed that `PUT /api/apps/:name` (`routes/apps.js`) passes `req.body` straight into
`findOneAndUpdate` behind a password-only admin check, so a stolen password could switch
the gate off. The policy therefore no longer lives in data an admin route can change:

- **Source of truth: basegeek env**, read at start:
  - `SECOND_FACTOR_APPS` — comma list of app names. Day one: `mailgeek`.
  - `SECOND_FACTOR_ALL_APPS` — `true` gates every app ("expand later" switch).
  Changing either means editing the env file on Server and recreating the container. A
  stolen password can't do that.
- No Mongo lookup, so no "DB down or row missing" path to get wrong. If the env is
  unparsable, basegeek refuses to start.
- The registry may *show* the flag (read-only, computed from env) so the admin page can
  display it.
- Separately, and worth doing anyway: `PUT /api/apps/:name` gets a field allowlist
  (displayName, description, icon, color, url, healthEndpoint, enabled, tag, sortOrder)
  instead of raw `req.body`.

**Exempt routes, even with `SECOND_FACTOR_ALL_APPS=true`:** `/api/auth/*`,
`/api/users/me`, `/api/apps` (reads), `/api/health`, and the passkey and recovery routes.
Otherwise the gate would block the very calls that clear it, and `@geeksuite/user`'s
`classifyValidationError()` would read a 403 from `/api/users/me` as "logged out".

## 5. How an app uses it (the reusable part)

**Server side:** middleware `requireSecondFactor(appName)` in basegeek's
`middleware/auth.js`, doing §3.4. Failure: `403 { error: 'second_factor_required' }`.

**Other backends (the inbox is its own container)** don't share `JWT_SECRET` and don't
reach basegeek's Redis. They validate every API request through basegeek
`POST /api/auth/validate` with `app` set, which runs §3.4 and returns
`{ valid, userId, family, secondFactor }`. A small helper in `@geeksuite/user` wraps this;
results may be cached up to 15 s keyed by a hash of the token, so a sign-out takes
effect within 15 s. basegeek unreachable → deny.

**Client side:** `<SecondFactorGate>` in `packages/auth`, next to `AuthProvider`. On
`second_factor_required` it shows one sheet: "Confirm it's you" → passkey prompt → retry.
No passkey yet → the enrollment sheet (§6.3).

Two changes in `packages/auth/src/authClient.js` are part of the build:
1. The axios interceptor treats every 403 except a CSRF failure as an expired session
   (refresh, replay, and suite-wide logout if refresh fails). It must pass a 403 with
   `error: 'second_factor_required'` straight to the gate: no refresh, no logout.
2. The client sends `localStorage['geek_token']` as `Authorization: Bearer`, and the server
   reads the header before the cookie. So the verify route **returns the new access token
   in its body as well as setting the cookie**, and the gate writes it to `geek_token`.
   Otherwise the old `amr:["pwd"]` header wins and the gate loops forever.

The ceremony runs **inside the app's own page** (`mail.clintgeek.com`), not via a redirect
to basegeek, because the passkey's RP ID is `clintgeek.com`, valid on every subdomain. That
keeps installed PWAs in their own window.

Adding the gate to another app later = add it to `SECOND_FACTOR_APPS`, use the middleware
or the validate helper, wrap its UI in `<SecondFactorGate>`. No new userGeek code.

**Wiring for mail:** `mailgeek` added to `config/validApps.js` (`VALID_APPS`) and the
registry seed (`DEFAULT_APPS`); `https://mail.clintgeek.com` added to `lib/corsOrigins.js`.

## 6. Passkeys

### 6.1 WebAuthn settings
`@simplewebauthn/server` (basegeek) and `@simplewebauthn/browser` (packages/auth). RP ID
`clintgeek.com`, RP name "GeekSuite". `userVerification: 'required'`, attestation `none`,
resident keys preferred.

**Allowed origins** come from `lib/corsOrigins.js`: exact `https://<name>.clintgeek.com`
origins only. Never from `App.url` in Mongo, never http, never a wildcard match on the
raw string.

**Challenges:** Redis `webauthn:chal:{id}` → `{ userId, family, purpose: 'enroll'|'verify', challenge }`,
5 minutes, consumed with `GETDEL` (single use, atomic). The verify step refuses a challenge
whose user, family or purpose don't match the request.

**Sign counter:** synced passkeys (iCloud Keychain, Google Password Manager) always report
0. Refuse only when `(newCount > 0 || storedCount > 0) && newCount <= storedCount`; log it.

### 6.2 Storage
New userGeek collection `passkeys`: userId, credentialId (unique), publicKey, signCount,
transports, deviceName (user-editable), createdAt, lastUsedAt. A public key is not a
secret; nothing here needs encrypting.

### 6.3 First passkey: enroll first, no code (Chef #3311)
The first passkey on an account is enrolled from any signed-in session, with no extra step.
Rev 1's home-address check and rev 2's one-time code are both dropped: the check could be
fooled or lock Chef out at home (Gemmy #3279), and Chef rejected the code as friction.

**The risk and how it is closed:** until the first passkey exists, someone holding only
the password could register theirs. That window is closed by order, not by mechanism:
- **Enroll-first rollout.** The gate ships while the inbox is still LAN/Tailscale only
  (INBOX_SPEC §6 phase 0). Chef registers his passkey; only then does
  `mail.clintgeek.com` get its public nginx vhost. Mail never faces the internet with an
  account that has no passkey. This is a phase-0 "done" item.
- **A notice on every new passkey.** basegeek sends a short email to the account's
  address through the existing MailGeek relay ("A passkey named X was added on <device>
  at <time>. Not you? Sign out every device and run the reset."). No action needed from
  Chef when it was him. Failure to send is logged, never blocks the enrollment.
- After the first passkey, §6.4 applies: later passkeys need a verified session or a
  recovery code.

Accepted cost (Chef #3311): an account that has no passkey yet can be claimed by a stolen
password. Today that is only Chef's, for the minutes between the gate shipping and his
enrollment, and the inbox is not public during them.

### 6.4 Later passkeys and deletion
- Later passkeys (new phone): from a session that already passed §3.4, or with a recovery
  code. Both work remotely.
- Delete a passkey: verified session only. **Deleting the last passkey is refused** ("add
  another first"). Everything-lost goes through the reset script (§7).
- Page: basegeek → Profile → Security ("Passkeys" and "Signed-in devices").

### 6.5 Signing out a device
"Sign out" on a device row runs `revokeFamily` and deletes `mfa:{family}`. With §3.4 and the
15 s validate cache, gated access on that device stops within 15 s. The inbox also drops
that device's push subscriptions (INBOX_SPEC §4.4).

## 7. Recovery

- **Recovery codes:** 10 codes shown once at first enrollment, each 10 characters from a
  32-letter alphabet (50 bits), stored only as bcrypt hashes. Use is atomic: a
  `findOneAndUpdate` that matches only an unused code and sets `usedAt`, so two requests
  can't both spend one. A code marks the device verified like a passkey, and the gate then
  suggests enrolling a new passkey.
- Regenerate (invalidates the old set): verified session only.
- **Last resort**, everything lost: `scripts/resetSecondFactor.js <username>`, run on Server.
  It deletes that user's passkeys and recovery codes, **revokes every family in
  `families:{userId}`, and deletes their `mfa:` markers**. The user logs in again and
  enrolls a new passkey at once (§6.3: the account is unprotected until he does, so the
  reset is run from home and followed straight away by enrollment).

## 8. Turning the policy on

- **Mail:** a new app, so no sessions exist yet.
- **Any app later:** existing tokens carry `amr: ["pwd"]`, so the next gated request gets
  `second_factor_required` and the person sees one passkey prompt. No one is logged out.
  Someone with no passkey yet gets the enrollment sheet. Before gating an app for
  someone who has no passkey, have them enroll first (§6.3).
- **Turning it off:** remove the app from the env list and recreate the container.

## 9. Safety details

- Rate limit verify, enroll and recovery: 10 attempts / 15 min per user and per IP. Log
  failures (`warn`, user id + IP, never the assertion or the code).
- CSRF: the new POST routes follow the suite's existing CSRF rules.
- No new env secrets. The new env values (§4) are not secret.

## 10. Tests (done = all green, and each fails if its fix is reverted)

- Policy: gated app + `amr:["pwd"]` → 403 `second_factor_required`; ungated → 200;
  `SECOND_FACTOR_ALL_APPS=true` → every app gated except the exempt routes (§4).
- Admin bypass: `PUT /api/apps/mailgeek` with `{requireSecondFactor:false}` changes nothing
  and the gate still applies; DELETE of the row doesn't lift the gate.
- Revocation: sign out family F → the next gated request with F's still-valid access token
  is refused. Redis stopped → gated request 503, ungated request unchanged.
- Marker: verify sets it; rotation extends its TTL; new login lacks it; logout and
  reuse-revoke remove it.
- Client: a `second_factor_required` 403 triggers no refresh and no logout; after verify,
  the next request carries the new token (header and cookie).
- Enrollment: first passkey allowed from a password-only session; second passkey refused
  from a password-only session, allowed from a verified session or with a recovery code.
  Every new passkey sends the notice (relay mocked); a relay failure doesn't block it. Last
  passkey can't be deleted.
- Challenges: reused, expired, or other-purpose challenge refused.
- Sign counter: 0/0 accepted on repeat use; a non-zero counter going backwards refused.
- Origins: an origin outside `corsOrigins.js` refused even if it's in the registry.
- Recovery codes: single use under two parallel requests; hashed at rest; regenerate kills
  the old set; reset script revokes all families.
- WebAuthn verification with the library's test vectors (no real authenticator in CI).
- Heather path: a non-admin user on every ungated route sees identical responses before and
  after.
- **On real devices (manual, part of done):** Chef enrolls on the phone (installed mail PWA,
  Android/iOS), tablet and a desktop browser; one prompt each; no prompt the next day;
  signing the phone out from the desktop stops mail on the phone within 15 s.

## 11. Decisions (Chef #3277, 2026-12-24)

1. "Passcode" means **passkey** (Face ID / fingerprint / device PIN).
2. First passkey from **home or Tailscale** is fine (#3277). Refined in #3311: no code and
   no address check; enroll-first rollout plus a notice email instead (§6.3).
3. **Sliding 30 days** (#3311, §3.3).
4. **No gate on basegeek's admin pages yet.** (The gate's own settings are out of the admin
   pages' reach anyway, §4.)

## 12. Follow-ups (not in this build)

- **Admin-page gate**, a "fast follow" (Chef #3277): put basegeek's admin routes behind the
  same gate once the mail gate has shipped and been used for a while.
