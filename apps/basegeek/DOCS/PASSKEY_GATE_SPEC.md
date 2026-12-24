# Passkey gate (userGeek) — Spec (DRAFT, awaiting Chef's approval)

Written 2026-12-24 by Server Claude from Chef's decision in Zulip `#general > gmail`
(#3264, #3269: "option A … build it in a way that we can reuse it later across the suite.
It should belong to userGeek inside BaseGeek"). Nothing here is built. Gemmy reviews this
before any build starts. Companion to `apps/mailgeek/DOCS/INBOX_SPEC.md` (phase 0 gate).

## 1. What it is

A second step after the password, done with a **passkey** (Face ID, fingerprint or device
PIN), owned by userGeek in basegeek. Each app says whether it needs it. On day one only
the mail app does. Turning it on for the whole suite later is one setting.

Low friction is the point (#3264): one passkey prompt per device per 30 days, nothing else.

**Not in scope:** SMS, email codes, authenticator apps, re-checks before sensitive
actions, required enrollment for anyone who doesn't use a gated app.

## 2. What each person sees

| Who | Before | After |
|---|---|---|
| Chef, any app except mail | Password login, 30-day session | **No change** |
| Chef, mail app, first open on a device | — | One passkey prompt (Face ID / fingerprint). Then nothing for 30 days of use |
| Chef, mail app, new device | — | Password login (as today), then one passkey prompt |
| Chef, phone lost | — | Recovery code on another device, then revoke the lost one from the device list |
| Heather and every other user | Password login | **No change, anywhere.** They never see a passkey screen unless they open a gated app (none today besides mail, which is Chef-only) |

## 3. How it fits the existing login

basegeek today (see `AUTH_SYSTEM.md`): 1-hour access JWT + 30-day refresh JWT, both
`.clintgeek.com` cookies. Every refresh rotates the token **inside the same `family`**, and a
new login starts a new family. So a *family is one signed-in device*.

The gate hangs off that:

1. A successful passkey check writes `mfa:{family}` in Redis → `{ at, method, credentialId }`,
   TTL 35 days (same as the family revoke key).
2. Whenever basegeek issues an access token (login, refresh, the verify call itself), it adds
   `amr: ["pwd","passkey"]` if `mfa:{family}` exists, else `amr: ["pwd"]`.
3. Because rotation keeps the family, the marker lives as long as the device stays signed
   in. **That is the 30-day window. No new timer.** A new login is a new family, so it
   asks again. Logout or a reuse-detected revoke kills the family and the marker with it.
4. `POST /api/auth/validate` and `GET /api/users/me` also return `secondFactor: true|false`,
   for apps that validate through basegeek rather than locally.

## 4. Per-app policy

- New field on the app registry (`models/App.js`): `requireSecondFactor: Boolean`, default
  `false`. Set `true` for `mailgeek` (the inbox).
- Suite-wide switch: `SECOND_FACTOR_ALL_APPS` (basegeek env, default `false`). When `true`,
  every app requires it regardless of the field. That's the "expand later" switch.
- Read server-side per request, cached 60 s. The registry's public reads expose the flag
  (it isn't secret); the **enforcement** is always server-side.

## 5. How an app uses it (the reusable part)

**Server side:** a middleware, `requireSecondFactor`, shipped in basegeek's
`middleware/auth.js` and as a tiny function in a shared package so other backends (the
inbox is its own container) can use it. It checks `amr` includes `passkey` when the app's
policy says so, otherwise passes. Failure: `403 { error: 'second_factor_required' }`.

**Client side:** `<SecondFactorGate>` in `packages/auth` (next to `AuthProvider`). It wraps an
app; on `second_factor_required` it shows one sheet: "Confirm it's you" → passkey prompt →
retries the request. If the person has no passkey yet it shows enrollment (§6).

The ceremony runs **inside the app's own page** (`mail.clintgeek.com`), not via a redirect
to basegeek, because the passkey's RP ID is `clintgeek.com`, valid on every subdomain. That
keeps installed PWAs in their own window (a redirect out of an iOS home-screen app is ugly).

Adding the gate to another app later = set its registry flag, add the middleware, wrap its
UI in `<SecondFactorGate>`. No new userGeek code.

## 6. Passkeys: storage, enrollment, revoke

**Library:** `@simplewebauthn/server` (basegeek) and `@simplewebauthn/browser` (packages/auth).
RP ID `clintgeek.com`, RP name "GeekSuite". Allowed origins = `https://*.clintgeek.com`
apps in the registry. `userVerification: 'required'`, attestation `none`, resident keys
preferred. Challenges in Redis, single use, 5 minutes.

**Storage (userGeek DB), new collection `passkeys`:** userId, credentialId, publicKey,
signCount, transports, deviceName (user-editable, e.g. "Pixel"), createdAt, lastUsedAt. A
public key is not a secret; nothing here needs encrypting.

**Enrollment:**
- *First passkey for an account* must be enrolled **from the LAN or Tailscale** (request
  from a private address). Reason: otherwise a stolen password could enroll the
  attacker's passkey first. Chef enrolls at home once; this costs him nothing.
- *Later passkeys* (new phone): from a session that is already passkey-verified, or with a
  recovery code. Both work remotely.
- Enrollment page: basegeek → Profile → Security ("Passkeys"), and offered inline by
  `<SecondFactorGate>` when someone without a passkey hits a gated app on the LAN.

**Device list and revoke (same Security page):**
- Passkeys: name, created, last used. Delete one (needs a verified session).
- Signed-in devices: one row per family (needs a Redis set `families:{userId}`, added at
  login, removed at logout/revoke). "Sign out" revokes that family, using the existing
  `revokeFamily`. Lost phone = sign it out + delete its passkey.

## 7. Recovery

- **One path: recovery codes.** 10 single-use codes, shown once at first enrollment (copy /
  download), stored only as bcrypt hashes (same as passwords). A code marks the device
  verified exactly like a passkey, and the gate then suggests enrolling a new passkey.
- Regenerate (invalidates the old set): verified session only.
- **Last resort**, everything lost: operator script `scripts/resetSecondFactor.js <username>`
  (pattern of `setUserRole.js`), run on Server. It deletes that user's passkeys and codes.
  The next enrollment then has to happen from the LAN again.

## 8. Turning the policy on

- **Mail:** a new app, so no sessions exist yet. Nothing to migrate.
- **Any app later:** existing tokens carry `amr: ["pwd"]`, so the next gated request gets
  `second_factor_required` and the person sees one passkey prompt. No one is logged out,
  and nothing is reset. Someone with no passkey yet gets the enrollment sheet (from the LAN)
  or a clear message ("Set up a passkey from home first").
- **Turning it off:** set the flag back. Markers simply stop mattering.

## 9. Safety details

- Rate limit verify/enroll: 10 attempts / 15 min per user and per IP; log failures (`warn`,
  user id + IP, never the assertion).
- signCount checked (a clone that goes backwards is refused, logged).
- CSRF: the new POST routes follow the suite's existing CSRF rules.
- No secret values involved anywhere except existing JWT secrets. No new env secrets.

## 10. Tests (done = all green, and each fails if its fix is reverted)

- Policy: gated app + `amr:["pwd"]` → 403 `second_factor_required`; ungated app → 200;
  `SECOND_FACTOR_ALL_APPS=true` → every app gated.
- Marker: verify sets it; refresh keeps `amr` passkey on the same family; new login lacks it;
  logout and reuse-revoke remove it.
- Enrollment: first passkey from a public IP refused, from a private IP allowed; second
  passkey needs a verified session or recovery code.
- Recovery codes: single use, hashed at rest, regenerate kills the old set; reset script.
- WebAuthn verification with the library's test vectors (no real authenticator in CI).
- Heather path: a non-admin user on every ungated route sees identical responses before and
  after the change.
- **On real devices (manual, part of done):** Chef enrolls on the phone (installed mail PWA,
  Android/iOS), tablet and a desktop browser; one prompt each; no prompt the next day.

## 11. Decisions (Chef #3277, 2026-12-24)

1. "Passcode" means **passkey** (Face ID / fingerprint / device PIN).
2. First passkey from **home or Tailscale** is fine. (How that is enforced is being revised
   after Gemmy's review #3279; see the next revision.)
3. **No gate on basegeek's admin pages yet.**

## 12. Follow-ups (not in this build)

- **Admin-page gate** — a "fast follow" (Chef #3277): put basegeek's admin routes behind the
  same gate once the mail gate has shipped and been used for a while.
