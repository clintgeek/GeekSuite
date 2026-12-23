# FitnessGeek on the Google Health API — plan

Status: APPROVED by Chef 2026-12-22 (#2654). Phase 1 built locally on branch `google-health-phase1`, not pushed. See "Phase 1 as built" at the end. Spec = what Chef said in
the thread "FitnessGeek Upgrades - Garmin" (#2586–#2618); this file is the how.

## Goal

Replace the Garmin data path

    Garmin (unofficial login) -> garmin-grafana (python) -> InfluxDB -> Grafana -> FitnessGeek
    Garmin (unofficial login, npm garmin-connect) -> FitnessGeek   (a second, parallel path)

with one official path

    Garmin -> Garmin Connect app -> Health Connect (Android) / HealthKit (iOS)
           -> Google Health app -> Google Health API (cloud REST) -> FitnessGeek

Chef: "I'd rather reliably get *most* data than constantly chase down issues to get *all* data."
Missing data on a day the watch sat on the charger is acceptable.

Order of work (Chef, #2618): build beside the current mess -> migrate Chef -> migrate Heather ->
sunset the old pipeline.

## What the probe proved (2026-12-22, Chef's account, 10 days vs Influx)

| Metric | Google Health API | vs Garmin (Influx) |
|---|---|---|
| Distance | `distance` dailyRollUp | exact, every day |
| Sleep (total, deep, light, REM, awake) | `sleep` reconcile | exact to the minute, 9 nights |
| Calories burned | `total-calories` dailyRollUp | = Garmin BMR + active, 9/10 days (1 day off 68 kcal) |
| Resting HR | `daily-resting-heart-rate` | 8/10 exact; one day off by 2, one missing |
| Steps | `steps` points, sum where `device.formFactor == WATCH` | exact, every day |

Steps landmine: Google stores watch AND phone steps as separate sources, and its own dailyRollUp
merges them (3-20% higher; Dec 21: 3,184 vs watch 588 because the phone was carried). The
integration sums WATCH-sourced points only. A day with no watch points is a missing day, not a
phone-substituted day.

Not in Google's API at all: sleep score, overnight HRV status, body battery, stress. HRV
(`daily-heart-rate-variability`) and `exercise` returned nothing in the probe; Garmin may not
write them to Health Connect.

Active energy: do NOT use Google's `active-energy-burned` (77-417 kcal/day vs Garmin's 86-1,234,
a different definition). Show total calories.

## Design

### Where it lives
- `backend/src/services/googleHealthService.js` — OAuth, token refresh, fetch, normalise. No other
  file talks to health.googleapis.com.
- `backend/src/services/healthSourceService.js` — the seam. Per-user `healthSource`
  (`garmin` | `google`) in UserSettings. Consumers call this, never Influx/Garmin directly, so a
  user switches with one setting and switches back with one setting. This is what lets us
  run beside the old path and migrate one person at a time.
- Mongo `HealthDaily` (user, date, source, steps, distanceM, totalKcal, restingHr, sleep{...},
  fetchedAt). Upsert by (user, date, source). We store daily facts instead of reading live
  because: Google's history depth is unproven, the app must keep working when Google is slow, and
  it is where the Influx history lands (below).
- Sync: every 30 min and on demand (pull-to-refresh), last 3 days, idempotent. On connect,
  backfill as far as Google will go (probe the depth; assume ~30-90 days).
- Calls: dailyRollUp ranges are capped (14 days for total-calories); chunk. 300 req/min/user is
  not a concern.

### OAuth
- Server-side authorization-code flow, redirect `https://fitnessgeek.clintgeek.com/api/google-health/callback`
  (to be added to the client's redirect URIs; the Playground URI stays for probes).
- Read-only scopes: `googlehealth.activity_and_fitness.readonly`,
  `.health_metrics_and_measurements.readonly`, `.sleep.readonly`. Nothing write-only.
- Routes: `GET /api/google-health/connect` (returns the consent URL, signed `state` bound to the
  user), `GET /callback`, `GET /status`, `DELETE /disconnect` (revokes at Google, wipes tokens).
- Refresh token encrypted at rest with the same `@geeksuite/crypto-vault` + `KEY_VAULT_SECRET`
  the Garmin password uses. Never returned to the client (mirror `password_set` in
  settingsRoutes.js).
- The OAuth app must be moved from Testing to Production (unverified, 100-user cap, a
  "Google hasn't verified this app" screen once per user). In Testing the refresh token dies in
  7 days. Moving it is a console click by Chef; I will not claim it works until a token survives
  day 8.
- `invalid_grant` (revoked, password change, 6 months idle) -> status `needs_reconnect`, a visible
  banner in Settings and on the dashboard card. Never silently show stale numbers as current.
- New env: `GOOGLE_HEALTH_CLIENT_ID`, `GOOGLE_HEALTH_CLIENT_SECRET`. Values come from the
  mode-600 `~/.config/google-health/client.json`; they go into `.env.production` by Chef's
  say-so, and then `docker compose up -d fitnessgeek` (CONTEXT.md: a Watchtower deploy does not
  pick up new env vars).

### Consumers to move (found by grep)
- `routes/fitnessRoutes.js` Garmin endpoints (status, heart-rate, daily, sleep, activities) and
  `routes/goalRoutes.js` (today's live activity for the goal preview).
- `routes/influxRoutes.js`, `services/sleepAnalysisService.js`, `services/aiRecoveryService.js`
  (intraday, HRV baseline, stress, body battery).
- Frontend: Home `useDayData`, `SleepAnalysis`, Reports `BodyRecovery*`, `BPHRChart`,
  `intradaySeries`, `InfluxDBSettings`, Garmin settings fields.

### What degrades, on purpose
Body-recovery cards that lean on stress, body battery and overnight HRV have no Google source.
Chef does not want them. Rule for the build: a metric with no source is HIDDEN, never drawn as
0 or as an empty chart (this app fails in the reassuring direction; see the 2026-09 accuracy
sweep). The AI recovery prompt must be told which signals are absent.

### Weight (decided 2026-12-22, Chef #2621)
FitnessGeek is the source of truth; Google Health is only a convenient collector. No write-back to
Garmin or to Google. `updateWeightToGarmin` is removed at cutover (not replaced). The scale is an
arboleaf, which pushes to Google Health; weight is READ from Google (`weight` data type, already
inside the granted scope) and lands in FitnessGeek's own weight log. The Nextcloud folder import
stays for body composition until Google proves it carries it.

## Phases and gates

| # | Work | Gate before the next |
|---|---|---|
| 0 | Chef: move OAuth app to Production; add the callback redirect URI; add Heather as a user | probe shows a token alive on day 8 |
| 1 | googleHealthService + OAuth routes + HealthDaily + sync + status UI, behind `healthSource` (default `garmin`). Local, tests incl. fixtures captured from the real probe. | tests green; full api suite + CI static checks (gql-arg-audit etc.) run locally |
| 2 | healthSourceService adapters for the daily consumers (steps, distance, calories, sleep, resting HR). Intraday stays on Influx for now. | side-by-side screen for Chef: Google vs Garmin, same days |
| 3 | Import Influx history (DailyStats, SleepSummary, ...) into HealthDaily as `source: garmin-influx` so trends keep their past. Verify counts per month. | Chef spot-checks; a dump of the Influx DB is kept off the box before anything is deleted |
| 4 | Migrate Chef: set `healthSource: google`, run both for 1-2 weeks, watch for gaps | Chef: "the numbers look right" |
| 5 | Heather: her iPhone with the Google Health app, her own Google sign-in, probe her account first (HealthKit path is untested), then migrate | Heather's steps + calories look right to her |
| 6 | Intraday (heart rate 1 s, steps 1 min, sleep stages) from the API if Chef wants the intraday dashboard kept | Chef decides |
| 7 | Sunset ("death by fire"): remove garminConnectService, Garmin settings fields, influxService/routes, `garmin-grafana` + `garmin-fetch-data` containers, Influx container if nothing else uses it; revoke stored Garmin passwords | Chef's go for each delete; the Influx backup from phase 3 exists |

Pushes that deploy go through the normal gate: tests, CI static checks, Gemmy review, then push.
New fields ship backend first, UI second.

## Risks
- Sync lag: the first sync needed a manual nudge on the phone. Unknown in steady state. Measure
  for a week in phase 4 and surface "last synced" in the UI.
- Heather is an iPhone: Garmin -> HealthKit -> Google Health app is unproven for her account.
- Google may change the API (it renamed from Fitbit and has beta channels); pin to `v4`.
- Phone and watch are separate sources: a user without a watch on gets no steps from us by
  design. A setting to include phone steps can come later.
- The retention depth of Google's history is unknown; hence phase 3.

## Decisions (Chef #2621, 2026-12-22)
1. No write-back; FitnessGeek is the source of truth. Weight comes from the arboleaf scale via Google Health.
2. Intraday: Server's recommendation is to skip phase 6 for now. The intraday dashboard leans on
   stress, body battery and overnight HRV, which Google does not have. Daily only; revisit if the
   heart-rate or sleep-stage views are missed. (Chef asked for a view; not yet confirmed.)
3. Activities: none yet because nobody has exercised; they will populate. Check `exercise` again
   once there is a workout.
4. Heather's setup waits for her migration. Target for official use by both: 2027-01-04.

## Consent screen
Google requires a privacy-policy URL. `https://fitnessgeek.clintgeek.com/privacy` is served by the
SPA fallback (same bytes as `/`, no policy text), so it is not a policy. A static
`frontend/public/privacy.html` is added; its URL is `/privacy.html`. Also add `clintgeek.com` under
Branding -> Authorized domains.


## Phase 1 as built (2026-12-22, local, not pushed)

Where it differs from the design above, and why:
- **Separate collections, not UserSettings.** `GoogleHealthConnection` (encrypted refresh token,
  status, last sync) and `HealthDaily`. `UserSettings` is a schema shared with basegeek's gateway:
  a field added there ships to two apps, and a credential does not belong in settings reads.
  `healthSource` (garmin|google) is therefore NOT added yet; it arrives with Phase 2, when a
  consumer first reads it.
- **crypto-vault is loaded lazily.** It throws at import when KEY_VAULT_SECRET is unset, and the
  service sits in app.js's import graph; an eager import broke seven suites. Same reasoning as
  `config/keyVault.js`.
- **The OAuth callback has no session.** It is verified by a signed, 10-minute `state` (HMAC with a
  key derived from KEY_VAULT_SECRET) bound to the user id that `/connect` issued it for.
- **Weight is not synced yet.** The Google `weight` type already holds the arboleaf readings (and
  one manual Fitbit entry); landing them in FitnessGeek's own weight log is its own step
  (dedupe against the Nextcloud import and manual entries) and is queued for Phase 2.
- **Today's row is partial.** The sync overwrites the last 3 days every 30 min; the current day's
  calories and steps are running totals, and consumers must say so.
- **The Settings card draws nothing** until the server reports `configured`, so merging changes no
  one's page until GOOGLE_HEALTH_CLIENT_ID/SECRET are set.

Verified: real-API run of `fetchDays` for Dec 13-22 matches the probe (watch-only steps, sleep by
wake date, RHR gap on Dec 19, no sleep record Dec 19). Four deliberate breakages (count phone steps,
drop invalid_grant handling, skip state expiry, store the token in plaintext) each turn the suite red.
Backend 1040/1040, frontend 1524/1524, vite build OK, syntax-check OK.

To go live (all need Chef): add `https://fitnessgeek.clintgeek.com/api/google-health/callback` to the
OAuth client's redirect URIs; put GOOGLE_HEALTH_CLIENT_ID/SECRET in `.env.production`; push (backend
commit first, UI second); `docker compose up -d fitnessgeek`.

## Phase 2 as built — step 1: the source switch (2026-12-22, local, not pushed)

- `health_source` (garmin|google, default garmin) lives on `GoogleHealthConnection`, not
  UserSettings (same reason as phase 1). No connection = garmin. Connecting does not switch;
  `PUT /api/google-health/source` does, and switching back to garmin always works. Disconnect
  deletes the row, so the user falls back to garmin by itself.
- `services/healthSourceService.js` is the seam. `/api/fitness/garmin/daily` and `/garmin/sleep`
  call it; on google they answer from HealthDaily in the same shape as the Garmin path.
  **Wrong as first written:** the screens do not call these routes. The frontend's apiService
  maps `/fitness/garmin/daily|sleep` to the gateway's `garminDaily`/`garminSleep`, and those
  resolvers call Garmin directly from basegeek, so this switch alone reached no screen
  (Gemmy #3140 finding 1). Step 3 below fixes it on the frontend.
- **activeCalories is null on google.** Google gives total calories (BMR + active); putting the
  total into "Calories from activity" would overstate it by ~1,800/day. The total rides as
  `totalCalories`. (The gateway field once planned for it is dropped: step 3 reads Google
  accounts over REST, which already carries it.)
- Every google answer carries `source`, `missing` (no row for the day), `partial` (today),
  `stale` (needs_reconnect) and `lastSyncAt`. Garmin-only sleep fields (score, HRV, SpO2) stay null.
- Five deliberate breakages (active = total, ignore the setting, absent → 0, switch to google
  with no connection, drop `partial`) each turn the suite red.

Still to do in phase 2: weight import (arboleaf via Google, deduped against Nextcloud + manual),
the side-by-side Google-vs-Garmin screen (the phase gate), and the gateway field for totals.

## Phase 2 as built — step 2: the side-by-side (2026-12-22, local, not pushed)

- `GET /api/google-health/compare?end=&days=14` (max 31): one row per day, both raw sides, and a
  per-metric `agree` verdict against stated tolerances (steps 2%, distance 3%, calories 5%,
  resting HR ±2 bpm, sleep ±15 min). A day missing either side has no verdict (null), not a
  mismatch. Influx off/empty/down is a `garmin.reason`, never a 500.
- Garmin's comparable calories are BMR + active (Google reports total burn), added to
  `influxService.getDailyTrends` as `totalKcal` with `distanceM` and `sleepMin`; both parts must
  be present and the day worn, or the total is null.
- Settings → Google Health → "Compare with Garmin" (connected users only, loads on open): one
  metric at a time (five columns do not fit a phone), newest first, today marked "(so far)",
  "differs" in words. Not covered by the mobile harness yet (no scene for the open state).
- Seven deliberate breakages (missing side as mismatch, % tolerance as absolute, Garmin total =
  active only, empty Google row as values, counting unjudged days, oldest-first, hiding
  "differs") each turn a suite red.

### Weight: finding before building (2026-12-22)
Google Health holds 12 arboleaf readings, 2026-09-25 → 2026-10-16, plus one manual Fitbit entry
and one Garmin entry. FitnessGeek's own log has 17 `arboleaf_xlsx` rows over the same span, also
ending 2026-10-16. Both feeds stop the same day, so the scale has either not been used since or
stopped syncing everywhere. Google carries nothing the Nextcloud import lacks. Import is held
until Chef says which; if built, it fills only days with no scale row (same one-per-UTC-day rule
as weightSyncService) and skips non-arboleaf sources.

### Open decision: activity eat-back without Garmin (found 2026-12-22)
Two consumers read Garmin directly, not through the seam, so the source switch does NOT change them:
- `goalRoutes.js` `/nutrition/macros` "today": eat-back = fraction × Garmin Connect's
  `activeCalories`, which `garminConnectService.getDaily` builds by summing the day's ACTIVITIES
  (workouts), not Garmin's daily active burn.
- The plan wizard's measured activity: `influx getDailyTrends().activeKcal30` (Garmin daily active).
Both keep working while Garmin runs (through phase 4). Before the phase-7 sunset they need a Google
source. Google gives total burn only, so "active" would be total − BMR, and which BMR (the plan's
stored `nutrition_goal.bmr`, or Google's resting burn if it exposes one) is Chef's call. Not built.

## Phase 2 as built — step 3: the switch reaches the screens (2026-12-22, local, not pushed)

Gemmy's HOLD (#3140) found three things; all fixed here, each test seen red first.

- **Reads follow the account's source.** `frontend/src/services/healthSource.js` asks
  `/api/google-health/status` once a minute (3 s cap; any doubt = garmin).
  `fitnessGeekService.getGarminDaily` / `getGarminSleep` go to the fitnessgeek backend's REST
  seam when the answer is google, and to the gateway exactly as before when it is garmin. Same
  pattern as `getGarminHeartRate`. Chosen over teaching basegeek's resolvers the seam: one
  copy of the source rules, no gateway push. Cost: one small status read per minute per
  open app.
- **The switch.** Settings › Google Health: "Daily numbers come from" Garmin / Google Health,
  shown when connected or already on google. A switch or a disconnect clears the cached source.
- **Lapsed connection.** `setSource('google')` needs status `connected` (409 otherwise).
  Someone already on google who lapses stays there, shown stale; Garmin is always allowed.
- **Impossible dates.** `2026-99-99` and `2026-02-30` are a 400 (round-trip check), not a
  RangeError 500 or a silent rollover into March.
- **Display.** Sleep rounds the total first (419.6 min = 7h 00m, not 6h 60m). The "differs"
  colour is FitnessGeek's own warning tone: 5.86:1 on light paper, 9.31:1 on dark, both above
  AA; axe agrees. Chips are 44px.
- **Harness.** 61g (compare open) and 61h (Today on a Google account: the seam's 6,543 steps
  shown, the gateway's 8,421 absent). 61h goes red when the routing is removed.

Still on Garmin, unchanged: the activities list, heart-rate detail, Trends (Influx), and the
eat-back (see the open decision above).

