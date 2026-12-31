# GeekSuite TODO — Active Backlog

Prioritized suite-wide backlog. Grouped by theme; ordered roughly by impact and ease within each group.
Pull from here when planning the next pass; update as work lands or priorities shift.

> [!NOTE]
> All completed work streams from 2026-08 and 2026-09 (including the Night 2 burn, mobile harness,
> shared package extractions, and model consolidations) have been archived into
> [`DOCS/ARCHIVE/LANDED_2026_LOGS.md`](ARCHIVE/LANDED_2026_LOGS.md).
> Historical work queue tiers from `TODO_ORDER.md` are archived at
> [`DOCS/ARCHIVE/TODO_ORDER_2026-09.md`](ARCHIVE/TODO_ORDER_2026-09.md).
> For the append-only scratch-pad of deferred ideas, see [`DOCS/DEFERRED_WORK.md`](DEFERRED_WORK.md).
> What every other file in this folder is, and whether it is live: [`DOCS/README.md`](README.md).

---

## 1. In Flight

### MailGeek — what is live, and what is left (checked 2026-12-26)

Specs: `apps/mailgeek/DOCS/CONTEXT.md` (relay), `INBOX_SPEC.md`, `SENDING_SPEC.md`,
`DRAFTS_SPEC.md`, `SUITE_FIT_SPEC.md`. Shipped slices: `WORK_LOG_2026-12.md`.

Live, checked with `docker ps` and env names (names only) on 2026-12-26:
- **Inbox** (`mailgeek-inbox`, mail.clintgeek.com): read, search on the local mirror
  (`MIRROR`), triage, push, send (`SEND`), drafts (`DRAFTS`), images, Airmail, suite shell.
- **Relay** (`mailgeek`, port 1850 HTTP / 2525 SMTP): running and healthy, with its
  `UPSTREAM_SMTP_*` account and `MAILGEEK_ADMIN_KEY`.
- **basegeek** has `MAILGEEK_URL` and `MAILGEEK_KEY`: the client key its passkey enrollment
  notices send with (`secondFactorService.js`).

Done since (checked 2026-12-27): basegeek has `MAILGEEK_ADMIN_KEY` and its Mail admin page
reaches the relay; Chef sent a real test from it (send log: client `mailgeek-test`, `sent`).

In flight: `apps/mailgeek/DOCS/READING_SPEC.md` (approved 2026-12-27): read from the mirror,
conversations, search all mail, address autocomplete, photo and PDF preview. Its Status line
says what is built. As of 2026-12-27: R1 (`READS=mirror`), R2 conversations (`THREADS=on`)
R4 search all mail and R3 address autocomplete are built and on main; both flags are **off**
on the live container (R4 and R3 need none and are live), none of it is reviewed by Gemmy,
and none has been seen on a real screen. R5 photo and PDF preview is built too (pdf.js is a
new dependency of `mailgeek-web`); every slice of the spec is now built. Next: switch `READS` and `THREADS` on (recreate `mailgeek-inbox` with
`docker-compose.reads.yml` and `docker-compose.threads.yml`) and look at it on a phone.

Not done:
3. **BookGeek** still sends directly: its container has `SMTP_*` and no `MAILGEEK_*`. Create
   client `bookgeek`, set `MAILGEEK_URL` and `MAILGEEK_KEY`, send a book to a Kindle, then
   remove `SMTP_*` and the direct path in `emailService.js`.
4. **Zulip** still sends straight to the upstream provider. Create client `zulip` and point
   `/mnt/Media/Docker/zulip/docker-compose.yml` at `192.168.1.17:2525` (no TLS, username
   `zulip`). Restarting Zulip cuts the agents' channel for a minute: Chef's call on timing.
5. Callers with no mail today: basegeek password reset and security notices, box alerts
   (backups, Watchtower), NoteGeek meeting notes, FitnessGeek reports.
6. Chef-owned inbox steps: G3 password files, G4 Gmail cutover, DMARC.

Note: the inbox sends through its own SMTP login (`SENDING_SPEC.md`), not through the relay.
Open on the relay: TLS on the SMTP door (the key crosses the LAN in the clear); a queue
with retries (today the caller is told and must retry).

- ~~**Suite-wide Documentation & Backlog Consolidation**~~ — **done 2026-09** (every step checked in `ARCHIVE/THE_STEPS.md`); `THE_PLAN.md` and `THE_STEPS.md` were archived 2026-11-15 and the folder index is `DOCS/README.md`. Was: (Stream 1–4): Establishing canonical Sage session files (`THE_CONTEXT.md`, `THE_PLAN.md`, `THE_STEPS.md`), tracking `GRAPHQL.md`, moving completed sprint docs to `ARCHIVE/`, and updating `README.md`.
- **Mobile Harness CI Ratchet**: Maintaining 0 findings across **150** scenes in `.github/workflows/mobile-harness.yml`. (Was written as 139; corrected 2026-09-16.)
  - Note, learned 2026-09-16: a scene whose `setup` returns `false` is **skipped, not failed**, so the run still reports PASS. fitnessgeek's scene 11 covered nothing for two days that way. A skipped scene is silent — check the per-scene lines, not just the total.
- **aiGeek hardening pass (2026-11-06)** — built locally, uncommitted; see `WORK_LOG_2026-11.md`. Left open:
  - **CI:** `ci.yml`'s `test-basegeek` step passes `--runInBand`, which overrides `workerIdleMemoryLimit`; in band the api suite now exceeds Node's ~4 GB heap. Drop the flag before the push.
  - **Before deploy:** fitnessgeek's dishJudge pin (`openrouter/openai/gpt-oss-120b`) is refused unless `AIFreeTier` lists it free, or fitnessgeek has `allowPaid` + a non-0/0 `AIPricing` row under the caps. Check in prod (read-only) first. Gateway before the fitnessgeek bundle (new `FitnessInsight` fields).
  - REST sessions survive a password change for up to an hour (`authenticateToken` skips `passwordChangedAt`) — needs a per-request user lookup; a deliberate change.
  - The admin TestPromptPanel calls as a JWT, so it no longer gets paid routing; a role check in the route if that matters.
  - fitnessgeek's REST insights twin (`/api/insights`) — unused in-suite but publicly reachable; delete once access logs confirm.
  - aiGeek UsagePanel shows session-wide call counts against a per-user daily cap, and no `costUnknown` yet.
  - A provider may bill a request cancelled mid-flight; the per-call cap and OpenRouter's credit limit are the backstop.
  - ~~`goingOverFitnessGlance` DST case~~ fixed 2026-11-15 (counts in UTC days); `aiHardeningCancellation` was a load flake on 2026-11-15 and passes.
- **GeekDay (deployed 2026-11-20; week spread, scrolling page and templates 2026-11-21)** — see `WORK_LOG_2026-11.md` and `apps/geekday/DOCS/CONTEXT.md`. Left open:
  - **Chef's test of the 2026-11-21 build.** The details in `GEEKDAY_SPEC.md` §6 and `TEMPLATES_SPEC.md` are Sage's decisions, not yet confirmed: Monday-first weeks, the two-by-four spread, ~~the eight note templates~~ (typed-note templates removed 2026-11-24), a per-device default page for new days. (Page templates were revised with Chef on 2026-11-21.)
  - **Device session on the Lenovo:** pen latency, palm rejection while writing and while scrolling (`PEN_NEAR_MS` in `ink/pageGestures.js` if the page twitches as the hand lands), the pen double-click undo, real handwriting through circle-to-task, the wake lock, swiping between days and weeks, dragging a task with pen and finger, whether the Fine line and the template rules are too faint.
  - **Open a GeekDay page in NoteGeek** (with and without a template), edit it there, reopen it in GeekDay. Same snapshot format and meta key; never tried against live data.
  - Weekday abbreviations ("fri") are read in GeekDay only. Moving that into `@geeksuite/task-grammar` would give it to TodoGeek and NoteGeek, and changes their parsing: Chef's call.
  - ~~A day page is not searchable by its words until NoteGeek has transcribed it.~~ **Done 2026-11-22:** the background reader transcribes unread pages (`apps/notegeek/DOCS/AUTO_TRANSCRIBE_SPEC.md`, "Background reader"); the one limit is the gateway's daily spending ceiling.
  - ~~A corrupt page snapshot opens as a blank page, and the next stroke would save over it.~~ **Done 2026-11-25** (built, not yet on a device): an unreadable page shows "This page can't be opened" with Try again and Open in NoteGeek, and nothing is written to it (`apps/geekday/DOCS/CONTEXT.md`, Saving).
  - A "start a fresh page" option for an unreadable page needs the gateway to guarantee a history version on demand (it keeps one only some of the time).
  - GeekDay locks a whitespace-only body as unreadable; NoteGeek treats it as empty. Pick one.
  - One canvas core for GeekDay and NoteGeek (`InkCanvas.jsx` and `HandwrittenEditor.jsx`): days of work plus a device pass. The pen helpers are already shared in `@geeksuite/ink` (2026-11-25).
  - Two devices putting first ink on the same new day at the same moment make two notes (`createNote` has no idempotency key).
  - Week page: no adding tasks; ink pictures are seven note fetches per week and do not show a page's template; no More menu.
  - The CI tablet shard is advisory and runs dark portrait + light landscape; GeekDay's scenes are portrait-only, so CI does not gate its light-portrait run. Run it locally before a UI push.
  - **Two tablet-dark harness scenes fail on main** (seen 2026-12-26, not caused by MailGeek): `03-day-load-failed` never shows `[data-testid="agenda-error"]` and `22-week-load-failed` never shows `[data-testid="week-error"]`. Both already fail in main CI run 51839168614 at `062d97d4`, and nothing in GeekDay, the shared packages or the harness has changed since. The tablet shard is advisory, so nothing goes red.
  - Templates (reworked 2026-11-21, `TEMPLATES_SPEC.md` §2a): a template is now a locked white sheet in the drawing. Open: Chef's test on the Lenovo; sketches templated with the 2026-11-20 build show no template until it is re-added (T10); list and week thumbnails show a sheet as an outline or not at all; a sketch keeps a few kB per template it ever had (assets are outside tldraw's undo, so they are never deleted); on a phone a sheet's labels are about 9 px until zoomed in. User-made templates are out of scope so far.
---

## 2. Cross-Cutting Security

- **Rotate the InfluxDB password** (Chef, found 2026-09-22)
  - `apps/fitnessgeek/tools/influx-mcp/README.md` shipped the real `INFLUXDB_PASSWORD` in its setup examples since the monorepo import (`a84c1c48`), so it is in public git history. The README now carries a placeholder; the value itself still needs rotating in Influx and in every `.env.production` that sets it.

- **CSRF Protection: Flip `CSRF_TOKEN=enforce`** (Chef item Q18b)
  - Double-submit CSRF protection (`geek_csrf` cookie + `X-CSRF-Token` header) is live across all seven backends in `report` mode.
  - **Enforce Checklist before flipping**:
    - [x] `@geeksuite/auth` sends the header (`logout()`, `doTokenRefresh()`, `setupAxiosInterceptors()`)
    - [x] basegeek's own `packages/ui/src/api.js` interceptor sends it
    - [x] `packages/api-client`'s shared Apollo `authLink` sends it
    - [x] `apps/startgeek/src/lib/graphql.js` and `apps/startgeek/src/lib/basegeek.js` send it
    - [x] ~~Trace the ~5/24h `POST /api/auth/refresh` warnings~~ — **traced and closed 2026-09-11** (`5b2b1494`: one Sep 8 burst from a single Android tab on a pre-rollout bundle); this line was carried forward as open by the 09-13 consolidation. Re-checked 2026-10-06: all 8 app auth proxies forward the header via `authProxyHeaders(req)` (pinned by `packages/user/src/server/__tests__/authProxyHeaders.test.js`), `doTokenRefresh()` sends it, and no frontend refreshes any other way. Two header-less refreshes in the window carried no SSO cookie at all (logged-out tabs → basegeek's 400 "Refresh token is required"), which the check correctly skips.
    - [x] A full 24-hour window with zero `CSRF token check (report-only)` warnings — **met 2026-10-06**: the ~46 h since basegeek's 2026-10-05 01:01Z recreate hold zero (older logs went with the old container).
    - [ ] **Chef:** flip `CSRF_TOKEN=enforce` in `apps/basegeek/.env.production`, then `docker compose up -d basegeek` from `apps/basegeek/` (a Watchtower redeploy does NOT pick up an env change). One theoretical edge to watch after: a login POST from a tab holding a stale SSO cookie + `geek_csrf` but sending no header would 403 — not seen in the logs.

- **`CORS_ORIGINS` is unset in the basegeek container** (live, seen 2026-09-16). Production is
  running on the hardcoded fallback origin list and says so at boot:
  `CORS_ORIGINS not set; production is running on the hardcoded fallback origin list`.
  This is the Watchtower env landmine — `env_file` is resolved at container-create, so a
  Watchtower deploy never picks up a new variable. Fixing it needs `docker compose up -d`, not a
  push. (The related design concern — that the fallback arrays ship with dev and LAN origins — is
  separate and lives in DEFERRED_WORK.)

- **HttpOnly Cookies & Token Verification**
  - Verify no client frontend attempts to read `document.cookie` directly for `geek_token` or `geek_refresh_token`.
  - Confirm all auth hydration flows exclusively through `/api/users/me` or `@geeksuite/user`.

- ✅ **DONE 2026-09-25 — public registration closed (`REGISTRATION_MODE`, default closed).** Was: **Registration is public, and BookGeek (plus GameGeek's default household) is shared by
  every account** — found 2026-09-24 while designing GameGeek's tenancy. Any sign-up can read,
  edit and delete the whole household library today. Plan and recommendation (ship
  `REGISTRATION_MODE=closed` now, `invite` mode later):
  [`DOCS/REGISTRATION_GATE_PLAN.md`](REGISTRATION_GATE_PLAN.md). **Proposal, not implemented.**

- **Suite-wide households / multi-tenancy** — the real fix the registration gate is a stopgap
  for. `households` collection in `userGeek`, expiring single-use invites, server-side
  resolution (not a JWT claim), per-app migration table (BookGeek backfill, GameGeek's
  `resolveHouseholdId` swap, FitnessGeek's household becomes a layer over it). Phased H0–H5:
  [`DOCS/SUITE_HOUSEHOLDS_PLAN.md`](SUITE_HOUSEHOLDS_PLAN.md). **Proposal, not started.**

- ~~**nginx `client_max_body_size` has no suite-wide documented home.**~~ — **documented 2026-10-06** in `DOCS/RUNBOOK.md` §10 (symptom, fix, live per-app values). Its absence 413'd every
  basegeek AI call carrying an image (found 2026-09-something, recorded only in agent memory,
  not in `DOCS/RUNBOOK.md`'s landmine table). The nginx config itself isn't in the repo, so
  this recurs for any new app that uploads images (GameGeek's cover uploads, `/mcp`'s image
  tools if any land) unless someone remembers by word of mouth. Worth a line in RUNBOOK's
  landmine table the next time this bites, so it stops being tribal knowledge.

---

## 3. UI / UX & Design Language

> **2026-11-18:** a full design and UX review of every app is in [`ARCHIVE/SUITE_UX_REVIEW_2026-11.md`](ARCHIVE/SUITE_UX_REVIEW_2026-11.md) — 30 ranked findings, five suite-wide patterns, 11 decisions for Chef. Plan only; nothing from it is built or queued here yet.

### Highest Leverage / Follow-ups
- ~~**FitnessGeek Food Search Rebuild**~~ — **shipped 2026-09-14**, and superseded as the primary path by **describe-and-log, shipped and verified live 2026-09-16** ([`THE_DESCRIBE_AND_LOG_PLAN.md`](../apps/fitnessgeek/DOCS/THE_DESCRIBE_AND_LOG_PLAN.md)). The four Phase-4 UI decisions were all settled 2026-09-14; this entry claimed otherwise until 2026-09-16. Search remains as the fallback for picking a specific branded item.
  - **Still open, small:** the ranker's `chosenForQuery` pin is read by `foodRanker` and written by nothing, so "what you picked for this query last time" does not rank. Note the describe path has its OWN history reuse (`findInHistory`), so the common case is already covered; this only improves the search fallback.
- **Shell Grammar Visual Pass**: Verify every app at mobile viewports (iPhone 14) and desktop widths in both light and dark modes. Ensure no regressions from the GeekShell navigation migration.
- **StoryGeek Three-Column Surface**: Three-column play surface loses 220px on desktop due to sidebar; evaluate breakpoint threshold for collapsing side panels to preserve editor breathing room.
- **Shared Mobile Bottom-Nav Primitive**: Standardize bottom navigation across todogeek, notegeek, fitnessgeek, and flockgeek into one `@geeksuite/ui` primitive.

### Contrast & Typography
- **Contrast Regression Ratchet**: Keep `packages/ui/src/__tests__/themeContrast.test.js` green across all light and dark theme permutations.
- ~~**BookGeek Primary Button Contrast**~~ — **gone 2026-09-30** with the Used Bookstore restyle: contained buttons are bookstore green now, and `themeContrast` covers them.
- ~~**Login Wordmark Brand Colors**~~ — **done 2026-10-06**: todogeek and flockgeek were the only apps passing hardcoded hex to `LoginSplash`; both now pass theme tokens (`text.primary` / `primary.main`) like the other six, so the wordmark carries each app's own contrast-checked palette.
- **StartGeek Wallpaper Scrim**: Labels and weather glyphs can lose contrast against bright user-selected wallpapers; verify dock label shadows and weather text contrast.

### Polish & Accessibility
- ~~**Auth-Hydration Splash**~~ — **already resolved; verified 2026-10-06** with `/api/me` delayed 3 s in all 8 MUI apps, dark and light: every loading state sits inside its app's ThemeProvider on its own `background.default` (bookgeek "Checking session…", gamegeek/thinggeek marks, spinners elsewhere). Only todogeek shows an empty themed body with no spinner — polish, not this bug.
- ~~**Reduced Motion Support**~~ — **done 2026-10-06**: the five framer-motion apps (flockgeek, fitnessgeek, todogeek, storygeek, startgeek) wrap their root in `<MotionConfig reducedMotion="user">`, so every animation honours the OS setting. todogeek's grain overlay no longer exists.
- ~~**Themed Tooltips**~~ — **already done**: `createGeekSuiteTheme`'s `MuiTooltip` override uses theme-derived `tooltipBg`/`tooltipFg` (re-checked 2026-10-06).
- ~~**"Updating…" on the other PWAs**~~ — **done 2026-10-06** in notegeek, todogeek, flockgeek, storygeek, thinggeek (all reload after a new worker activates). **Deliberately not** in fitnessgeek: it defers updates until the page is hidden (`PWAUpdatePrompt.jsx`, 2026-09-27), so no reload follows the download and the pill would never clear. Not in startgeek: no MUI.
- **Offline Pages**: Give flockgeek and bookgeek `offline.html` theme-aware styles matching their PWA manifest colors. *(2026-11-18: flockgeek's is styled for light and dark now; bookgeek's not re-checked.)*

---

## 4. Shared Libraries & Refactors

- **Follow-ups from the FitnessGeek review fixes (2026-10-16)**, see
  `apps/fitnessgeek/DOCS/REVIEW_2026-10.md`:
  - **B2 in other apps.** `packages/auth` now has `connectionProblem` and `retry()`, and a
    session keeper that keeps the last user through a 502. Only fitnessgeek's ProtectedRoute
    uses them.
    - flockgeek, todogeek and storygeek use AuthProvider, so they keep the user, but they
      redirect when there is no cached user.
    - bookgeek, gamegeek, newsgeek, thinggeek and notegeek call `getMe()` directly and show
      their own "can't reach" or splash screen. They get B2 only by adopting
      `createSessionKeeper`.
    - newsgeek, gamegeek and thinggeek render `err.message` on that path.
  - **GeekFab can't show a label on phones**, so fitnessgeek drew its own
    (`components/primitives/ThumbFab.jsx`). Fix it in `packages/ui` and retire ThumbFab.
  - **An offline queue for FitnessGeek entries** (Chef deferred it, then asked for it 2026-12-29). **Done
    2026-12-31** for food logging (`75c0f47a` gateway, `c26de0c6..f4585f1d` app); what it leaves out is in
    `apps/fitnessgeek/DOCS/STATUS_2026-12.md` section 4.4.
  - **FitnessGeek voice** still logs as soon as she stops talking. The result now shows
    "I heard: '…'". Consider a confirm step if mishearings show up.
  - **Gateway "today" from server UTC** remains in `fitnessInsightsChat` and the Garmin and
    weight `new Date()` fallbacks.
  - ~~**An undone medication delete comes back under a new id**~~ — **fixed 2026-12-29**: Remove
    sets `deleted_at` and Undo restores the same record and its ticks.
- **Follow-ups from the FitnessGeek review wave (2026-12-29)**, see
  `apps/fitnessgeek/DOCS/REVIEW_2026-12.md` (the board; this is only what is still wanted):
  - **Unused dependencies, settings fields nothing reads, dead service methods**, the two orphans
    the Health tab left (`InfluxDBSettings.jsx`, `useBodyRecoveryTrends.js`), and gateway fields the
    app no longer selects (deprecate first, remove in a later deploy).
  - **Retire the old REST write paths.** Access logs support it; do it last and carefully.
  - **A whole logged meal as one thing** (remove or move it): **done 2026-12-31**
    (`25eeb8ec` gateway, `2b393dc5` app).
  - ~~**Medications:** tick a day older than yesterday; more than one as-needed tick a day; choose the
    stop date; give history its own place.~~ **Overtaken 2026-12-30:** the tracker became a list with
    one tick per time of day on Today (`b191bbff`). Revisit only if the list still feels like work.
  - ~~**Protein on "days on target"** uses the calorie band, so well over on protein is a miss.~~
    **Fixed 2026-12-30** (`8383edba`).
  - **Shared saved meals, small leftovers** (`STATUS_2026-12.md` 4c, "Known"): editing your own meal
    that holds a departed member's food fails until it is logged once; REST `GET /api/meals` is unused
    and unfiltered (delete it).
  - **From the review as Heather, left for Chef to decide** (`STATUS_2026-12.md` 4b): the
    days-in-a-row tile, "View report" beside the doctor's summary, the "Show my last 90 days" switch;
    the weight card's "N months after your goal date"; the AI note's own wording.
  - **The stored Settings goal can go stale** while a calorie plan is in force (it can no longer be
    edited then), and Today, the Weight page's wording and the plan dialog still read it.
  - **Label photo, rough edges:** "Add it" is below the fold; Cancel does not stop the server's model
    call; saturated fat is shown but not stored; foods with sugar alcohols can be flagged wrongly.
  - ~~**Tests:** `MedicationsAdd.test.jsx` timed out under load.~~ **Done 2026-12-31**: the slow test has
    a limit it can meet (`f4585f1d`).
  - **Merge the BP report and the doctor's summary.**
  - **Reports by-meal averages** include short days until the gateway sends per-meal totals by day.
  - **Still UTC:** Trends intraday queries. **Still two stores:** "Your goal" in Settings and the
    plan's goal. The AI coach reads a weight-goal collection nothing writes.
  - **Tests:** `RecipeBuilderDialog.test.jsx` runs 15 to 34 s under load against a 15 s timeout; a
    harness run that crosses midnight fails 19 scenes.
  - **On a real phone, never tried:** all of it. First: the merged entry editor, the medication
    schedule dialog, the doctor's summary PDF and the CSV downloads on iOS.
- **Follow-ups from the FitnessGeek UX build (2026-10-17/18)**, see
  `apps/fitnessgeek/DOCS/ARCHIVE/UX_REVIEW_2026-10-17.md`:
  - ~~**SpO2 surfaces**~~ — **removed 2026-12-29** (`77f5e143`), with Health > Recovery and Health > Meals.
  - ~~**Garmin pages merge**~~ — **done 2026-12-29** (`84658a28`): Health folded into Trends > Activity.
  - **"Change password"** was dropped from Settings because it was a dead control. Bringing it
    back needs a backend proxy that asks for the current password.
  - **BP donut tooltip close-on-scroll** is proven only by a unit test: the phone emulator's tap
    never opened it. Check on a real phone.
  - **Overlapping meal-impact chart labels** for two meals five minutes apart (existing marker
    style).
  - **"Typical day: 2,000"** on the Log page when no plan is enabled, versus Home's "Just keeping
    count". Consistent wording would be nice; it's not a number disagreement for real users.
  - **Shell `<main>` scrollable-region:** fixed locally on Activity (a Refresh button). Other
    apps' scroll-only pages could trip the same axe rule.
  - **Unused files** the copy sweep found: five Dashboard components and `aiService.js`.

- ~~**Wire `installShutdownHooks`**~~ — **done 2026-10-06** (`9725bb97`): all nine backends (basegeek, bookgeek, todogeek, fitnessgeek, flockgeek, gamegeek, notegeek, storygeek, thinggeek) shut down through it, each `onClose` carrying exactly its old cleanup. todogeek/gamegeek/thinggeek create the server up front so a pre-`listen()` signal still cleans up; fitnessgeek lost a stray SIGINT handler that raced the real one. The hook itself is pinned by a real-SIGTERM test in `packages/logger` (`d6f1934e`). Behaviour change: notegeek/todogeek/gamegeek/thinggeek now exit 0 (was 1) when the 15 s force-exit fires; a second signal still exits 1.
- **FitnessGeek Secrets Parity**: `KEY_VAULT_SECRET` **is** set in the fitnessgeek container (64 chars, checked 2026-09-16). What remains is running the Garmin password backfill (`scripts/encryptGarminPasswords.js`) — Chef's call, same shape as basegeek's encrypt-keys migration, which ran 2026-09-16.
- **GraphQL Gateway Consolidation Follow-ups**:
  - Migrate remaining FitnessGeek REST reads (food search / barcode / favorites / recent in `foodService.js`) to gateway queries.
  - Retire FlockGeek caller-less mounted REST layer in `routes/api.js` (Chef item Q22).
  - ~~Delete unused StoryGeek gateway schema in `apps/basegeek/packages/api/src/graphql/storygeek` (Chef item Q38).~~ Done — the directory no longer exists (checked 2026-11-15).
- **Mongo Connection Topology (basegeek)**:
  - Investigated: four connection pools serve four distinct databases (`userGeek`, `basegeek`, `aiGeek`, app data). Deferred unless connection limits become a bottleneck. Avoid calling `getAppConnection('usergeek')` which would spawn a redundant pool.

---

## 5. Features & Fixes

### MailGeek — after the suite fit (live 2026-12-26, `7ae538de`)

Small, found in review of `apps/mailgeek/DOCS/SUITE_FIT_SPEC.md`; none blocked the push.

- **Toast over the phone reader's action row.** On the phone reader a toast sits over the
  bottom row (reply, archive, delete) until it times out or is dismissed. S12 only clears the
  list's floating button (`useGeekToastClearance`); the reader's dock needs the same clearance.
- **Search box empties after Back** (Gemmy #4627). On the phone, open a message from search
  results and tap Back: `MailTopBar`'s `searchOpen` is still true, so `SearchBox` remounts
  empty with focus, while the list still shows the results and Clear. Keep the query, or close it.
- ~~No harness scenes.~~ Done 2026-12-28: `tools/mobile-harness/apps/mailgeek`, 22 scenes,
  drawn from a recording of the demo server (`record.mjs` makes it again). Phone and
  desktop gate in CI. The tablet was walked once by hand (2026-12-28) and has no CI
  shard: tablet shards are for NoteGeek, TodoGeek and GeekDay.
- ~~Not PWA-audited.~~ Done 2026-12-28: the audit knows the app and its build folder,
  and CI gates on it. The PDF engine stays out of the install and is cached on first use
  (`assets/pdf/`, the Mermaid exception in `PWA_STANDARD.md`).
- **A scene that asks for something unrecorded does not fail by itself.** The harness
  prints "not in the recording" and answers 404; the scene fails only if it waits for
  what never comes. A changed answer is caught (`inbox/test/harnessRecording.test.js`).

### FitnessGeek body data — deferred from `DOCS/FITNESSGEEK_BODY_DATA_PLAN.md` §5

Wanted, not built on the 2026-09-22 overnight run:
- **Segmental view** — the ten limb/trunk values are stored, not shown. Revisit after ~3
  months of scans or when lifting starts; they need a stability baseline before a left/right
  difference means anything (plan D7).
- **"Body" section in Reports** — 7/30-day weight and body-comp averages, mirroring
  `BPInsights`.
- **StartGeek glance card** shows no weight at all (`glance/resolvers.js` fitness block).
- **Garmin push of scale weights** — plumbing exists end to end but nothing calls it; the
  folder import has no user timezone and the push resolver falls back to
  America/Los_Angeles (plan D9). Needs a timezone in `UserSettings` first.
- **Weight on the mobile bottom nav**; "Health Dashboard" is Garmin-only and its name
  invites confusion with body data.
- **REST `aiInsightsService.js`** duplicates the gateway's context builder and no client
  calls it — delete or reconcile.
- **Household `share_weight`** is a setting nothing honours.

### NoteGeek — keep the meeting's id on its note (review 2026-12-06)

Home's meeting line finds a meeting's note by its tag and the day (`utils/meetingNow.js`). That
is enough to reopen it, and it needed no schema change. It is not sturdy:

- Two different meetings with the same title share a tag, and on the same day would share a note.
- A renamed meeting starts a new tag.
- Prep for the next occurrence ("what did we say last time") would be matching on titles.

Wanted: `seriesId` and `occurrence` (or the meeting's `id`) stored on the Note. That is a new
field through the gateway and through NoteGeek's offline create queue, so it is a change to do
in daylight, with the queue's tests. `meetingsNow` already returns both.

### GameGeek

- **BookGeek prep** — the deletion pass (dead REST CRUD, `/kindle-test*`, dead models),
  `CONTEXT.md` fixes, and the `@geeksuite/collection` extraction (BookGeek and GameGeek
  consolidated onto it together, since GameGeek is shipping tonight with its own copies of
  the library components to move fast). Step-by-step, verified per step:
  [`DOCS/ARCHIVE/BOOKGEEK_PREP_PLAN.md`](ARCHIVE/BOOKGEEK_PREP_PLAN.md). ~~**Proposal, not started.**~~
  **Done 2026-09-25/26** under the plan that replaced it, [`DOCS/BOOKGEEK_CLEANUP_PLAN.md`](BOOKGEEK_CLEANUP_PLAN.md)
  (Phases A–C, including the `@geeksuite/collection` extraction).
- **GameGeek phases G2–G6** — `GamePlayer` split/sessions/Journal, Steam+CSV imports, Tonight
  rules engine + Stats, free-walk AI (cuttable), backlog goal/wishlist/loans/scan-to-add/MCP.
  Full phase table and done-when criteria: [`DOCS/GameGeekPlan.md`](GameGeekPlan.md) §11.
  Blocked on P0 prep and Chef's answers in §13.
- ✅ **DONE 2026-09-25: desktop harness findings, and CI now gates desktop.** Was: 46 findings
  under `ci.mjs --enforce-a11y --desktop` (18 grammar in todogeek, and 28 a11y findings over 102
  nodes in fitnessgeek and todogeek). All pre-existing; CI ran phone only. Now **0 / 0 / 0 waived across
  380 scenes, phone and desktop**, and `.github/workflows/mobile-harness.yml` passes `--desktop`
  (the job goes from ~17 to ~28 minutes). The fixes:
  - FitnessGeek section captions pin the chrome's own `MUTED` (`Layout/chrome.js`). Light mode's
    `text.secondary` measured 4.12:1 on the always-dark `#0C0A09`.
  - TodoGeek sidebar: solid inks in `theme/chrome.js` instead of `rgba(…, α)`. Section captions
    and the "BJ" mark are at 12px. Row descriptions take a chrome ink, not the mode-following
    token.
  - TodoGeek quick-add prompt uses `text.muted`. Monthly plan: days outside the month use
    `text.muted`, and today's number and "today" tag go through `readableOn`.
  - Found by measuring, because axe files sidebar rows as *incomplete*: TodoGeek's inactive rows were
    3.34:1, and the shared selected-row and badge accent ink failed in several themes (BookGeek
    light 3.4–3.5:1). The fix is `readableAcross` in `@geeksuite/ui`, used by the
    `MuiListItemButton` selected override, GeekSidebar's badge and monogram, and BookGeek's own
    `itemSx`.
  - `themeContrast.test.js` asserts all of it, including a new "grounds outside the palette"
    block. The rules are recorded in GEEK_SUITE_DESIGN_LANGUAGE.md ("Added 2026-09-25").
  - Follow-up, not done: the harness cannot see sidebar-row contrast (axe `incomplete`). A probe
    rule that measures `[data-geek-sidebar]` text itself would close that gap. BookGeek's
    `itemSx` ink is not in the ratchet, because it is computed in the component.
- **GameGeek: Playing follows Playnite's `isInstalled`** (Chef approved 2026-09-25; the
  semantics are in `apps/gamegeek/DOCS/TASTE_MODEL.md`: "Playing = installed on the laptop,
  ready to go"). On every Playnite import, installed games move to Playing from Backlog, On
  hold or unshelved. Finished and Abandoned are never auto-moved. A Playing game that is no
  longer installed is **flagged, not moved** ("not installed anymore: Finished, On hold or
  Abandoned?"). That needs a per-user flag, a quick-decision UI and a cleanup filter.
  **Chef's caveat (2026-09-25): Playnite only judges what it knows.** He adds a few
  Android and Switch games by hand, and "the playnite import [must not] kick them out of
  my playing section":
  - A game with **no Playnite copy** is never moved or flagged by any import, ever.
  - A game with **any non-Playnite copy** (for example a manual Switch copy beside a
    Playnite PC copy) is never flagged "not installed", because he may be playing it
    there.
  - The flag needs **every** copy to be a Playnite copy and **none** of them installed.
  - "Installed → Playing" applies only to games that have an installed Playnite copy.
  - Tests must pin all four cases.
  **Queued right after the Nextcloud auto-import lands**, since both touch the Playnite
  planner.
- **GameGeek library feed = Playnite** (Chef, 2026-09-25). The library is fed and updated
  from the Playnite Library Exporter JSON; Steam is for metadata, not the library. In
  order: (1) manual upload with a dry run (**building 2026-09-25**); (2) metadata and
  cover enrichment from Steam → IGDB → RAWG, filling empty fields only; (3) automatic
  import from a Nextcloud `gamegeek-import/<user>/` drop, the FitnessGeek body-comp
  pattern. Spec: [`apps/gamegeek/DOCS/PLAYNITE_IMPORT.md`](../apps/gamegeek/DOCS/PLAYNITE_IMPORT.md).
  **Playnite is the only import GameGeek supports** (Chef, 2026-09-25: "I'm not going to
  build 8 API systems just to get game listings… when Playnite already solved that").
  ~~The Steam library import and Paste-a-list are **to be removed**, right after the
  tags/filters work lands.~~ **Done 2026-09-25.** Single "Add game" stays. Heroic, GOG Galaxy, Epic and Amazon
  importers are **not planned**
  ([`DOCS/ARCHIVE/GAMEGEEK_STOREFRONT_IMPORTS.md`](ARCHIVE/GAMEGEEK_STOREFRONT_IMPORTS.md) is research
  only now).

### ThingGeek — phase 2 (`DOCS/THINGGEEK_PLAN.md`)

Live since 2026-09-26.
- **The first real add is the upload test:** a photo from a phone, including HEIC,
  hasn't been uploaded on production yet.
- **AI Ask (`??`):** needs the AI tier decided first. Under the privacy rule, identifiers,
  document contents and values never go to a provider.
- **Its MCP tools**, once the suite MCP server exists.
- **A PDF insurance report** with embedded photos.

### basegeek health proxy reports "online" for an upstream 502

Found 2026-09-27 while wiring the Signal Box stations. `/api/health/app/babelgeek` and
`/api/health/app/geekpr` return `{"status":"online","httpStatus":502}`: the proxy calls an
app "online" whenever the upstream answers at all, even with a 5xx. Anything reading
`status` (the old home, the Signal Box lamps if those apps ever join the line) would show
green for a dead app. The fix is `status: 'offline'` (or `'degraded'`) when `httpStatus >=
500`, with a test. Also decide whether babelgeek and geekpr belong in the registry at all:
both are enabled there but not deployed.

### S Pen ideas, parked (Chef, 2026-09-27)

The eraser button and handwriting-to-Markdown are built (`apps/notegeek/DOCS/HANDWRITING.md`,
"As built (2026-09-27)"; this line said "being built" until 2026-11-15). Parked, both "awesome and will work no matter what":
- **ThingGeek photo markup:** circle the serial plate, or scribble on a damage photo. Chef
  isn't using ThingGeek yet.
- **A handwritten daily page in TodoGeek.** Waits until TodoGeek has been torn apart and
  rebuilt.

### GeekDay — hide the Android status bar on the docked tablet, parked (Chef, 2026-11-26: "look at it later")

GeekDay on the Lenovo keeps Android's top bar because `apps/geekday/frontend/public/manifest.json`
says `"display": "standalone"`. `"fullscreen"` would hide it. That is a deliberate exception to
`PWA_STANDARD.md` (record it there), and the installed app must be reinstalled to pick it up
quickly. Unverified: that the bar Chef means is the status bar and not a browser address bar.

### TodoGeek — subtasks, parked (Chef, 2026-09-29: "leave it out for now")

Red Pen removed subtasks from the UI (1 in 378 tasks ever had one). If they come back, the
proposed shape is one level of steps inside a task, not in the list. The row shows only a
"2/5" count; steps are added in the inline editor with "+ step" and Enter, and there's no
dialog. Finishing the last step *offers* to check the parent. Steps carry no dates, tags or
priority. It is frontend-only: basegeek still serves `parentTask` (tested). **Phase 4 dead-code
removal must not delete the API side**, only the old frontend components.

### Cross-app tags: recall related items across apps — parked (Chef, 2026-10-02)

Chef's vision is to "eventually be able to recall links to related items across apps by tags".
It's parked because TodoGeek has no solid tag view to build on yet. What already exists:

- **The standard is shipped:** `@geeksuite/tags` (lowercase kebab, `/` nesting), migrated in
  NoteGeek, TodoGeek and ThingGeek.
- **The gateway queries are live:** `suiteTags` (tags across the three apps with per-app
  counts) and `taggedAcross(tag, under)` (notes, tasks and things under one tag). Private tasks
  come back as "Private task"; identifiers are never included.
- **The layout proposed on 2026-10-02, not built:**
  - NoteGeek's tag page gets an "Also tagged" section of tasks and things, collapsed to one
    line on the phone;
  - TodoGeek's tag filter gets a quiet "Also tagged: N notes · M things" strip;
  - ThingGeek's tag-filtered library gets an "Also tagged" block;
  - tag suggestions in every app draw from `suiteTags`.
- **Unparked 2026-12-05** (Chef: "Todogeek tags need to be finished. Let's prioritize that."). The
  TodoGeek's side is built the same day (`apps/todogeek/DOCS/CONTEXT.md`, "Tag filter" and "Tags from the
  rest of the suite"): nested filter with no pins, `#` completion in the add box, suggestions from
  `suiteTags`, and the "Also tagged" line. **Left:** the "Also tagged" sections in NoteGeek and ThingGeek;
  renaming or merging a tag in TodoGeek; a device check of where an "Also tagged" link opens.
- **Prerequisite (met 2026-12-05):** a real TodoGeek tag view (a tag page or filter screen) before cross-app
  sections have a home there.

### BookGeek — remove the legacy per-reader fields from `Book`

Per-reader shelves shipped 2026-10-13 (`apps/bookgeek/DOCS/PER_READER_SHELVES_PLAN.md` §5: "remove
later, after a while live"). `packages/schemas/bookgeek/book.js` still declares `shelf`, `rating`,
`readingProgress` and `myTags` on `Book` (checked 2026-11-15). Deprecate before removing — see the
stale-bundle rule.

### BookGeek — audiobooks?

Chef, 2026-09-26: "I have audiobooks but I never thought to manage them in bookgeek and I
don't really use them." BookGeek has no audio files: the 180 books tagged "Audiobook" were
ebooks with Goodreads metadata. The tag is removed (`apps/bookgeek/DOCS/TAGS.md`). Revisit
whether BookGeek should hold audiobooks.

### Suite MCP server — `DOCS/MCP_PLAN.md`

**Next up after ThingGeek** (Chef, 2026-09-25), built together with Chef while he's awake,
not overnight.

**Parked 2026-10-02.** Chef answered the plan's questions (its §0), Stage 1 was specced
(`DOCS/MCP_SPEC.md`) and built on branch `mcp-parked`, and it was not merged; only the catalog
vectors shipped, behind `DOCS/WHAT_NEXT_SPEC.md`. Was (2026-09-22): a `/mcp` route in basegeek
so ChatGPT / Claude clients can read suite data through curated, read-only tools.

### TodoGeek — remaining from `DOCS/TODOGEEK_REVIEW_2026-09.md`

- **2026-11-15 review, wave 1 built locally, not pushed or deployed** (gateway first).
  Plan and per-item status: `DOCS/NOTEGEEK_TODOGEEK_REVIEW_2026-11.md` (Status section,
  with the device checklist at its end). Cross-app context: `DOCS/SUITE_REVIEW_2026-11.md`
  and `DOCS/SUITE_FORM_FACTOR_PLAN_2026-11.md`. **Still open after wave 1:**
  - *Layout (Tier 4):* nav rail from 600 px (D9), two-pane at >= 1100 px, week strip on
    Upcoming; 3.15's collapse-on-scroll hero; sidebar counts and pinned tags.
  - *Data:* D4 expiry is display-only (`penKinds.applyKinds`); events never expire in the
    data, move the rule into `penViews.todaySections`. Incremental task reads (5.13: the
    whole corpus is still re-read on each refresh). The gateway's daily/weekly/monthly
    Mongo window clauses still use the UTC-midnight rule (dead for the live UI, which
    reads `allTasks`).
  - *Bare `dueDate` callers:* `components/pen/editorForm.js` (`hasDueTime(task?.dueDate)`,
    `dueDayKey(task?.dueDate)`) and `DatePickSheet.jsx` (`dueDayKey(task.dueDate)`) pass
    the value, not the task. Correct today only because TaskContext moves timed
    UTC-midnight values off midnight on ingest; switch to `hasDueTime(task)` / `dueDayKey(task)`.
  - `utils/quickAdd.describeParse` still says Private is "hidden on a desktop".
  - *Dead code left by the Phase 4 cleanup (unreachable, with some tests):*
    `services/templateService.js`; `utils/{constants,exportTasks,filterTasks,normalizeTasks,
    provenanceLine,reviewWeek,subtasks,taskAging}.js`; `theme/{colors,inks}.js`;
    `components/ThemeToggle.jsx`; `components/auth/LoginForm.jsx`; their tests (exportTasks,
    reviewWeek, subtasks, taskSort). `components/tasks/RecurringEditDialog.jsx` is live; keep it.
  - *Not covered:* TodoGeek harness scenes for login, empty/loading/error states, repeats;
    the "carried over" header highlight was not reproduced (inside focus ring added,
    unverified).
  - *Tier 7:* offline-first outbox (keyed on `clientId`; **planned 2026-11-30 in
    `DOCS/OFFLINE_PLAN.md`**, Todo + Note + GeekDay, awaiting decisions D1–D8), capture from anywhere, handwritten
    add field (the grammar and `clientId` plumbing now exist).
  - Tablet CI shard for TodoGeek is advisory (one finding: the sidebar brand link in
    landscape); drop `--tablet-advisory` when clear.

All of §1 and §2 shipped 2026-09-20/21. What is left, in the report's own
recommended order:

- ~~**§3.1 Indexes**~~ — done 2026-09-21 (`b8458bcd`), verified with explain.
  The override fetch's missing DATE bound was closed 2026-10-06 (below); the index itself is
  served by the partial unique index on `(seriesId, originalDueDate)`.
- ~~**§3.1 leftover — the unbounded override fetch**~~ — **done 2026-10-06** (`291935bc`): bounded to overrides in the view window plus each master's carry-forward date, still owner-scoped; same results.
- ~~**§3.2 Two N+1s**~~ — **done 2026-10-06** (`37d73e27`): `taskCount`/`completedCount` share one per-request aggregation (4N `countDocuments` → 1), `currentStreak` one `HabitLog.find` for all habits (N → 1). Per-request batcher in `graphql/todogeek/batch.js`, keyed on the GraphQL context so a batch never crosses users.
- ~~**§3.3 `TaskRow` is not memoised**~~ — **done 2026-10-06** (`26ce9ad5`): `memo` + stable handlers; `mapTasksState` only re-sorts a list a task actually changed in (a no-op mutation no longer re-sorts).
- **§3.5 Two doors onto the blocked state machine** — `updateTaskStatus`'s
  resolver throws a plain Error where `blockTask` throws a classified one, and
  `updateTask` accepts `status` straight through, bypassing the guard and the
  timestamp stamping. Latent; loaded for the next bulk-edit feature.
- **§3.6 Undocumented ownership exception** — push-subscription upsert matches
  on endpoint alone and re-stamps `createdBy`. Deliberate, but `CONTEXT.md`
  states the invariant with no exceptions. Needs a line in that doc.
- **§4 UX gaps — four of ten done 2026-09-21.** Shipped: one-tap move to
  tomorrow, focus-by-id, the habit delete confirm, the missing g-chords on
  Plan/Tags, and the phantom ⌘K help row.
  **Overtaken 2026-11-15:** Plan, Review, `TodoDialog` and the other retired pages and
  components were deleted in wave 1 (only Today, Upcoming, Done and Search remain), so
  the Plan/Review/`TodoDialog` gaps no longer exist. **Still open:** subtask removal is
  the one delete with no confirm (the subtask API is kept in the gateway; no screen
  uses it now); day navigation on Today is mouse-only.

**Open question for Chef:** recurring reminders fire once and then go silent
(documented in `apps/todogeek/DOCS/REMINDERS.md`, not fixed). The fix changes
what `remindedAt` MEANS and needs a decision: when a push is missed because
the app was down over its due time, should it arrive late or be skipped?

### FitnessGeek — food logging

- **Search never returns saved meals.** Describe-and-log now uses them
  (2026-09-22), but typing a meal's name in the search box still only finds
  foods. Needs UnifiedFoodSearch changes.
- **Saved meal: whose meal type?** A described saved meal takes the meal type
  from the sentence or the time of day, not the meal's own saved type. Chef's
  call which is right.
- **Saved foods without "homemade" in the name** are still only reached by the
  history lookup, which misses "2 fage yogurts" (quantity is in its key). Fixing
  that safely needs a marker on food rows saying whether a person or an
  estimate created them — a shared-schema change.
- ~~**Flaky test:** `bloodPressureEdit.test.jsx` timed out at 5 s under full-suite load~~ — **fixed 2026-10-06** (`git log --grep bloodPressureEdit`): slow, not hung — a whole-tree `getAllByRole` (~2.4 s under load) and userEvent's per-action delay. Now queried by aria-label with `userEvent.setup({ delay: null, pointerEventsCheck: 0 })`; assertions unchanged (red when the edit calls create instead of update). Test body ~1.5 s. `vitest.config.js` had already raised `testTimeout` to 15 s on 2026-09-27 (`9777e436`).

### FitnessGeek — Health Dashboard

- ~~**The sleep dashboard contradicts the watch.**~~ — **fixed 2026-09-22**
  (`bcf9a12e`, `ebef8178`, `ebbdaad5`). Garmin's stage codes were decoded
  wrong; fixing that exposed ten more bad numbers downstream, all fixed. The
  dashboard now matches Garmin's own summary to the minute on every night
  checked. Full account in
  [`ARCHIVE/FITNESSGEEK_HEALTH_DASHBOARD_FINDINGS.md`](./ARCHIVE/FITNESSGEEK_HEALTH_DASHBOARD_FINDINGS.md).
- **Still open from that work:**
  - A real nocturnal HR dip — sleeping HR against waking-hours HR from
    `HeartRateIntraday`. The old one compared a stage against a time of night
    and is null until this exists.
  - The sleep query window is UTC midnight-to-midnight. Fine for US Central
    sleepers after 7 PM local; splits the night for anyone earlier or further
    east. The function's own comment says it should widen and doesn't.
  - Meal Impact and Recovery Coach not examined beyond shared fields.
  - No mobile-harness scene for the Health Dashboard.

- **Eighteen mobile-harness scenes, 144 violations — still held.** Branch
  `fitnessgeek-review-fixes` (commit `e9a14922`), unmerged on purpose. Covers nine FitnessGeek
  screens the gate had never seen. Violations are real, deterministic across builds, identical
  in both themes — mostly text under the 12px floor (the Reports macro spine is 9px) plus four
  tap targets under 44px. Merging turns CI red. Fixing means changing type sizes on the
  densest chart screens: **Chef's design call, not a mechanical edit.**

### NoteGeek

- **2026-11-15 review, wave 1 built and deployed 2026-11-15** (gateway first;
  first boot rebuilds the text index and re-embeds the library once). Plan and per-item
  status: `DOCS/NOTEGEEK_TODOGEEK_REVIEW_2026-11.md` (Status section; device checklist at
  its end). Cross-app context: `DOCS/SUITE_REVIEW_2026-11.md`,
  `DOCS/SUITE_FORM_FACTOR_PLAN_2026-11.md`. **Still open after wave 1:**
  - *Not started:* Tier 3 phone friction 3.2-3.4 and 3.6-3.12 (Back from share, tappable
    checklists, new-note focus, scroll/filter memory, version history on phone, dialogs,
    ~~code-editor keyboard, mind map~~ (editors removed 2026-11-25), review dialogs, `[[` picker); Tier 4 layout 4.4-4.12
    and the NoteGeek half of 4.3; 5.11 lazy routes; most Tier 6 NoteGeek polish; Tier 7.
  - *Sketch:* banded reading of long sketches (needs a gateway change: several images per
    call; today it only warns "page too long to read well"); chrome above the canvas still
    takes ~35 % of a phone screen; ~~lasso~~ (built 2026-12-02, NoteGeek CONTEXT §28; not yet on
    a device), scribble-to-erase, pages, pressure toggle;
    ~~search-hit location~~ (built 2026-11-26, HANDWRITING.md §5; not yet on a device);
    typo matching in search (5.4).
  - *Harness:* NoteGeek fixtures lack stubs for `SketchTranscript` and
    `SaveSketchTranscriptEdit`; scenes `10-editor-sketch` and `03q-sketch-paper-dark` need a
    re-run and re-look; the fresh-build NoteGeek run was pending when this was written;
    2,076 tablet-landscape tap-target findings per scheme (the desktop layout under a
    finger; portrait 46, editor scenes only); the two tablet CI shards are advisory.
  - *Suite:* GameGeek's `MediaViewer` and FitnessGeek's ServingSheet/FixSheet keep their own
    `useBackToClose`; fold them onto `@geeksuite/ui`'s. Apps are not yet on `useFormFactor`.
  - *Next push:* triage `goingOverFitnessGlance` ("leaves a longer window inclusive at
    both ends": the 30-day window spans the 1 Nov clock change); look at the FitnessGeek
    backend CI job that failed on `0ad31621`; push the five NoteGeek phone layout fixes
    and the updated harness fixtures (local).
  - ~~Sketch bar on phones narrower than ~388 px scrolls sideways.~~ **Done 2026-11-15:**
    the tight bar (Paper and Fullscreen in More).
  - **BookGeek comics (2026-11-15), still open:** nginx caps a BookGeek upload at
    120 MB (`clintgeek.com_bookGeek.conf`, two places) while the API now takes 1 GB — a
    large manga volume will get a 413 until that is raised (Chef's call, nginx is not in
    the repo); no cover or metadata read out of an archive. An in-app comic reader and
    comics in Kindle/baskets are **not wanted** (Chef, 2026-11-15) — don't propose them.
  - **BookGeek: deleting a book leaves its `bookreadings` rows behind** (found clearing
    Death Note 2026-11-15; one orphan removed by hand). The delete should remove them.
  - New NoteGeek queries (`notesPage`, `deletedNotes`) answer empty to a signed-out
    caller, like the older ones — covered by the gateway auth fix in the suite review.
  - Sidebar tag counts still use `notes { id tags }` with no limit; fine while `notes` is
    unlimited by default.

- ~~**No undo for anything.**~~ — **done 2026-09-21.** Every note now carries
  version history (50 per note), and Compose, plain edits and restores are all
  labelled and reversible. This is also what makes Compose's `Replace this
  note` defensible.

- **The other in-gateway AI features still name no `need`.** Compose's
  2026-09-22 failure was routing: an in-process feature could not say what it
  needed, so synthesis went to a 7B row. `runFeatureCore` accepts `need:` now
  and Compose asks for `prose:deep` — but **suggest, review draft, quick-add,
  what-next and brief all still ask for nothing** and take whatever rotation
  offers. Each is a one-line change; the work is deciding the right need per
  feature, not making it. Worth a sweep, and the first place to look when one
  of them gives a poor answer.

- **Compose follow-ups** (shipped 2026-09-21, worth watching):
  - Compose is available on Typed (markdown) notes. Handwritten notes have no
    plain text to read, so the button is hidden there rather than failing at the
    model. (Code, rich text and mind map notes no longer exist in the client, 2026-11-25.)
  - The incremental workflow — paste scraps into a composed note, compose
    again, replace — has no affordance of its own yet. It works; it just
    isn't signposted. Worth watching whether that needs a "compose in" gesture
    or whether pasting-then-composing reads naturally enough.
  - `MAX_COMPOSE_CHARS` is 96k with 8 batches. No user has hit it yet; if one
    does, the cap is the thing to raise, not the batch size.

- ~~**Tidy's premise needs a decision.**~~ — **decided 2026-09-22: removed.**
  Chef's verdict was "Compose is what I wanted when I asked for tidy." The
  feature, its mutation, its type and its tests are gone; the reasoning behind
  its guards survives in `compose.js`'s header, and `git log -- apps/basegeek/
  packages/api/src/graphql/notegeek/tidy.js` has the code if a formatter is
  ever wanted again.

  What is genuinely lost: "keep my exact words, just fix the markdown."
  Compose rewrites. If that turns out to be missed, the thing to build is a
  formatter that shows a diff and asks — which is what Tidy should have been.

- **`remark-breaks`?** GFM was added 2026-09-21 so pipe tables render. TodoGeek
  and StoryGeek also pin `remark-breaks`, which turns a single newline into a
  line break. Deliberately NOT added: it changes how every existing note
  renders, which is more than the reported bug asked for. Chef's call.



- **aiGeek capability routing** — the live work stream lives in
  [`DOCS/AIGEEK_CAPABILITY_ROUTING.md`](./AIGEEK_CAPABILITY_ROUTING.md). Stages 1–3 shipped
  2026-09-15/16: cause-based retirement, `need:`-based resolution, measured latency, and the
  golden set (model quality is measured now rather than inferred from model names). §7 records
  what the live run corrected. **Remaining:** §3.4 app configs storing needs rather than models,
  and §3.5 retiring the name-matching in `aiModelCapabilitiesService` — now unblocked, since the
  golden set supplies the real data it was standing in for.
- **FitnessGeek describe-and-log** — shipped and verified end to end 2026-09-16; see
  [`apps/fitnessgeek/DOCS/THE_DESCRIBE_AND_LOG_PLAN.md`](../apps/fitnessgeek/DOCS/THE_DESCRIBE_AND_LOG_PLAN.md).
  Remaining there: the search ranker's `chosenForQuery` pin is still unwired (the describe path
  has its own history reuse, so this only sharpens the fallback).

- ~~**NoteGeek `getTagHierarchy` Intermittent 500**~~ — **obsolete, checked 2026-11-15:** no `getTagHierarchy` exists anywhere in the tree any more, and the test file named below is gone too (NoteGeek's notes moved to the gateway). Was:
  - `GET /api/notes/tags` sets `children: null` for a shallow tag (`work`) and then indexes into it when a deeper tag (`work/project1`) arrives later. Mongo return order is non-deterministic.
  - Fix: Build the hierarchy tree with `children: {}` consistently, or sort tags by depth before building tree.
  - Test currently skipped: `apps/notegeek/backend/__tests__/controllers/notes.test.js`.

---

## 6. Tests & Observability

- **Backups: off-site copy of GeekSuite** (found 2026-09-25, with the backup build — see [`DOCS/BACKUP_AND_RESTORE.md`](BACKUP_AND_RESTORE.md)).
  - What exists: nightly verified, encrypted sets go to `/mnt/Media/Projects/GeekSuite-backups`. Duplicati carries them to int_backup (sdc), ext_backup (sdf) and the Network share.
  - The gap: the Network job is the only copy outside this building, and it has been broken since 2026-05-13 (stale bind mount; the doc's "Fix now" #1). GoogleDrive doesn't include `/projects/` at all.
  - Cheapest fix: add `/projects/GeekSuite-backups/` to the GoogleDrive job ("Fix now" #4).
  - If we want an independent path, not built: `rclone copy` of `sets/` to B2 or similar after `backup.sh`, the way RallyCenter's `RCLONE_REMOTE` hook works. The sets are already age-encrypted, so the remote never sees plaintext.
- **Backups: free `/mnt/ext_backup`** (sdf, 458 GB, 99% full on 2026-09-25).
  - The Ext Duplicati job still succeeds, with warnings, but is one large night from failing.
  - Options: Smart retention + Compact on the Ext job, or a bigger disk. `check-duplicati.sh` warns at ≥90% every night.
- **Backups: exclude raw datastore files from Duplicati once dumps have proven themselves** (a few weeks of green `verify-latest.sh`).
  - `apps/basegeek/data/{mongodb,postgres,influxdb}` are copied live, so they can be torn (FileLocked warnings). The dumps are the restorable copy.
- **Backups: `/mnt/network_backup` boot race.**
  - The fstab line has no `_netdev`/`nofail`, and the Duplicati bind mount has no `propagation: rslave`. A late CIFS mount is therefore invisible to the container until it restarts.

- **Input Validation (Zod)**:
  - Migrate remaining ad-hoc `if (!field)` route checks to Zod schemas.
  - Priority: FlockGeek REST routes (if retained per Q22) and NoteGeek gateway resolvers.
- **Red in CI: FitnessGeek `53d-weight-tooltip` (and once `53e-bodycomp-tooltip`), phone** (found 2026-11-14; parked by Chef).
  - CI says "tooltip leaves the chart: tip 266-435 chart 17-373" in both modes, on two runs (`5da487b2`, `5b79d3e1`). Last green FitnessGeek run was `f4404367` (2026-11-07), and no FitnessGeek code changed since.
  - Passes locally with `FG_SCENES='^53d'`, also with `TZ=UTC` and `HARNESS_CPU_THROTTLE=4`. CI saves no screenshot for a scene that throws.
  - Suspect the date: the fixture weights are placed relative to today, so the tapped slice moves, and `tooltipShift` (chartTips.js) chooses its side from `slice.x` while nivo flips on the pointer's side. Release images still ship (release ignores this job).
- **Flaky in CI: FitnessGeek `bodyCompFolderImportService.test.js`** — "a folder whose user
  re-registered imports for the NEW id once the cache expires" (seen 2026-11-14 on
  `1cf41696`; passed on rerun and in the two runs before it).
  - It polls a file watcher with a wall-clock deadline (`waitFor`, "timed out waiting"), so
    a slow runner loses the race.
  - If it recurs: lengthen the deadline or drive the cache expiry with an injected clock.
- **Mobile Harness CI Coverage**:
  - Add remaining edge scenes and modal interaction sequences to `tools/mobile-harness`.
- ~~**Flaky: `aiFreeTierRouting > "resets the counters in the mirror and in Mongo"`**~~ —
  **fixed 2026-09-16** (`84459025`). Worth keeping the shape in mind, because it was six sites
  across two files and only one of them ever went red: several paths book their bookkeeping
  fire-and-forget on purpose (`markFreeTierSuccess`, `recordStickyPick`, `updateStats`), and the
  tests bridged that with `await new Promise(r => setImmediate(r))` — one macrotask tick, which is
  a guess about how long a Mongo round-trip takes. It held when a file ran alone and lost under a
  full 91-suite run. `src/__tests__/eventually.js` polls for the condition instead; `settle()` is
  for the absence assertions, where polling proves nothing.
  **If you add a test that asserts on a detached write, use those two.**

---

## 7. Nice-to-Haves & Backlog Cleanups

- ~~**Dead Frontend Components Sweep**~~ — **done.** All five named files were already gone when checked 2026-09-16.
- ~~**BaseGeek Stale AI Model Defaults**~~ — **done.** `gemini-1.5-*` survives only in a comment describing retired models and in test fixtures; no production default names it (checked 2026-09-16).
- **NoteGeek `formatRelativeTime` Deduplication**:
  - Extract duplicated date formatting functions across three files to `frontend/src/utils/dateUtils.js`.
- **Gateway BroadcastChannel Logout**:
  - Add `geeksuite-auth`/`LOGOUT` broadcast message to any remaining non-standard logout routes.

---

## 8. Suite Tenancy & GameGeek (plans written 2026-09-24)

- **Suite households** — same item as §2's "Suite-wide households / multi-tenancy". `DOCS/SUITE_HOUSEHOLDS_PLAN.md`. Proposal, not started. The
  suite-wide multi-tenancy model (a `households` collection in `userGeek`, server-side
  `requireHousehold(user)` resolution, expiring single-use invites). BookGeek and GameGeek
  both need this before a third user can safely exist; FitnessGeek's app-local household
  becomes a thin layer over it. See that doc's phased rollout (H0–H4).
- ~~**Registration gate**~~ — **shipped 2026-09-25** (`REGISTRATION_MODE`, default closed; see §2). This entry said "awaiting Chef's call" until 2026-10-06.
- ~~**BookGeek prep**~~ — **done 2026-09-25/26** as `DOCS/BOOKGEEK_CLEANUP_PLAN.md` Phases A–C (the prep plan is in `DOCS/ARCHIVE/BOOKGEEK_PREP_PLAN.md`). Was: Proposal, not started. The deletion pass
  (dead REST CRUD in `apps/bookgeek/api/src/server.js`, dead models, stale `CONTEXT.md`) plus
  the `@geeksuite/collection` extraction. Sequencing updated 2026-09-24: GameGeek is shipping
  tonight with its own local copies of BookGeek-modelled components, so the extraction now
  consolidates **both** apps onto the shared package in one pass rather than BookGeek alone.
- **GameGeek phases G2–G6** — `DOCS/GameGeekPlan.md` §11. Proposal, not started beyond
  G0/G1-ish work happening now. G2 (`GamePlayer` split, sessions, playthroughs, Journal), G3
  (Steam + CSV imports), G4 (Tonight + Stats + Glance), G5 (free-walk AI, golden-set entries),
  G6 (backlog goal, wishlist, loans, scan-to-add, MCP tools). Each phase's done-when is in the
  plan's table; G5 is explicitly cuttable if rules-based Tonight feels good without it.
- ~~**GameGeek storefront file importer**~~ — **superseded 2026-09-25**: Chef's call is Playnite-only imports (no per-store importers; Steam/IGDB/RAWG are metadata only). `DOCS/ARCHIVE/GAMEGEEK_STOREFRONT_IMPORTS.md` stays as research.

## 9. From the memory audit, 2026-09-24

Found while cross-checking session memory against `DOCS/*.md` — genuinely open items with no
existing doc home, not just history:

- **Container DNS / Tailscale landmine has no durable fix yet.** Docker's embedded resolver
  snapshots the host's DNS upstream at container start; it broke twice (2026-09-11 when
  Tailscale was removed, causing `/api/me` 503s across the fleet; 2026-09-17 when Watchtower
  itself held a stale Tailscale DNS entry and silently deployed nothing suite-wide,
  `updated=0 failed=0` looking healthy). Both times were fixed with a manual `docker restart`.
  The durable fix — `dns:` in every compose file, or `"dns"` in `/etc/docker/daemon.json`
  (the latter needs a whole-box daemon restart, Chef's call) — has not been applied. Not
  currently in `DOCS/RUNBOOK.md`'s landmine tables; worth adding there when the durable fix
  lands, or sooner so the next occurrence is faster to diagnose.
- **basegeek's nginx `client_max_body_size` fix ~~has no doc home~~ (documented in RUNBOOK §10, 2026-10-06), and its own "tidier fix" is
  still undone.** `clintgeek.com_baseGeek.conf` had no `client_max_body_size`, so nginx's 1 MB
  default 413'd any AI call carrying an image before basegeek's own 8 MB guard was ever
  reached — surfaced as a useless "assistant isn't available" in FitnessGeek. Fixed 2026-09-17
  by adding `client_max_body_size 12m;`. Nginx config lives at `/mnt/Media/Docker/nginx` and is
  **not in this repo**, so nothing in git records even the applied fix. The tidier fix noted at
  the time — point container-to-container AI calls (`BASEGEEK_URL`) at basegeek's internal
  address so they skip the edge proxy entirely, instead of round-tripping through nginx — is
  still not done (it needs an env change and `docker compose up -d`, not a Watchtower restart).
- **18 FitnessGeek mobile-harness scenes, 144 a11y violations, still held.** Branch
  `fitnessgeek-review-fixes` (commit `e9a14922`), deliberately unmerged — merging turns CI red.
  Violations are real and deterministic across three builds in both themes: mostly text under
  the 12px floor (the Reports macro spine is 9px) plus four tap targets under 44px. Fixing
  means changing type sizes on the densest chart screens — **Chef's design call, not a
  mechanical edit.** (Separately, BP's `measured_at` backfill this branch also covers already
  shipped 2026-09-20 on `main`, `57fcfe9c` — only the harness scenes remain held.)


## 10. Wave 2 leftovers (2026-11-16)

- **Adopt the shared pieces:** rail in NoteGeek, TodoGeek, ThingGeek, BookGeek, FitnessGeek,
  GameGeek; two-pane in NoteGeek, TodoGeek, ThingGeek; `useUnsavedGuard` on ThingGeek Edit/Attic,
  FitnessGeek recipe/food/meal, StoryGeek composer; `useRefetchOnResume` in FitnessGeek (Home's
  full load and `useMedsToday.reload`), NewsGeek, StartGeek; `GeekLoadError` in FlockGeek,
  StartGeek, NewsGeek. Fix order: `ARCHIVE/TABLET_BASELINE_2026-11.md` § Fix first.
- **Tablet baseline, untriaged FitnessGeek scene errors at tablet size:** `63b-meds-add-simple-filled`
  portrait "missing: Save in the footer" (may be an unreachable button), `07u-reports-body`
  tablet-dark, `45a` toast over the ribbon in landscape, one contrast hit on `60b`.
- **Trust passes:** done in wave 3 (see §11 for what they left).
- **`requireUser` shape** not yet applied to the thinggeek, fitnessgeek and other modules.
- fitnessgeek `reportWindow`'s fallback still uses the UTC day; use `shared/householdToday.js`
  (`glanceAsk` done in wave 3).
- **ThingGeek:** photos lost on an Android tab kill (IndexedDB, M); `clientId` de-duplication
  for Add and Walk creates; unique `{householdId, sha256}` index needs a duplicate check first.
- **FitnessGeek:** finding 6 (two back stacks in the add flow) needs a device.
- **BookGeek:** a Calibre rescan or Goodreads import that matches a book in the trash creates a
  new copy; `booksLike` can seed from a trashed book's reading; orphan sweep
  (`apps/bookgeek/api/scripts/sweep-orphan-readings.mjs`) written, **not run** — dump first;
  30-day retention is defined twice (gateway resolvers and `bookTrash.js`).
- **Still Chef's:** `$unset` of BookGeek's legacy reader fields; Phase 6 device sessions.

## 11. Wave 3 leftovers (2026-11-16)

- Two panes on the desktop: turned on 2026-11-16 (Chef: "we need that desktop too"; the sidebar stays).
- **Tablet scope narrowed (Chef, 2026-11-17):** only NoteGeek and TodoGeek are heavily
  optimised for the tablet. The rest are desktop apps with mobile views; a tablet gets a
  sensible middle ground at most, and no desktop layout changes for its sake. So: **no**
  rail + columns for BookGeek, GameGeek or FitnessGeek, **no** two panes for ThingGeek
  (its touch-only rail, 2026-11-17, is the middle ground). What remains is a check per app
  that nothing is broken or too small for a finger on the tablet contexts.
- **packages/ui:** `GeekToastProvider`'s bottom clearance is overridden by MUI above 600 px;
  fix there, then remove TodoGeek's `TOAST_SX` / `useDockClearanceVar`. Optional:
  `geekMedia.phone`; a hooks subpath export (StartGeek imports hooks by file path).
- **NoteGeek:** a long title is clipped on a tablet (single-line field). Sketches in
  landscape open in the note pane (~800 px), not full width.
- **GameGeek:** restore is not transactional; a game hidden in Playnite is removed with no
  snapshot to restore from.
- **StartGeek:** note capture has no idempotency key (todo capture does).
- **StoryGeek:** `startStory` is not idempotent; transcript storage (plan only; the
  checkpoint cap is Chef's call).
- **FlockGeek:** the egg log is still read unbounded.
- **Still open from §10:** `useUnsavedGuard` on ThingGeek Edit/Attic and FitnessGeek
  recipe/food/meal; `useRefetchOnResume` in FitnessGeek; the FitnessGeek tablet scene errors;
  state scenes (empty / loading / error / offline).

## 12. BookGeek comics folder leftovers (2026-11-16)

- Recently deleted says "gone for good <date>" for a Tankarr volume that is held; it should
  say it stays until Tankarr removes the file. Hide "Also delete its files" for these.
- The purge sweep re-examines held rows every pass; more than 200 of them would starve its window.
- A person removing a scanned cover is not remembered (the scan can put it back).
- Unconfirmed about Tankarr: the API-key header name, how a comic `content_kind` is spelled
  (only `manga` seen), that the artwork route returns image bytes.
- The Tankarr series id is not stored (needs a schema field); matching is by title.
- Enrich on a Tankarr volume runs `ebook-meta` on the file (read-only, but it opens it).

---

## 13. Left from the UX review build (2026-11-19)

From `ARCHIVE/SUITE_UX_REVIEW_2026-11.md`; the overnight build did the rest (work log, 2026-11-18 → 19).

### Chef's decisions
- **FlockGeek identity** — "Field Ledger" exists only in a theme comment; name it or pick another before any restyle. Is a bird known by name or by tag (which leads the row)?
- **TodoGeek** — Phase 2 (make a task repeat after adding it; per-task reminders); may the add box appear outside Today; may the date numeral shrink on the phone (Today still shows ~3.5 rows); which states earn red; how Done is drawn.
- **GameGeek** — is Couch co-op a status or a list; is per-game Progress used at all.
- **StoryGeek** — which "new tale" form survives; which column gives way on desktop; may play hide the shell top bar on the phone.
- **NoteGeek** — ~~bring the lasso to NoteGeek~~ (built 2026-12-02: circle to make a TodoGeek task, NoteGeek CONTEXT §28; still to decide once it has been used on the tablet: whether the page should pan under the lasso, and whether the two copies of the lasso layer, here and in GeekDay, become one); per-user choice of what New offers, for a second (student) user; viewer versus editor (the one-surface bet); ~~the word for a text note~~ (settled 2026-11-25: Typed); pen palette; ~~mind-map chrome~~ (mind map removed 2026-11-25).
- **FitnessGeek** — Weight page restructure (today's reading is five screens down; "behind" said four times); three things called "Your goal"; Food log opening on the add box; Medications' two forms.
- **ThingGeek** — may the Where level header and its murals shrink on the phone.
- **BookGeek** — is "owned" worth a tick on every card; Unread versus Want to read wording.
- **BaseGeek** — open registration on the sign-on page; role changes and password resets in UserGeek.
- **StartGeek** — clock and weather fill the phone's first screen; which apps the launcher shows.

### Needs the gateway (deploy the gateway first)
- ~~**NoteGeek list previews** run the heading into the body~~ — **done 2026-11-25** (built, deploys with the gateway): `previewFor` in `noteDerived.js` drops a leading heading that repeats the title and joins other headings with " — "; `DERIVED_VERSION` is 3 and the rebuild runs at gateway boot.
- **FlockGeek delete → Undo** needs a `restoreFlockEntity` (clear `deletedAt`).
- **NewsGeek** — a hidden-story count for Today under Free to read.

### Shared-component candidates (raised by the builders; none built except the two noted)
- ~~**`GeekSheet` re-mounts its children when it crosses `md`**~~ — **done 2026-11-25** (built): children render once through a portal into a stable host, so a rotation keeps typing, focus and scroll. Open: GameGeek's workaround (its notes lifted out of the way) can now be removed.
- `GeekSheet` close button sits below a short header and overlaps the body (NoteGeek worked around it per sheet).
- `createGeekSuiteTheme` sets the text-field radius with a two-class selector, so an app override on `MuiOutlinedInput` loses (NewsGeek worked around it).
- A visually-hidden helper: two builders wrote `width: 1` in `sx` (= 100%) in one night.
- `GeekFab`: keep the label at `xs`, and let `useGeekPrimaryAction` pass one; reserve FAB clearance in the frame.
- Short date formatter ("18 Nov" / "18 Nov 2024"), copied in FlockGeek and BaseGeek.
- Undoable-action helper (NoteGeek, BookGeek, GameGeek each hand-roll Undo); a confirm-delete helper (FlockGeek).
- Share-or-copy helper (NewsGeek); elapsed clock for long AI waits (StoryGeek); "this one or every one" save choice (TodoGeek); switch row with help text; page-title lending for `GeekTopBar` (ThingGeek); a save-bar footer slot for `GeekDialog`.
- `LoginSplash`: let an app set the wordmark font and tagline colour. Login pages still have no harness scene (needs a signed-out fixture).
- `StatNumber`'s `parseFloat` bug ("6h 52m" → "6") may exist in other apps' copies.
- A non-MUI live-region toast (StartGeek has its own).

### Smaller leftovers
- StartGeek: Undo/Open on a successful capture needs a delete-task path; search results still open in a new tab on a phone.
- FlockGeek: move the per-page "Add X" into the FAB; bird age on the row.
- ThingGeek: Type editor still stock; warning lights as tap targets.
- NoteGeek: model id is tooltip-only, so invisible on touch; a Settings details line if wanted.
- GameGeek: remove the `GeekSheet` remount workaround (notes lifted out of the way); a sheet no longer loses its children across `md` (2026-11-25).
- GameGeek: the header comment in `frontend/src/utils/installDecision.js` is stale (the import no longer flags games); the "how did it end?" banner is legacy for games flagged before 2026-10-09.
- BaseGeek: no show-password control on the login.


---

## 14. Left from the code-quality sweep (2026-11-20)

### Device checks
- BookGeek: reopen a book with a non-100% font size (does it land on the same page?); iOS middle tap toggling the reader chrome; reader offline keeps Close and the error.
- NoteGeek: keyboard up, save failing — the docked "not saved" icon appears when the head pans off screen.
- ThingGeek: Edit's Save bar above the keyboard on Android and iOS.
- StartGeek: no chips over the modules on load (Android); Go on a result stays in the app; tick then quick Undo.
- FlockGeek: focus ring on the page title / Today line after a delete or a harvest.

### Shared packages (not started)
- ~~`GeekSheet` re-mounts its children when the width crosses `md`~~ done 2026-11-25 (see §13); GameGeek's workaround can now be removed.
- One `visuallyHidden` style in `@geeksuite/ui` (four app copies; `width: 1` bug came from this).
- `useUndoToast` / `UndoButton` (NoteGeek, FitnessGeek, ThingGeek hand-roll it).
- `GeekToastProvider`: ~~`actionDuration` should be `Math.max(duration, 8000)`~~ done 2026-11-25; still no hover/focus pause.
- `GeekSearchField` clear button with focus return (six apps hand-roll one).
- `GeekFab` option to keep its label at `xs` (FlockGeek reaches into its markup).
- `@geeksuite/collection`: style hooks for pills, chips and facet headings (BookGeek skins by aria-label and DOM shape); the Filters sheet's "active first / hide dead options".
- `@geeksuite/task-grammar`: an undated repeat anchors DTSTART on the real clock, not the `now` passed in.

### Needs the gateway or a backend
- NewsGeek: preview of an off source's stories (`newsArticles` argument that skips the reader's filters).
- StoryGeek backend: `/back` prefix strip is case-sensitive (`/Back gate` matches nothing).

### Chef's call
- NewsGeek: hide the section chips on Everything's section tabs too?

### Small
- StoryGeek: the `xl` worded EPUB/Bookify buttons still drop keyboard focus while exporting.
- FitnessGeek: a goal box that opens empty because the goal is already reached leaves the stale goal stored.
- StartGeek: Chips, TaskRow, Toast and `openUrl` wiring have no component tests (logic only).
