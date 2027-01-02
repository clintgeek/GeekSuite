# FitnessGeek — Project Context

How this app is actually built, run and deployed. Paths, ports and commands
here override any reasonable-looking default.

**2027-01-02 (second wave, after the review shipped):**

- **Deployed 2027-01-02:** the first wave is live. `INFLUX_OWNER_USER_ID` is set on the server and
  `JWT_SECRET` / `JWT_REFRESH_SECRET` are gone from FitnessGeek's `.env.production`. Watchtower polls every
  5 minutes and recreates the gateway and apps together at the end of one sweep, not gateway-first: an app
  query that selects a NEW gateway field must be pushed after the gateway's own push has gone live.
- **Uploads refuse bracketed field names** (`fieldNestingDepth: 0`, `fieldArrayIndexLimit: 0` on all three
  multer handlers, multer 2.x). A field named `a[500000000]` on the signed-out share route used to freeze
  the process. A new upload field must be a plain word.
- **Dependencies:** mongoose 8.24.15 runs on the mongodb 6.22 driver through an override in
  `pnpm-workspace.yaml` (mongoose declares `~6.20.0`); drop the override when mongoose 8 allows 6.22.
  Left for planned majors: zod 4, react-router 7, mongodb driver 7 (its open advisory needs
  `mongodb+srv://`, which nothing here uses). `@nivo/line` imports `lodash` without declaring it and
  resolves it through pnpm's hoisting; after an incremental install a missing hoisted link shows up as
  "failed to resolve lodash/uniqueId.js" in `vite build`: a clean install fixes it.
- **An entry a person edited to 0 calories counts as 0** in the day's total (`estimated: false` makes the
  stored zeros its numbers). All-zero entries without that flag still fall back to the catalog.
- **A food with no calories on file** (`calories_per_serving == null`) says "calories not listed" and the
  serving sheet asks for the number; it is never logged as 0 by a tap.
- **The search box and the describe box share one splitter** (`mealDescriptionParser.js` exports it;
  the two files import each other, function-level only).
- **The weight card** says nothing about pace until one is measured and never says how late a goal is.
- **Every AI note carries one voice instruction** (`INSIGHT_VOICE` in the gateway's `insightsAI.js`, added by
  `withVoice` inside `runInsight`): plain words, never grading her day, no "over". A new insight gets it
  for free; do not write a prompt that argues with it.
- **Polish pass, from the harness screenshots:** a just-added food's calories sit under its name; the
  protein target's source is a line under its bar; the Trends date range sits under "Each day" on a phone;
  Save keeps a medication reason typed without Add. To look at screens side by side, paste harness
  screenshots into one image with PIL (no ImageMagick on Zephy).

**2027-01-01 (production-readiness review):** five reviews, then six fix streams. What changes how you
work on this app:

- **Release images wait for CI** (`release.yml` runs on `workflow_run`). A red suite does not ship. The
  "Protect main" ruleset no longer asks for a pull request; it only refuses force-pushes and deletion.
- **The container runs as `node`** with `mem_limit: 1g`. Compose and env changes still need
  `docker compose up -d fitnessgeek`.
- **`INFLUX_OWNER_USER_ID` gates all InfluxDB watch data.** Unset means nobody reads it, the owner included.
- **`/api/health` answers 503 when Mongo is down.** The JSON body limit is 1 MB. A request with a `# FitnessGeek — Project Context

How this app is actually built, run and deployed. Paths, ports and commands
here override any reasonable-looking default.

 key in
  its body or query is a 400. A rejected async handler answers 500; it no longer kills the process.
- **`POST /api/logs/copy` and `POST /api/foods` are deleted** (nothing called them; both leaked across
  users). Every mention of them below is history.
- **The service worker does not cache `/api/`** (`NetworkOnly`). What the app wants offline it keeps itself
  in `offline/`. A cached tick read once showed a taken medication as not taken.
- **Whose session is it?** `offline/sessionOwner.js` asks the gateway on open and on return to the app, and
  reloads if the answer is not the person the app believes is signed in. Queued food is sent only when
  `/api/me` and the gateway both name its owner. Sign-out needs the server's answer (`offline/signOut.js`).
- **Copy meal and "It was something else" carry a `clientId`** like every other food write.
- **Edits in the gateway run validators** (`runValidators: true` on the six `findOneAndUpdate` edits).
- **Garmin:** `garmin-connect` is patched (`packages/patches/`, listed in `pnpm-workspace.yaml`); gateway
  Garmin calls have a 15 s deadline; new credentials clear the stored tokens, on both writers.
- **Reminders:** a push has a 10 s timeout and a sweep a 50 s one.
- **Food numbers:** Open Food Facts servings come from one function (`readOpenFoodFactsProduct`); USDA
  energy is picked by nutrient id; a counted branded item is estimated unless the catalog serving is a
  count. The USDA dataset list must arrive with its parentheses encoded exactly once; measure from the
  production container before changing it (USDA's public DEMO_KEY answers differently from a real key).
- **Blood pressure:** a reading has no time only when `measured_at` is UTC midnight of its own `log_date`.
  Pass the row to the time helpers, not the instant.
- **Weight:** "Lately" and the forecast use the last 28 days.
- Test counts on 2027-01-01 are under "Commands". The gateway's suites share one database: run them with
  one worker.

**2026-12-31 (saved meals shared at home):** `DOCS/STATUS_2026-12.md` section 4c. Who may read and log
whose saved meals is decided in two places that must agree: `UserSettings.mealSharers` (gateway) and
`householdAccess.mealSharers` (REST backend). Reading and logging are shared, changing a meal is the
owner's alone, and a meal a person may not see must answer exactly like a missing one.

**2026-12-31 (the review from Heather's seat):** `DOCS/STATUS_2026-12.md` section 4b. The standing rule it
leaves: **the app never tells a person she is over, behind or failing.** No "over" tags, warning colours
for eating, percentages past 100, per-day grades, or "your plan needs". Say what happened and what the
target is, and stop. Blood-pressure crisis advice is the one exception and stays as it is. The entry
editor is "Change this" with Remove in sight; the AI surface is "A note on your week"; the app's
meal-for-the-hour bands (`utils/plainWords.js`) no longer match the server's.

**2026-12-31 (the second wave, second half):** the full account is `DOCS/STATUS_2026-12.md` section 4.

- **Food logging goes through `frontend/src/offline/foodQueue.js`** (`logOrKeep`), online too. Every write
  carries an id made at the tap (`clientId`, or the describe's `Idempotency-Key`). Do not add a food write
  that bypasses it. Food is queued; nothing else is.
- **One store per person on the phone:** IndexedDB `geeksuite-offline:fitnessgeek:<userId>`
  (`offline/device.js`). It holds the outbox, the add sheet's lists, and the last copy of 14 days.
- **"Could not reach the server" is decided in `offline/unreachable.js`**, not by HTTP status alone: a
  web page where data was expected counts as no signal. The worker caches JSON answers only.
- **`POST /logs/restore` accepts `remove: []`**; it also serves Undo of a removed logged meal.
- **Reminders:** Settings writes them only through `setFitnessReminders`; `public/push-sw.js` is loaded
  by `importScripts`; `AuthListener` re-saves the subscription on open; the key is the gateway's
  `pushVapidKey`.
- **The add sheet:** "Part" beside a saved meal's chip; `describeAttempts.js` holds the key of a describe
  that has not been answered, and that key is the entry's id in the queue.
- **Harness:** the app's phone store is emptied on every page load unless the scene sets
  `fg-harness-keep`. Scene ids must start with a digit some CI shard names (0-3, 4, 5, 6, 7-9).
- **After adding a workspace dependency, run `pnpm install` in the checkout you gate in.**
- The test counts of that day: frontend 197 files and 1,792 tests, backend 84 suites and 1,202 tests.
  Current counts are under "Commands".

**2026-12-30 (the second wave, first half):** the full account is `DOCS/STATUS_2026-12.md`. What changes
how you work on this app:

- **Build and test on Zephy, not on Server.** Running the suites on Server overwhelmed it. Use Node 20, as
  CI does; Node 26 fails 86 frontend tests because its built-in `localStorage` shadows jsdom's.
- **Medications are a list plus one tick per time of day on Today's meal cards** (Morning on Breakfast,
  Afternoon on Lunch, Evening on Dinner, Bedtime after Snacks). What is due in a slot is `medSlotsOn` in
  `frontend/src/utils/medSchedule.js`. The checklist card, the Meds pill, the 30-day history and the dose
  spreadsheet are gone; `medsService.getLogsRange` is unused. The medication bullet in the 2026-12-29 note
  below still describes the stored fields correctly.
- **The server has its own copy of "is it due?"** for reminders
  (`apps/basegeek/packages/api/src/graphql/fitnessgeek/medicationDue.js`). The gateway test
  `fitnessgeekMedicationDue.test.js` imports the app's `medSlotsOn` and fails when the two disagree: change
  them together, and run the gateway suite after touching `medSchedule.js`.
- **A nutrition label can be read from a photo:** `POST /api/foods/label`, `/foods/from-label`,
  `/foods/from-label/:id/logged`. Nothing is estimated and the photo is not stored. A food saved with a
  barcode is shared; an existing food with that barcode is never changed.
- **A food log can carry `client_id`** (a repeat of the same id returns the first call's rows) **and
  `meal_log_id`** (shared by the rows one logging of a saved meal made). `removeMealLog` and `moveMealLog`
  act on the group.
- **Reminders** have their own push subscriptions and settings in the gateway (`fitnessReminders`,
  `setFitnessReminders`), all off by default, and a scheduler in the basegeek process. Stored
  `notifications.*` settings default to on and must never be read as consent.
- **New versions install by themselves**, as in the rest of the suite. The "ask first" worker is gone.
- **A harness scene must not lean on what an earlier scene left** (an open disclosure, session storage).
  CI walks the scenes in shards by the first character of their id, so a scene can be first. Check a shard
  the way CI runs it: `FG_SCENES='^6' pnpm --filter @geeksuite/mobile-harness run ci -- --enforce-a11y --desktop --app fitnessgeek`.

**2026-12-29 (the review wave):** the full account is `DOCS/REVIEW_2026-12.md`. What changes how
you work on this app:

- **Trends has two tabs, Food and Activity.** The Health tab, Recovery, Meals, every SpO2 surface, the
  REST routes they used (`/influx/recovery*`, sleep analysis, intraday) and `/food-search` are gone.
  `aiRecoveryService` and `sleepAnalysisService` no longer exist. `garminConnectService`,
  `healthSourceService` and `influxService` still fetch SpO2; nothing may show it.
- **One entry editor:** `EditLogDialog` (through `EntryEditor` / `useEntryEditor`). `FixSheet` is deleted.
- **A food log entry has `estimated`** (true a guess, false a person set it, absent not known). Described
  foods are stored `source: 'ai'`, not `'custom'`. A corrected shared food becomes a private version of it
  (`version_of`); the catalog row is never rewritten.
- **A day's target for one date** lives in `nutrition_goal.day_overrides`; `weekly_schedule` is the
  recurring week and nothing else. Use `targetsForDate(derived, ymd)` from `@geeksuite/utils`.
- **A removed plan is no plan:** `isPlanInForce` in `packages/utils/src/macros.js` is the one rule.
- **Medications** have `schedule_kind` (absent means every day), `schedule_days`, `stopped_on`,
  `past_schedules`, and `deleted_at` (Remove; purged a day later on the next list read). "Due today" is
  `frontend/src/utils/medSchedule.js`, on the device's calendar day.
- **REST the app still uses, added here:** `GET /logs/:id`, `POST /logs/:id/replace`, `/logs/restore`,
  `/logs/numbers-now`, `/meds/logs/range`. The old REST write paths (weight, blood pressure, goals,
  summary, meals, insights, ai, streaks) are unused and not yet removed.
- **The estimator returns fiber, sugar and sodium**; a missing one is stored null, never 0.
- **Shared gateway files were edited by two agents at once in this wave** and split by hand at commit
  time. If you fan out again, give each agent its own files or its own worktree.

**2026-10-16 (CalorieNinjas removed):** CalorieNinjas became API Ninjas, and the old
`api.calorieninjas.com` rejected every key. The key itself still works at
`api.api-ninjas.com`, but on the free tier `calories` and `protein_g` come back as
"premium only" strings, which is useless to a calorie tracker. Chef: "Well fuck them then." The
source is gone: service, fetch leg, breaker. Food search is local + FatSecret + USDA/OFF
(+ AI). Foods already saved with `source: 'calorieninjas'` stay, and still rank and label as
"Estimate". `CALORIENINJAS_API_KEY` in `.env.production` is now unread.

**2026-09-15 (landmine — a Watchtower deploy does NOT pick up `.env.production` edits):**
`docker-compose.yml` loads runtime env with `env_file: .env.production`, and compose resolves
that at **container-create** time, baking the values into the container. Watchtower pulls a new
image and RECREATES the container with the env it already had — so a new variable added to
`.env.production` is on disk, in the file compose names, and still absent from
`printenv` inside the running container.

Observed with `DISH_ESTIMATE_*` / `DISH_JUDGE_*` on 2026-09-15: added to both `.env` and
`.env.production`, pushed, Watchtower deployed the new image, and the vars were nowhere in the
container. Nothing errored — the code simply read `undefined` and used its defaults, which is
the worst shape of failure because it looks like it worked.

The fix, from the app directory:

```
docker compose up -d fitnessgeek
```

That re-reads `env_file`. It is safe with respect to the RepoDigest landmine (CICD.md) because
it uses the image Watchtower already pulled from the registry, which carries its digest — the
digest problem only comes from a LOCAL `build.sh` image.

**Rule of thumb:** a code-only change deploys fine on a push. A change that adds or edits an
environment variable needs `docker compose up -d <app>` afterwards, or the variable silently
does not exist.

**2026-09-14 (food search rebuild):** food search was rebuilt end to end — see
`DOCS/THE_FOOD_SEARCH_PLAN.md` for the full diagnosis and plan. What is true now:

- **A query is ONE DISH until the text separates it.** `services/foodQueryParser.js` is the
  deterministic front door: it strips a leading quantity (`4`) and provenance words
  (`homemade`, `leftover`) into metadata, splits ONLY on separators the person actually typed
  (`,` `and` `with` `+` `w/`), and never splits a fragment whose head noun names a dish
  (`peanut butter and jelly sandwich`). No model is involved in any of that.
  Before this, `aiFoodService.buildClassificationPrompt` opened with "CRITICAL: Extract EVERY
  distinct food item mentioned. Split on 'and', commas, or implicit separators", so
  `4 chocolate chip pancakes homemade` classified as `chocolate chip` ×4 + `pancakes` +
  an invented `pancake mix` — three ingredient searches for a query naming one food, which is
  why that search returned chocolate chips and no pancakes.
- **The classifier is now a fallback, and it is fenced.** It is consulted only after the
  whole-phrase search fails `foodRanker.isConfidentMatch` — a STRUCTURAL test (the winner
  names the dish's head noun, covers ≥50% of the query tokens, and has calories), not a score
  threshold. A points floor was tried first and was wrong: USDA answers "chocolate chip
  pancakes" with "Pancakes, chocolate", plainly the right food, which scores only ~213 because
  it drops a word — under any floor calibrated on a full-token match, and so it would have
  been sent off to be decomposed into chocolate chips. Every item the classifier proposes
  must pass `itemIsGroundedInQuery` — built from words the person actually typed. An
  ungrounded item (`pancake mix`) is dropped with a `logger.warn` and never searched.
  Decomposed results carry `decomposedFrom` so the UI can say what happened.
- **One ranker, on every path.** `services/foodRanker.js` replaced `basicLexicalSort`,
  `scoreRelevance` and the prepend-preferences trick — and replaced NO ranking at all on the
  commonest path (any query ≤3 words skipped both AI gates, and `searchAPIs` returned results
  in source-arrival order). It scores name match, penalises words the name ADDS that the query
  never said, sinks a dish result missing its head noun, and folds in favourites / recents /
  custom foods as SIGNALS rather than queue-jumpers. What you chose for this exact query last
  time is pinned first.
- **`GET /api/foods/suggest?q=`** is the typeahead: local catalog only, no external API, no
  model, ownership-scoped, served off the `{name, brand}` text index (which existed all along
  and nothing used — `searchLocalDB` was an unanchored `$regex`, i.e. a scan). With no query
  it returns the starting shelf (favourites → recents → custom). `GET /api/foods?search=` is
  still the deep search; the frontend fires suggest at 150ms and the deep search at 400ms, and
  the deep results APPEND rather than replace.
- **USDA and OpenFoodFacts go through `foodApiService`** (Redis-cached 7 days, wrapped in the
  shared `usda`/`openfoodfacts` circuit breakers). `unifiedFoodService` used to call both
  directly over axios on the generic path — no cache, no breaker — which is most of why a
  multi-word search measured 3.5–5.4s in production. Separated fragments now fan out with
  `Promise.allSettled` instead of a sequential `for` loop.
- **`searchLocalDB` is ownership-scoped** via `foodCatalogVisibilityFilter`. It previously
  filtered on `is_deleted` alone, so another household member's private custom foods were
  reachable from search.
- **Frontend:** one box, no submit step. `components/FoodSearch/UnifiedFoodSearch.jsx` (913 →
  ~390 lines) renders rows (`FoodResultRow.jsx`), not a grid of animated cards; a tap logs one
  serving with an undo in the toast (`hooks/useFoodLogging.js` owns log + undo for both
  surfaces); `SessionRibbon.jsx` shows the running total from the second item. `/food-search`
  is a real search page instead of a CTA that opened a dialog. DELETED: `FoodSearch.jsx`
  (legacy), `AddFoodModal.jsx` (dead behind state nothing set), `StagingTray.jsx`,
  `CompositeResolver.jsx`, `FoodCard.jsx`, `QuickAddPanel.jsx`, `NaturalLanguageQuickAdd.jsx`.
- **Logging:** pino takes the object FIRST. Every structured field on the search path was
  being silently discarded (`logger.info('Food search', {...})`), which is why none of the
  above left a trace. Fixed across `unifiedFoodService.js`, `foodRoutes.js`, `aiFoodService.js`.
- **Left standing, deliberately:** the Settings toggle for natural-language quick-add
  (`ai.features.natural_language_food_logging`, `utils/quickAddPreference.js`,
  `services/quickAddService.js`) still exists but no longer drives any UI — the sentence path
  folded into the search box. Removing a settings control is Chef's call; flagged in
  `THE_FOOD_SEARCH_PLAN.md` §5.

**2026-09-05 (BURN_REVIEW #16 fix):** the household log view (`HouseholdLogView.jsx`) was dead
twice over in `frontend/src/services/apiService.js`'s `routeRequest`. Both `/logs/household` (member
list) and `/logs/household/:memberId/:date` (a member's logs) were shadowed by the earlier generic
`base.startsWith('/logs/')` branch and routed to `GetFoodLogs` instead — sending "household"/a
memberId as a `Date` scalar variable, which threw. Fixed by moving both household branches above the
generic one, and by retyping `GetHouseholdMemberLogs`'s `$date` from `Date!` to `String!` to match the
gateway's typeDefs. See `DOCS/BURN_REVIEW.md` #16 and
`frontend/src/services/__tests__/apiServiceHouseholdLogs.test.js`.

**2026-09-05 (BURN_REVIEW_2 #13 fix):** meal search was a lie all the way down — `apiService.js`'s
`base === '/meals'` branch returned `GetFitnessMeals` with no variables, dropping `?search=` before it
left the browser, and the gateway's `fitnessMeals` declared no `search` argument to receive it either,
so `UnifiedFoodSearch.jsx`, `FoodSearch.jsx` and `matcherService.js` all typed a query and got back
every saved meal. Fixed on both ends: `fitnessMeals(mealType: String, search: String)` now escapes and
matches `name` case-insensitively (same rule as `fitnessFoods`), and the router passes `search` (and
`meal_type`) through as `GetFitnessMeals` variables.

**2026-09-05 (Q67 fix):** `SaveMealDialog.jsx`'s fallback for a food-log row with no
catalog id used to send `food_item_payload` inside `MealItemInput`, a field the gateway never
declared (`food_item_id: ID!` / `servings: Float!` only) — reaching that branch would have failed
the whole save. Since `addFoodLog` always resolves a real `food_item_id` today, the dialog now
skips any such row and shows "N item(s) could not be saved to the meal — no catalog entry" instead
of sending the field. See `frontend/src/components/__tests__/SaveMealDialog.test.jsx`.

---

## Going-over 2026-09-05 — the full-tree read

*A senior-inheriting-it read of every route, resolver, service, component, test
and config in `apps/fitnessgeek/**`, after the burn. What follows is what was
wrong and what is now true.*

### Fixed — frontend

- **The Medications page was empty, and had been since `cf3254c`.**
  `medsService` unwraps the transport envelope (`unwrap()` — `list()`,
  `search()` and `getDetails()` resolve to the payload, not `{data: payload}`),
  but `pages/Medications.jsx` still read `.data` off every one of those results.
  So `setMyMeds(r.data || [])` was always `[]`, search never showed a
  candidate, strengths and suggested indications never loaded, and
  `saveMedication`'s `r.data.id` was a TypeError. The page now reads the
  unwrapped values. Pinned by `src/pages/__tests__/Medications.test.jsx`.
- **`addFitnessMedication` / `updateFitnessMedication` selected only `{ id }`,**
  so an add or edit spliced a bare `{id}` stub into the list and the row
  rendered blank until a reload. Both now select the same field list
  `GET_MEDICATIONS` does (`MEDICATION_FIELDS` in `apiService.js` — one list, not
  three copies).
- **Every barcode scan returned an arbitrary food.**
  `fitnessGeekService.getFoodByBarcode` went through the GraphQL router;
  `fitnessFoods(search: String)` has no barcode argument, so the barcode was
  dropped, the query answered with the unfiltered catalog, and BarcodeScanner
  took `[0]`. It goes to `GET /api/foods?barcode=` now — REST, which is where
  barcode belongs per "Frontend — where the writes go" below.
- **The Garmin heart-rate chart on `/blood-pressure` was permanently empty.**
  `pages/BloodPressure.jsx` fetched it with `fitnessGeekService.get(...)`, i.e.
  the GraphQL router, which has no mapping for
  `/fitness/garmin/heart-rate/:date` — every call threw "Rest proxy gap" into a
  `logger.warn`. It calls `getGarminHeartRate()` (REST) now.
- **"Export CSV" on `/reports` always failed.** `reportsService.export` went
  through the GraphQL router too; `/food-reports/export` has no mapping and
  returns `text/csv` anyway. It goes to `restClient` with
  `responseType: 'blob'`.
- **`PUT /settings/dashboard` and `/settings/ai` could never succeed.** Those
  routes take the SUB-DOCUMENT as their body, and the router handed it to the
  gateway as the whole `FitnessUserSettingsInput` — a GraphQL input-coercion
  error (`Field "show_current_weight" is not defined by type …`). The router
  nests them under `dashboard` / `ai` now. Latent today: nothing imports
  `hooks/useSettings.js`, so `SettingsContext`'s dashboard writer has no caller.
- **Blood-pressure dates rendered a day early west of UTC, with a fake time.**
  `log_date` is a calendar date at UTC midnight; `BPLogList` rendered it with a
  plain `toLocaleDateString` and printed `toLocaleTimeString` beside it — always
  7:00 PM, UTC midnight in Central. Now `displayCalendarDate`, and the time is
  gone (a "Today" marker replaces it, computed
  `utcDateString(log_date) === localDateString()`). `BPReport` had the same
  class one level up: it derived the ISO week from `getDay()`/`setDate()` —
  local accessors on a UTC-midnight value — so a Sunday reading was bucketed
  into the week before. UTC end to end now, and the reporting period prints as
  `YYYY-MM-DD` instead of a raw ISO instant. (BURN_REVIEW P2 (c).)
- **Medication "days left" ticked down at 19:00 Central.**
  `computeRemainingAndRunout` differenced a UTC-midnight `supply_start_date`
  against a raw local `new Date()`. Both sides are normalised to UTC midnight
  now, so it counts whole calendar days. (BURN_REVIEW P2 (f).)
- **"Test Connection" always said Connection Failed.** `InfluxDBSettings` read
  `response.connected`; `GET /api/influx/status` answers
  `{ userEnabled, serverConnected, error }` and never sent `connected`,
  `database` or `measurementCount`. It reads `serverConnected` now and the
  success branch no longer prints `undefined`.
- **One AI hiccup blanked the whole Reports page.** `Promise.all` over two
  report reads and two AI reads meant a provider failure rejected the batch.
  `Promise.allSettled`; the page errors only if BOTH report halves fail.

### Fixed — backend

- **`GET /api/logs/household` was shadowed by `GET /api/logs/:id`** — one path
  segment, so express matched `/:id` first and issued
  `FoodLog.findOne({_id: 'household'})`, a CastError answered as a 500. Both
  household routes now sit above `/:id`. Same shadowing class as BURN_REVIEW
  #16, one layer down.
- **`POST /api/meds/:id/logs` never checked the medication was the caller's.**
  It stamped the caller's `user_id` on the row but took `medication_id`
  straight from the URL, and `GET /logs/by-date` populates that reference — so a
  log written against a stranger's medication id handed back that stranger's
  whole medication document. The route 404s on a medication that is not yours,
  and the body now has a zod schema (a bad `date` or `time_of_day` is a 400, not
  a 500 from mongoose).
- **The app-level error handler threw inside itself.** `req.log` is attached by
  `createHttpLogger`, which is mounted AFTER `express.json()` and `cors()` — so
  a malformed JSON body (a 400 any client can produce) reached the handler with
  `req.log` undefined, and `req.log.error(...)` threw. Express then answered
  with its own HTML 500: no log line, and the `{success, error, timestamp}`
  envelope replaced by markup. It falls back to the process logger now.
  `src/utils/reqLogger.js` does the same for the eight route handlers that call
  `req.log` inside their own `catch` — a catch that throws sends no response at
  all, so the request hangs rather than answering the 500 it meant to.
- **`UserSettings.updateSettings` replaced sub-documents.** It was the one
  writer of `usersettings` still `$set`-ing whole nested objects (see "Settings
  writes are PARTIAL" below — the other two were fixed in BURN_REVIEW #5/#6).
  `updateSettings(id, {ai: {enabled: false}})` deleted `ai.features`; a partial
  `nutrition_goal` deleted bmr, tdee, weekly_schedule and keto. The dot-path
  rule now lives in `src/utils/flattenSettingsUpdate.js` and both this static
  and `PUT /api/settings` consume it. Callers: `PUT /settings/ai`,
  `PUT /settings/dashboard`, `POST /goals`.
- **`POST /api/goals` discarded every weight goal it was given.**
  `UserSettings.weight_goal` declares `startWeight` / `targetWeight` /
  `startDate` / `goalDate` — camelCase, and the two dates are `YYYY-MM-DD`
  STRINGS. The route wrote `start_weight` / `target_weight` / `start_date` /
  `goal_date` as Dates: not schema paths, so mongoose strict mode dropped all
  four, and `GET /api/goals` read them back as `undefined`. It also spread the
  existing mongoose sub-document (`{...subdoc}` copies `$__`/`_doc`, not the
  fields). Both fixed. Reachable only by direct API call today — the frontend
  routes `/goals` to the gateway.
- **`PUT /api/user/profile` answered 400 to every save.** It destructured
  `{username, email, age, height, gender}` off `req.body`, but its only caller
  (`services/userService.js`) sends `{profile: {firstName, lastName, age,
  height, gender}}` — basegeek's own shape. Every field read `undefined` and the
  route replied `NO_VALID_FIELDS`, so the Profile page's Save and
  AIGoalPlanner's profile step never worked. Both shapes are accepted now, and
  `firstName`/`lastName` are relayed instead of dropped.
- **`GET /api/meds/search` answered a different SHAPE when RxNav failed** — the
  detail route's `{ingredient, strengths, …}` object where the success path
  returns an array, so a caller that mapped over it got a TypeError. It answers
  `[]` and logs the upstream error.
- **`POST /api/logs/copy` 500'd on one orphaned log.** A source log whose
  catalog row was hard-deleted populates to `null`; reading `._id` off it threw
  mid-loop and left the rows already created behind. Orphans are skipped, and a
  source day of nothing but orphans is the same 404 an empty day gets.
- **`POST /settings/household/create|join` took their bodies raw** — a
  non-string `household_id` threw at `.toUpperCase()` and came back as a 500.
  Both are zod-validated now. `household_id` is deliberately just "a non-empty
  bounded string", not the 12-hex shape `/create` mints: tightening that would
  lock out any older code, which is a product decision, not a bug fix.
- **The dev `/graphql` proxy stripped `X-CSRF-Token`** (BURN_REVIEW P2 (n)) and
  this backend's CORS `allowedHeaders` did not list it, so a cross-origin
  preflight for any REST mutation `@geeksuite/auth` decorates would fail. Both
  fixed; the proxy forwards the header as received and never synthesizes one,
  same rule as the auth proxies.
- `PATCH /api/user/settings` no longer 500s on `healthBaselines: null`.
- **`routes/authRoutes.js`'s basegeek proxies had no axios timeout** — axios
  defaults to `0`, so a *hung* basegeek parked the handler and the browser
  until the socket died. Now bounded by `BASEGEEK_TIMEOUT_MS` (default 8000),
  the same knob `packages/user`'s `validateToken` uses; a timeout carries no
  `.response` and lands in each handler's existing 502 branch, never a 401.

### Left in place, with reasons

- **`goals_met.protein` / `.carbs` / `.fat` can never be true.**
  `evaluateDailyGoalsMet` reads `goals.protein_grams` / `carbs_grams` /
  `fat_grams` off `UserSettings.nutrition_goal`, which declares none of them.
  `POST /api/goals` used to *write* those three keys, which mongoose dropped in
  silence; that write is now gone rather than "fixed", because deciding what a
  macro goal on this document IS — a gram target, a ratio
  (`protein_g_per_lb_goal` already exists), or a read of the `nutritiongoals`
  collection — is a schema-shape decision. `DOCS/FITNESSGEEK_MODEL_CONSOLIDATION.md`
  §12 follow-up #8.
- **`DailySummary.updateFromLogs` ignores `FoodLog.nutrition`** and recomputes
  from the CURRENT catalog row, so editing a food restates every past day that
  used it, and a day recomputed from un-populated logs is all zeros. Two
  features of the same data disagreeing about which number is true; picking one
  is §12 follow-up #9, not a bug fix.
- **`FoodLog.nutrition.*` has no `min`** where `FoodItem.nutrition.*` and
  `DailySummary.totals.*` both floor at 0 — a schema-shape change on a shared
  module both apps consume. §12 follow-up #13.
- **SUPERSEDED 2026-11-27:** the scanner no longer loads anything from a CDN. It uses the native
  `BarcodeDetector` where there is one and otherwise `zxing-wasm` (3.1.6), bundled, lazy and precached;
  see `components/BarcodeScanner/` and ONE_APP_PLAN.md. Every ZXing/unpkg note below is history.
- **`BarcodeScanner` loads ZXing from unpkg at scan time** (`<script
  src="https://unpkg.com/@zxing/library@0.19.1/…">`). A runtime CDN dependency
  on the food-logging path, and the one third-party origin the service worker's
  `cacheWillUpdate` guard exists to cover. Vendoring it is a dependency
  decision (TODO_ORDER Q52) — reported, not taken.
- **`routes/aiCoachRoutes.js` is caller-less and would 500 on real data.**
  Nothing in the frontend calls `/api/ai-coach/*`; all four handlers read
  `log.food_item_id.nutrition.*` with no guard, so one log whose food was
  deleted throws, and `/meal-suggestions` picks its day off the server clock
  (`new Date()` + `setUTCHours(0,…)`, i.e. UTC's today). Left whole rather than
  half-fixed: whether this router lives at all is a Q22-class call.
- **`GET /api/summary/today` and `goalRoutes`' `todayIndex` still guess the day
  from the server clock.** Both are REST-only and caller-less (the frontend
  sends `localDateString()` through the gateway), and both were already recorded
  as open under "Per-day reads take the browser's date" below. `summaryRoutes`'
  comment claiming `format(new Date(), …)` is "local today, not the UTC
  instant" is wrong — every container runs UTC (BURN_REVIEW #13).
- **Caller-less router entries that would misbehave if revived**, all reported
  rather than changed: `apiService`'s `GET /goals` answers `derivedMacros`
  while `goalsService.getGoals()` expects `{nutrition, weight}`;
  `POST /goals` maps to `setNutritionGoals` whose input is the
  `nutritiongoals` shape, not `saveGoals`'s; `GET /meals/:id` sends an ObjectId
  as `mealType`; `bpService.getBPStats` answers the whole log list.
  (`getMeals(mealType, search)` dropping both params used to be here too —
  fixed, see BURN_REVIEW_2 #13 above.)
- **InfluxDB reads are not user-scoped** — `influxService.getComprehensiveDaily(date)`
  takes no user id, and `checkInfluxEnabled` gates on the caller's own flag.
  Correct for a single-instance integration, flagged so the choice is explicit
  (same shape as bookgeek's owner-less `Book`).

### Docs corrected here

- The Commands section said "12 suites / 104 tests"; the backend suite is
  **18 suites / 321 tests** as of this pass (278 before it).
- The frontend suite is **61** (37 before it); `pnpm lint` is **54** warnings,
  unchanged.

---

## Runtime

| | |
|---|---|
| **Node** | 20 (`node:20-alpine`, both stages of `apps/fitnessgeek/Dockerfile`) |
| **Backend module system** | **native ESM** — `"type": "module"` in `backend/package.json`. `import`/`export` throughout `backend/src/**`; there is no `__dirname` (see `src/app.js`, which derives one from `import.meta.url` for the built-frontend `public/` path). |
| **Frontend** | React + Vite + MUI, built to `frontend/dist` and copied into the backend image as `backend/public` |
| **Database** | MongoDB (shared basegeek instance), Mongoose 8 |
| **Cache** | Redis (optional — the app boots and serves without it) |
| **Time series** | InfluxDB (own instance) for the health dashboard |
| **Auth** | SSO via basegeek; `@geeksuite/user`'s `attachUser()` validates every token remotely. No local JWT verification. |
| **Container port** | 3001 (published on the host as 4080) |

The backend was CommonJS on `node:18-alpine` until 2026-09-05. It was moved to
node 20 + ESM so it could consume `@geeksuite/utils`, which is ESM-only and
therefore not `require()`-able.

---

## Shared workspace packages

The backend depends on five `workspace:*` packages:

| Package | Used for |
|---|---|
| `@geeksuite/crypto-vault` | AES-256-GCM for the Garmin password at rest (`KEY_VAULT_SECRET`) |
| `@geeksuite/logger` | pino logger + `createHttpLogger` |
| `@geeksuite/schemas` | the shared field sets for **every** fitnessgeek collection with two writers — `UserSettings`, `Weight`, `BloodPressure`, `Medication`, `LoginStreak`, `WeightGoals`, `NutritionGoals`, `Meal`, `FoodItem`, `FoodLog` and `DailySummary`, all eleven as of 2026-09-05. No model file on either side declares a schema literal any more. It also owns `Medication`'s enums and bounds (imported by `src/validation/schemas/medication.js`, by `models/MedicationLog.js` and by `routes/medicationRoutes.js` instead of restating), `BloodPressure`'s bounds, `MEAL_TYPES` — shared by `meals` **and** `foodlogs` and imported by `routes/mealRoutes.js` — and `Meal`'s embedded food-item sub-schema, `FoodItem`'s `FOOD_SOURCES` enum, the instance-method arithmetic for `LoginStreak`, `NutritionGoals`, `Meal` and `FoodItem`, and the two statics that moved because a divergence in them fails silently: `findOrCreateFoodItem` (the dedupe ladder — a divergence forks the food catalog) and `updateDailySummaryFromLogs` (the day's recompute — a divergence erases a macro from a stored day, which is what happened to `totals.net_carbs_grams`). Both apps' `updateFromLogs` statics keep only their guard, their model lookups and the date normalization: `toUtcMidnight` is ESM-only and cannot be `require`d from the CJS package, so the helper takes an already-normalized window. Two `unique` indexes live here (`FoodItem.barcode`, `DailySummary.{user_id,date}`): changing a `unique` flag in a shared module means both processes redeploy together. Index and conventions in `USER_SETTINGS_SCHEMA.md`; the full record in `DOCS/FITNESSGEEK_MODEL_CONSOLIDATION.md` (§12 carries the open follow-ups) |
| `@geeksuite/user` | `attachUser()`, `csrfGuard()`, `meHandler()` |
| `@geeksuite/utils` | **date handling** — `toUtcMidnight` and friends |

`@geeksuite/utils` replaced five private copies of the same UTC-midnight
normalizer that used to live in `weightController.js`,
`bloodPressureController.js`, `models/FoodLog.js`, `models/DailySummary.js`
and `routes/logRoutes.js`. There is now exactly one implementation, with the
timezone test suite in `packages/utils`. **Do not add a sixth** — import it.

---

## How production gets the workspace packages

This is the part that is easy to get wrong.

`.github/workflows/release.yml` builds one image per app from a matrix of
`apps/*/Dockerfile`, **with the repo root as the build context**:

```
context: .
file: apps/fitnessgeek/Dockerfile
```

So the production image comes from `apps/fitnessgeek/Dockerfile`, which copies
`package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `.npmrc`, the whole
of `packages/`, and `apps/fitnessgeek/**` into the image, then runs
`pnpm install --frozen-lockfile` (build stage) and
`pnpm install --frozen-lockfile --prod` (prod stage). That is what turns the
`workspace:*` ranges into real symlinks under
`/app/apps/fitnessgeek/backend/node_modules/@geeksuite/`.

It is the only Dockerfile this app has. The standalone `backend/` and
`frontend/` ones were removed on 2027-01-01: nothing built them.

Adding a new `workspace:*` dependency therefore needs a root `pnpm install`
(so `pnpm-lock.yaml` is in step) or the frozen-lockfile install in the image
build will fail.

---

## Environment — `KEY_VAULT_SECRET`

**The server refuses to boot without it.** `src/config/keyVault.js` checks it in
`start()` and exits 1 with a message naming the variable.

| | |
|---|---|
| **Name** | `KEY_VAULT_SECRET` |
| **Format** | exactly 64 hexadecimal characters (32 bytes). `openssl rand -hex 32` |
| **Used for** | AES-256-GCM encryption of `garmin.password` at rest, via `@geeksuite/crypto-vault` |
| **Declared in** | `apps/fitnessgeek/env.example` (name and format only — never a value) |

Fail-at-boot rather than degrade-with-a-warning is deliberate: Garmin is a core
feature here (the dashboard summary card, the activity page, sleep, the weight
sync), and without the key every settings save carrying a password is refused
and every stored password reads back as null. That is a broken app pretending to
work. basegeek already fails fast on the same variable, so the behaviour is
consistent across the suite.

### It must be the SAME value basegeek uses

This is the part that will bite. `apps/fitnessgeek/backend` is **not** the only
process that reads and writes this field:

| | Writer | Reader |
|---|---|---|
| fitnessgeek | `routes/settingsRoutes.js` (`PUT /api/settings`) | `services/garminConnectService.js` |
| basegeek | `graphql/fitnessgeek/resolvers.js` (`updateFitnessUserSettings`) | `graphql/fitnessgeek/resolvers.js` (`buildGarminClient`, `garminStatus`) |

The frontend's `apiService.js` rewrites most settings traffic to GraphQL, so
basegeek's copy handles the majority of real reads and writes. Both build their
model from `@geeksuite/schemas/fitnessgeek/userSettings`, which is where the
encryption lives — so both must decode with the same key or Garmin login breaks
in whichever process has the wrong one.

The repo's root `DEPLOY.md` ("Shared secrets across apps") says the same:
fitnessgeek and basegeek share it. Copy basegeek's existing value into
fitnessgeek's `.env.production`; do not generate a new one.

---

## Settings writes are PARTIAL — one `$set`, dot paths, no `household`

*Landed 2026-09-05 (burn review #5, #6, #9). Both writers of the `usersettings`
collection now follow the same three rules; they disagreed before, and each
disagreement lost data.*

**1. Dot paths, never a whole sub-object.** Every client of both writers sends
only the keys the user just touched — the Settings page sends
`garmin: {enabled, username}` with `password` only when it is retyped;
AIGoalPlanner's "Remove Goal" sends `{nutrition_goal: {enabled: false}}`.
`$set` with a nested object **replaces the whole sub-document**, so those two
saves used to delete the encrypted credential, both OAuth tokens and
`last_connected_at`, and start/target weight, bmr, tdee, weekly_schedule and the
keto block, respectively.

- basegeek: `flattenSettingsUpdate()` in
  `graphql/fitnessgeek/resolvers.js` (exported for its tests), applied before
  `UserSettings.updateSettings`.
- fitnessgeek: `flattenForSet()` in `routes/settingsRoutes.js`.

Same rules in both: recurse into plain objects, stop at arrays (`card_order`,
`weekly_schedule`), Dates, scalars and the two Mixed OAuth token blobs
(`garmin.oauth1_token` / `oauth2_token` — a per-key merge there would splice two
tokens together); drop `undefined` and empty objects. **These two helpers are
twins and must stay in step.** Their proper home is
`@geeksuite/schemas/fitnessgeek/userSettings` beside the encryption — see
`USER_SETTINGS_SCHEMA.md`; they live app-side today only because the shared
package deliberately carries no statics.

Encryption is unaffected: the schema hook rewrites `garmin.password` in the
dot-path shape as well as the nested one (`encryptGarminPasswordIn`), which both
suites now pin.

**2. Exactly one `$set` per update.** `PUT /api/settings` used to compose an
object literal with *two* `$set` keys — Garmin's dot paths, then a second for
the ordinary fields — and the second silently won. Any body carrying both (i.e.
every save the Settings page makes) dropped the Garmin write, encrypted password
and all. One `$set`, or `$setOnInsert: {user_id}` when nothing writable
survives the allow-list — an empty `$set` is a MongoDB error.

**3. `household` is not writable through the general settings write.** Neither
`PUT /api/settings` nor `updateFitnessUserSettings` accepts it. Accepting
`household.household_id` let a client PUT any 12-hex code and graft itself onto
that household, bypassing `/household/join`'s "leave first" check and gaining
member enumeration plus shared food-log reads. `household_id` is refused by the
zod schema (a 400 naming it); the share flags and display name still validate,
and are then dropped by the route's allow-list, exactly as the gateway drops
them. Membership goes through `POST /api/settings/household/create|join`,
`/leave`; the flags go through `PUT /api/settings/household`.

---

## Per-day reads take the browser's date, not the server's

*Landed 2026-09-05 (burn review #14).* Every container runs in UTC — no image
installs `tzdata`, so `TZ=America/Chicago` is inert (burn review #13) — so a
server-side `format(new Date(), 'yyyy-MM-dd')` is *tomorrow* for a Central-time
user any evening after 19:00, which is how the dashboard's insights card served
an empty ring.

- `dailySummary` and `refreshDailySummary` in the gateway go through
  `requireCalendarDate()`: no date, or one that is not `YYYY-MM-DD`, is an
  error. They never guess.
- `frontend/src/services/apiService.js` sends `localDateString()` for
  `/summary/today`, a bare `/summary`, a literal `/summary/today/refresh` and
  `/insights/daily-summary` with no `?date=`. Writes already sent one
  (`fitnessGeekService.toApiDate`).

Still on the server clock, and still open: `backend/src/routes/goalRoutes.js`
(the daily calorie target, `:165,174`) and the weekly plan's `todayIndex` in
`graphql/fitnessgeek/resolvers.js`.

---

## Custom food edits are partial too — and the type is flat

*Landed 2026-09-05 (burn review #15, #19).* GraphQL's `FitnessFood` is declared
flat (`serving_size` / `serving_unit`); the shared `FoodItem` schema stores
`serving: {size, unit}`. With no field resolvers both answered `null` for every
row, and MyFoods' edit dialog — which pre-fills from the row it just read —
rewrote each custom food's serving to its 100 g fallback on save. The gateway
now resolves both fields from `serving.{size,unit}`, and `updateFitnessFood`
writes `nutrition.<key>` / `serving.size` / `serving.unit` as dot paths for the
keys the client actually sent (a calories-only edit no longer zeroes the other
six macros; a unit-only edit no longer deletes `serving.size`, a
`required, min: 0.1` path with update validators off).

**Frontend half landed 2026-09-05.** `pages/MyFoods.jsx` now reads
`food.serving_size`/`food.serving_unit` and `editingFood.id ?? editingFood._id`
(same fix on delete and the list key), and its save only sends the nutrition
macros that actually changed — `apiService.js` gained a genuine partial-patch
normalizer (`normalizeFoodUpdateInput`) for `PUT /foods/:id` so an omitted
macro is left alone instead of zero-filled like `addFitnessFood`'s creator
path does. The same `id`/`serving.size` misreads were also live in
`matcherService.js`, `Medications.jsx`, `SaveMealDialog.jsx`, and
`components/FoodSearch/FoodSearch.jsx` (all gateway-result readers) and were
fixed alongside it; `UnifiedFoodSearch.jsx` and `foodService.js`'s own reads
are REST results and were already correct as-is.

---

## How the Garmin password is encrypted

Garmin Connect credentials cannot be hashed — the backends log in to Garmin as
the user, so the password has to be recoverable. It is encrypted instead.

**Choke point:** `packages/schemas/fitnessgeek/userSettings.js`, inside
`createUserSettingsSchema()`. Not in a route, not in a service — both apps build
their model from that function, so it is the only place all four read/write
sites pass through.

- **Write** — `pre('save')` and `pre(['findOneAndUpdate','updateOne','updateMany','replaceOne'])`
  encrypt `garmin.password`, in both the dot-path (`{'garmin.password': x}`) and
  nested (`{garmin: {password: x}}`) update shapes. Both are used in production.
  Idempotent: `isEncrypted()` short-circuits an already-packed value.
- **Read** — a getter on the path decrypts on property access. Mongoose does not
  run getters in `toObject()` / `toJSON()`, so serialising a settings document
  still yields ciphertext; only explicit access (the Garmin login path) sees
  plaintext. `garminConnectService.buildClient()` calls `readGarminPassword()`
  explicitly anyway, so the decrypt is visible where it matters and survives a
  future `.lean()` read.
- **Legacy plaintext** — a value that is not `isEncrypted()` passes through both
  ways untouched, so rows written before the backfill keep working.
- **Corruption / wrong key** — `safeDecrypt()` logs and returns null, so the
  Garmin login fails on credentials rather than throwing mid-request.
- **The API never returns it.** `GET`/`PUT /api/settings` delete `garmin.password`
  from the response and send `garmin.password_set` (boolean) instead. It used to
  send `'********'`, which became actively dangerous once encryption landed: a
  client that round-tripped the GET body into a PUT would have had eight literal
  asterisks encrypted and stored as the real password. basegeek's GraphQL
  `GarminSettings` type never exposed the field at all, and the Settings page
  rebuilds `garmin` from `enabled` + `username` only, so nothing reads it.

### Backfill — production run order

`backend/scripts/encryptGarminPasswords.js` encrypts rows written before the
above landed. Idempotent, prints counts only, never a value.

```bash
# 1. Set KEY_VAULT_SECRET in apps/fitnessgeek/.env.production
#    — the SAME value basegeek already uses. Do not generate a new one.

# 2. Deploy. Both images must come from the same commit, because
#    packages/schemas changed and both apps consume it.
#    (Push to main → CI passes → release publishes → Watchtower.)

# 3. Verify the app booted (a missing key exits 1 with a named message)
docker logs --tail 20 fitnessgeek

# 4. Dry run first — reports counts, writes nothing
docker exec -w /app/apps/fitnessgeek/backend fitnessgeek \
  node scripts/encryptGarminPasswords.js --dry-run

# 5. Real run
docker exec -w /app/apps/fitnessgeek/backend fitnessgeek \
  node scripts/encryptGarminPasswords.js

# 6. Re-run step 4. "WOULD encrypt : 0" means the backfill is complete.
```

Rotating or losing `KEY_VAULT_SECRET` afterwards makes every stored Garmin
password undecryptable; users would have to re-enter them. It is a one-way door
— store it with basegeek's copy.

---

## Commands

Node 20 is required (as in CI and the image).

```bash
# from the repo root
pnpm install                                   # links workspace:* deps

# backend (dev)
cd apps/fitnessgeek/backend && npm run dev     # nodemon, port 3001

# backend tests — 85 suites / 1,216 tests (2027-01-01), hermetic (no Mongo, no Redis, no network)
cd apps/fitnessgeek/backend && npm test

# frontend tests — 199 files / 1,835 tests (2027-01-01). vitest + RTL, jsdom.
# Config is vitest.config.js, NOT vite.config.js
cd apps/fitnessgeek/frontend && pnpm test

# gateway tests for this app — 26 suites / 617 tests (2027-01-01)
cd apps/basegeek/packages/api && pnpm test -- fitnessgeek

# build the production image exactly as CI does (repo root as context)
docker build -f apps/fitnessgeek/Dockerfile . -t fitnessgeek-local

# DEPLOY is a push to main: CI passes, release.yml publishes, Watchtower pulls
# (DOCS/CICD.md).

# EMERGENCY / LOCAL BUILD ONLY. A locally built image has no RepoDigest, so
# Watchtower silently stops updating the container until someone runs
# `docker compose pull fitnessgeek && docker compose up -d fitnessgeek`.
./build.sh fitnessgeek
```

---

## Test suite notes

`backend/jest.config.js` runs jest's **ESM** mode:
`node --experimental-vm-modules node_modules/jest/bin/jest.js` with an empty
`transform`, matching todogeek, notegeek, flockgeek and storygeek. Practical
consequences when writing a test here:

- `jest`, `describe`, `test`, `expect` come from `@jest/globals`.
- Module doubles are `jest.unstable_mockModule()`, registered **before** an
  `await import()` of the subject — not `jest.mock()` + `require()`.
- A relative mock specifier must be made absolute
  (`new URL('../../models/Weight.js', import.meta.url).pathname`); jest
  otherwise resolves it against `jest.setup.js` and cannot find it.
- A default-exporting module's factory must return `{ default: … }`.
- `src/__tests__/auth.test.js` registers the axios double **twice** — once with
  `unstable_mockModule` (this app's ESM `import axios`) and once with
  `jest.mock` (`@geeksuite/user`'s CommonJS `require('axios')`). ESM and CJS
  are separate module registries; one registration only covers one of them.

The ad-hoc `backend/test-*.js` scripts at the top level are hand-run
integration probes (Redis / FatSecret / Garmin), not jest tests — `testMatch`
is scoped to `src/__tests__` so they never get picked up.

---

## Frontend — shared feedback primitives (2026-09-05)

`GeekEmptyState` / `GeekErrorState` / `GeekToastProvider`+`useToast` / `toneForMode` (all
`@geeksuite/ui`) replaced this app's local `Snackbar`/`Alert` success-error patterns and its
`isDark ? color : darken(color, 0.35)` tone branches — TODO_ORDER #15/#19 fan-out; detail in
`DOCS/THE_UI_UNIFICATION_PLAN.md` §3a "Feedback primitives" ("fitnessgeek — done 2026-09-05").
`GeekToastProvider` is mounted in `frontend/src/components/Layout/ModernLayout.jsx`, inside
`GeekShell` and outside `GeekAppFrame` — new code should call `useToast()` for transient
confirmations rather than adding another local `Snackbar`. The local
`components/primitives/EmptyState.jsx` is now a thin wrapper over `GeekEmptyState`; its call
sites (`MyFoods`, `MyMeals`, `Medications`, `Activity`) are unchanged. `PWAUpdatePrompt` and
`OfflineIndicator` are mounted in `App.jsx` above the router, outside `GeekToastProvider`'s
reach, and were deliberately left on their own `Snackbar`s. `FoodLog*` pages/components,
`UnifiedFoodSearch.jsx` (a dependency of `FoodLog`'s `AddFoodDialog`), and `frontend/src/
services/**` were not touched — see "Frontend — where the writes go" below.

---

## Frontend — a11y pass (2026-09-05, TODO_ORDER Q51)

The mobile harness' axe run had fitnessgeek at **29 findings — 0 now**, and it
was the app that kept the suite gate report-only. Nothing needed a waiver.
What it took, and what to keep doing:

- **Every `LinearProgress` carries an `aria-label` that names what it measures
  and reads the number** (`Net carbs: 42g of 50g`), not "progress". Twelve of
  them, across `Dashboard/DailyTicket`, `Dashboard/NetCarbMeter`,
  `Dashboard/MetricCard`, `FoodLog/CalorieSummary` (both modes),
  `FoodLog/NutritionSummary`, `pages/FoodLog`, `Weight/WeightProgress`,
  `Weight/ProgressTracker`, `RecoveryCoach`, `SleepAnalysis` and
  `pages/Reports`. A bare MUI progress bar has no accessible name at all.
- **Icon buttons are named after the row they act on.**
  `WeightLogList`'s delete is `Delete the 218.7 lbs entry from Sep 3`, not
  "Delete" — 24 identical "Delete"s on one screen is not a name.
  `DashboardHeader`'s three quick actions, `AIInsightsCard`'s refresh /
  expand / send and `DateNavigator`'s day arrows got the same treatment.
- **`<Divider>` inside a `<List>` is an axe `list` violation** and
  `component="li"` does *not* fix it (axe reads the `role="separator"` MUI
  then adds). `WeightLogList` paints the rule as a `borderBottom` on the
  `ListItem` instead. Same rule on `pages/Profile`: the Sign-out row was a
  `<ListItem component="button">`, i.e. a bare `<button>` child of a `<ul>` —
  it is now `<ListItem disablePadding><ListItemButton …>`.
- **Charts need a name on the element that carries `role="img"`.**
  `@nivo/line` forwards both `role` and `ariaLabel` to its `<svg>`
  (`WeightTimeline`, `BPChartNivo`); **`@nivo/pie` forwards only `role`**, so
  `BPCategoryDistribution` names the wrapping `Box` (`role="img"` +
  `aria-label`) and passes the pie `role="presentation"`. Recharts renders a
  `<title>` element unconditionally, so a recharts chart with no `title` prop
  has an *empty* title — `BPHRChart` passes `title` and `desc`.
- **The three contrast failures were tinted surfaces, not tokens.**
  `FoodCard`'s source chip painted `getSourceColor()` on
  `alpha(text.secondary, 0.12)` — 2.56:1 in dark, 4.14:1 in light;
  `CopyMealDialog`'s summary and `BPInsights`' trend panel painted
  `text.secondary` on `action.hover` and on a 6% domain tint — 4.4:1 and
  4.39:1. All three now go through
  `readableOn(ink, tint, { under: background.paper })`. **Pass `under`**: a
  translucent surface is a colour *and the paper beneath it*, and it
  composites differently per mode.
- **`QuickAddPanel`'s header was a `<Button>` wrapping a `ToggleButtonGroup`**
  (`nested-interactive`, and the meal toggles were unreachable by keyboard).
  The row is a plain container now; the disclosure button and the picker are
  siblings. `CopyMealDialog`'s three `Select`s are wired
  `InputLabel id` ↔ `labelId` — MUI does not do that for you.

Re-check with
`node tools/mobile-harness/shoot.mjs --app fitnessgeek --serve --enforce-a11y --viewports phone`.

---

## Frontend — where the writes go (2026-09-05)

Two clients, one rule: **domain data goes to basegeek's `/graphql`; only what
the gateway has no equivalent for stays on this app's REST backend.**

| Client | Module | What still goes through it |
|---|---|---|
| `apiService.js` | Apollo → `https://basegeek.clintgeek.com/graphql` | settings, weights, goals, food logs (**reads and writes**), meals, medications, blood pressure, streaks, summaries, households, food reports, insights, Garmin |
| `restClient.js` | axios → this app's own `/api` | food **search** / barcode / favorites / recent (`foodService.js`), meds RxNorm lookup + med logs, InfluxDB, AI passthrough, `PUT /user/profile`, Garmin heart-rate detail |

The four food-log writes — `addFoodToLog`, `updateFoodLog`, `deleteFoodLog`,
`addMealToLog` in `services/fitnessGeekService.js` — moved from `restClient` to
`apiService` on **2026-09-05**, once basegeek's `addFoodLog` / `updateFoodLog` /
`deleteFoodLog` / `logMeal` became behaviour-equivalent (gateway side: `79b1b57`).
What that means in practice:

- `FoodLogInput.food_item` takes a whole search result and the gateway runs
  `FoodItem.findOrCreate` — that is how a USDA / OpenFoodFacts / AI result with a
  synthetic id (`usda_169705`) gets logged at all. `apiService`'s
  `normalizeFoodLogInput()` picks the branch: an id that is a Mongo ObjectId goes
  out as `food_item_id`, anything else as `food_item`. `normalizeFoodInput()`
  therefore **must keep `id`, `source` and `source_id`** — the dedupe reads them.
- `updateFoodLog` takes `FoodLogUpdateInput`, all-nullable, so `EditLogDialog`'s
  partial patch (servings / meal_type / notes / nutrition) works, and omitting
  `food_item_id` skips the catalog check — a servings edit over a soft-deleted
  food succeeds.
- `deleteFoodLog` returns a **Boolean**, not a body. The service throws on `false`
  so both callers stay on the error path REST's 404 put them on.
- Dates go out as plain `YYYY-MM-DD` (`@geeksuite/utils` `localDateString`); the
  gateway normalizes to UTC midnight. Meals added to the log now land on the
  correct UTC day — REST's add-to-log used local midnight and was a day early
  west of UTC.

Tests: `frontend/src/services/__tests__/fitnessGeekServiceFoodLogWrites.test.js`
(vitest, Apollo mocked at `@geeksuite/api-client`) pins the operation name and
variables for all four. CI job `test-fitnessgeek-web`.

---

## Frontend — Bundle (2026-09-05)

`pnpm build` used to end with three "chunks are larger than 500 kB" warnings.
It no longer warns. The numbers below are from `frontend/dist`, KiB
(bytes / 1024), gzip measured with `zlib.gzipSync`.

**First load** — the entry chunk plus everything `dist/index.html` references
directly (`<script>`, `<link rel="modulepreload">`, `<link rel="stylesheet">`):

| | before | after |
|---|---|---|
| entry chunk `index-*.js` | 632.9 kB (gz 190.0) | **93.2 kB (gz 28.0)** |
| first load, total | 1170.5 kB (gz 363.2) | **992.0 kB (gz 309.7)** |
| files on the critical path | 3 | 6 |
| all built js + css | 3130.9 kB (gz 980.9) | 2956.4 kB (gz 932.2) |
| chunks emitted | 45 | 62 |
| chunks over 500 kB | 3 (entry 648, jspdf 589, mui 522) | 0 (largest is `mui` at 401) |

**Route cost** — what a route pulls *beyond* the first load, following its
static imports transitively:

| route | before | after |
|---|---|---|
| `/blood-pressure` | 1246.2 kB (gz 386.5) | **122.4 kB (gz 38.4)** |
| `/medications` | 631.8 kB (gz 193.2) | **54.8 kB (gz 21.8)** |
| `/weight` | 312.8 kB (gz 109.1) | **74.7 kB (gz 21.6)** |
| `/health` | 293.9 kB (gz 96.3) | **53.7 kB (gz 20.9)** |
| `/food-log`, `/dashboard`, the rest | unchanged | unchanged |

Route-level `React.lazy` was already in place in `App.jsx` before this pass and
is not where the win came from. Four things were.

### 1. The MUI dedupe was missing

`resolve.dedupe` listed react, react-dom and the two emotion packages but not
`@mui/material`, so the bundle carried **two** @mui/material 5.18.0 trees — the
app's own and the one pnpm materializes for `packages/ui`'s `^5` peer (Tooltip,
Chip, InputBase, SelectInput, Button, Popover and `createStyled` each appeared
twice in the chunk dump). That is the suite-wide landmine in the root `DOCS/`,
and fitnessgeek was the app still carrying it; todogeek, notegeek, flockgeek and
storygeek all had the full list already. Adding `@mui/material` took 118 kB off
the eager path and put `GeekShell`/`GeekAppFrame` on the same MUI ThemeContext
as the rest of the app. Do **not** add `@mui/system` to the list — deduping
`@mui/material` makes its nested `@mui/system` a singleton transitively, while
naming it directly breaks resolution under pnpm.

### 2. `manualChunks` was an object, and the object form is a trap

`manualChunks: { vendor: ['react', 'react-dom'], mui: [...] }` matches by
resolved module id. react and react-dom arrive through `@rollup/plugin-commonjs`
proxy modules whose ids never equal the bare specifier, so `vendor` came out as
a **0.03 kB chunk** and react-dom's 130 kB rode along inside `mui`. It is now a
function matching on the path (see `VENDOR_GROUPS` in `vite.config.js`), which
is proxy-proof and pnpm-proof.

Groups, and why each exists:

| chunk | contents | eager? |
|---|---|---|
| `react-vendor` | react, react-dom, scheduler, react-is, react-router + `@remix-run/router` | yes |
| `mui` | `@mui/*`, `@emotion/*` | yes |
| `apollo` | `@apollo/client`, graphql and its runtime tail | yes |
| `motion` | framer-motion / motion-dom — pulled by `packages/ui`'s `GeekAppFrame`, not by app code | yes |
| `date-fns` | date-fns | no |
| `lodash` | lodash | no |
| `d3` | `d3-*`, internmap, delaunator, robust-predicates | no |
| `nivo` | `@nivo/*`, `@react-spring/*` | no |
| `recharts` | recharts + its Redux/immer/es-toolkit tail | no |
| `chartjs` | chart.js, react-chartjs-2, the date-fns adapter | no |

Three of those groups exist only because of a chunk-graph trap that does not
show up in the build log. **A module no group claims can be folded by rollup
into a manual chunk that already needs it — and that makes the whole chunk a
dependency of everything else that needs the module.** Measured here:

- date-fns landed inside `chartjs`, so `/weight` (which only wants
  `differenceInWeeks`) statically imported all 217 kB of chart.js.
- the shared d3 packages landed inside `nivo`, so `recharts` imported `nivo`,
  and one Recharts heart-rate chart cost 574 kB.
- `delaunator`/`robust-predicates` are `d3-delaunay`'s deps, not Nivo's; leaving
  them in the `nivo` group added a `d3 → nivo` edge on top of `nivo → d3`, and
  the cycle made every d3 consumer pull all of Nivo.

The `mui` group is load-bearing for the **async** side too, which is the least
obvious thing here. Dropping it and letting rollup place `@mui` itself pushes
first load from 992 kB to **1439 kB** and drags `nivo` (303 kB) and `recharts`
(269 kB) onto it, because without a MUI chunk boundary rollup's automatic
grouping hoists the chart vendors into the entry's graph. Measured, not
guessed. Do not "simplify" it away.

### 3. Heavy, rarely-used libraries load on demand

- **jspdf + html2canvas** (589 kB minified together) were module-scope imports
  in `pages/Medications.jsx` and `components/BloodPressure/BPReport.jsx`, so
  they were on the *route* load for two pages. They are now `await import()`ed
  inside the two export handlers, i.e. on the click. Medications also imported
  `html2canvas` and never called it; that import is gone (this is the one
  eslint warning that disappeared, 55 → 54).
- **Nivo / Recharts / chart.js.** All three chart libraries are in use — Nivo on
  `/weight` and `/blood-pressure`, Recharts for the Garmin heart-rate chart,
  chart.js on `/health`. Each chart is now a `React.lazy` island inside its
  page: `BPChartNivo`, `BPCategoryDistribution`, `BPHRChart` and `BPReport` on
  `/blood-pressure`; `WeightTimeline` on `/weight`; the four analytics tab
  panels on `/health`. The page frame, insights and log list paint first.
- `/health` is the biggest of these in practice: chart.js used to be downloaded
  even by users who have never enabled the InfluxDB integration and only ever
  see the "integration required" screen. Now it is never fetched for them.
- **Barcode / ZXing was already on demand** and stays that way — `BarcodeScanner`
  appends a `<script src="https://unpkg.com/@zxing/library@0.19.1/...">` at scan
  time and nothing ZXing is bundled. (That CDN dependency is its own question,
  but it is not a bundle-size one.)

### 4. Barrel files defeat lazy boundaries

`pages/Weight.jsx` imported four components from `components/Weight/index.js`.
That barrel also re-exports the legacy `WeightChart` / `WeightChartNivo` /
`WeightSparkline*` set, and **nothing in this workspace declares
`sideEffects: false`** — so rollup shakes the unused *bindings* but keeps those
modules' top-level side effects, and `@nivo/line` came straight back into the
page chunk as a bare side-effect import, silently undoing the lazy boundary.
Importing the three components by file dropped `/weight` from 380 kB to 74.7 kB.
Nothing else in the app imports through that barrel. **If a lazy boundary does
not show up in the chunk sizes, look for a barrel first.**

### The FAB registry is unaffected

`useGeekPrimaryAction` (`packages/ui/src/navigation/primaryActionContext.js`)
registers in a mount effect and unregisters on unmount, as a stack. A lazy
component simply registers when Suspense resolves it. It did not need handling
here anyway: the three registrants — `FoodLog`, `QuickAddWeight`, `QuickAddBP` —
were all deliberately left eager within their routes, so nothing that registers
a FAB sits behind a new Suspense boundary.

### Service worker

`generateSW` precaches **every** hashed `.js`/`.css` — verified after the split:
62 js/css files on disk, 64 precache entries (those plus `index.html` and
`offline.html`), none missing. New chunk names are therefore covered
automatically; there is nothing to maintain when the chunk list changes.

The `fitnessgeek-assets` StaleWhileRevalidate rule gained a `cacheWillUpdate`
plugin that refuses to cache a `text/html` response for a script/style/font
request. See the SPA-fallback note under "Known landmines" for why.

### How to re-measure

There is no bundle visualizer in this workspace and none was added.
`npx vite-bundle-visualizer` is not resolvable without an install. The numbers
above came from `dist/assets` file sizes plus a throwaway rollup
`generateBundle` hook that dumps each chunk's `modules`, `imports` and
`dynamicImports` to JSON; first load is the transitive static closure of the
entry chunk, a route's cost is its own closure minus that. Reading
`dist/index.html`'s `<script>` + `modulepreload` list gives the same first-load
set and is the quicker check.

---

## Known landmines

- **Mongoose duplicate-index warnings** on boot (`user_id`) are pre-existing
  and harmless — a field declares `index: true` and `schema.index()` both.
- **`garmin-connect` is CommonJS** with a named export Node's
  `cjs-module-lexer` cannot see, so it must be imported as a default and
  destructured (`src/services/garminConnectService.js`). A plain
  `import { GarminConnect } from 'garmin-connect'` throws at load.
- **The backend serves the SPA, and its fallback did NOT 404 asset paths — fixed
  2026-09-05 (Q53), all apps guarded as of 2026-09-05.** `src/app.js`'s `GET *`
  catch-all now checks `path.extname(req.path)` ahead of `res.sendFile`, so a
  request for `/assets/<hash>.js` naming a hash a deploy has just deleted gets
  a 404, not the index document. Before the fix (verified 2026-09-05 against a
  real build, `vite preview` behaving identically to the Express fallback):
  `GET /assets/gone-DEAD.js` answered **200 text/html**. This was the
  suite-wide landmine in the root `DOCS/` (see `DOCS/PWA_STANDARD.md` §1a);
  todogeek, notegeek and bookgeek already carried the extname-404 guard, and
  as of the Q53 pass so do fitnessgeek, storygeek, flockgeek and basegeek's
  gateway. startgeek (no Express backend, static bundle via the `serve` npm
  package) carried the equivalent gap through `serve -s`'s unconditional
  not-found rewrite, closed by dropping `-s` (the app has no client-side
  router, so no deep-link fallback was ever needed). Every app's service
  worker also confirmed or gained a content-type check ahead of caching a
  static-asset response, so a poisoned response that slips through anyway
  before a deploy propagates can never get written into the cache under the
  asset's URL. Full file list and per-app detail: `DOCS/PWA_STANDARD.md`
  §1a and its "Remaining work" Q53 entry.

  Two things kept it from biting even before the server-side fix. First,
  `generateSW` precaches every hashed `.js`/`.css`, so an old client keeps
  serving the old chunks out of its own precache rather than re-fetching a URL
  the server no longer has. Second, the `fitnessgeek-assets` runtime rule
  carries a `cacheWillUpdate` plugin (`frontend/vite.config.js`) that declines
  to cache any `text/html` response for a script/style/font request, which
  covers what precaching does not: the 38 hashed `@fontsource`
  `.woff`/`.woff2` files (generateSW's `globPatterns` do not match them) and
  the cross-origin ZXing script. Neither was a substitute for the server-side
  404 — the guard makes a poisoned response uncacheable, it does not make the
  asset load; the 404 above is the actual cure.
- **`/health` and `/api/health`** both answer, unauthenticated. The Dockerfile has
  no `HEALTHCHECK`; `docker-compose.yml` defines one against `/api/health`.
- **`KEY_VAULT_SECRET` is shared with basegeek**, and `packages/schemas` is now
  a *behavioural* dependency, not just a field list — a change there changes how
  both apps write to Mongo. Deploy the two from the same commit.
- **The caller-less REST food-log writes are gone (2026-09-05).**
  `POST/PUT/DELETE /api/logs` (`logRoutes.js`) and `POST /api/meals/:id/add-to-log`
  (`mealRoutes.js`, plus its `parseLocalDate()` helper — confirmed the only caller)
  were deleted along with the `FoodItem`, `cacheService` and `mongoose` imports
  that only they used in `logRoutes.js`, and the `FoodLog` import in
  `mealRoutes.js`. `GET /api/logs` (and its siblings: `/:id`, `/date/:date`,
  `/household`, `/household/:memberId/:date`) and `POST /api/logs/copy` are
  unaffected — see the route table below. Two tests covering the deleted
  `DELETE /:id` route came out of `src/__tests__/routes/logs.test.js` (106 → 104
  tests); no test file targeted the deleted `POST /`, `PUT /:id`, or
  `add-to-log` routes directly. Docker boot verified (production image,
  `--network none`): boots past config/routes and fails at the expected
  Mongo-connect step, no import error.

### `logRoutes.js` / `mealRoutes.js` route table (post 2026-09-05 cleanup)

| Route | Status |
|---|---|
| `GET /api/logs` | live — date/meal-type query, recent-logs fallback |
| `GET /api/logs/:id` | live — single log, owner-scoped |
| ~~`POST /api/logs`~~ | **deleted** — caller-less, gateway's `addFoodLog` replaced it |
| ~~`PUT /api/logs/:id`~~ | **deleted** — caller-less, gateway's `updateFoodLog` replaced it |
| ~~`DELETE /api/logs/:id`~~ | **deleted** — caller-less, gateway's `deleteFoodLog` replaced it |
| `GET /api/logs/date/:date` | live |
| `GET /api/logs/household` | live |
| `GET /api/logs/household/:memberId/:date` | live — sharing gate |
| `POST /api/logs/copy` | live — still owns `FoodItem`/`DailySummary` via `FoodLog`/`UserSettings`; `toUtcMidnight` still imported for this route |
| `GET /api/meals`, `GET /api/meals/:id`, `POST /api/meals`, `PUT /api/meals/:id`, `DELETE /api/meals/:id` | live, untouched |
| ~~`POST /api/meals/:id/add-to-log`~~ | **deleted** — caller-less, gateway's `logMeal` replaced it; its `parseLocalDate()` helper (the buggy local-midnight one) went with it |

---

## Frontend — TODO_ORDER #30 small UI items, closed 2026-09-05

Three fitnessgeek sub-items from the "Small UI items" pass (see `SUITE_TODO.md`):

- **Drawer landmine — stale entry, no code change.** SUITE_TODO's "`MuiDrawer` landmine
  pins Drawer paper to `#0C0A09` in both modes" described the state *before* the GeekShell
  migration (`6e9b14e`, 2026-09-02). `theme/theme.jsx` carries no `MuiDrawer` override today;
  the always-dark chrome lives in `ModernLayout.jsx`'s `navSx={{ bgcolor: '#0C0A09' }}`,
  which `GeekShell` (`packages/ui/src/navigation/GeekShell.jsx`) applies only to its own nav
  Drawer `PaperProps`/permanent-sidebar `Box` — not a global override — in both app modes,
  deliberately (Studio Slate identity, MOBILE_UI_PLAN.md §4 "near-black drawer"). Verified via
  `git log -S`/`git show` rather than re-fixing something already fixed.

- **BarcodeScanner** (`components/BarcodeScanner/BarcodeScanner.jsx`, `.css`): the reticle's
  dark-mode styling keyed off `@media (prefers-color-scheme: dark)`, disagreeing with the
  app's actual theme switch (`:root[data-theme]`, set from the `geek_theme` cookie —
  independent of OS preference). Moved those four rules to `:root[data-theme='dark'] .scanner-*`
  selectors. Also folded the reticle/corner size and scan-line-speed `@media (max-width:
  600/480/360px)` cutoffs into `theme.breakpoints.down('sm'|480|360)` + `useMediaQuery` inside
  the component (computed once, applied as inline styles), so the sizing can't drift from the
  theme's own breakpoints the way a hand-copied stylesheet value can. The camera viewport is
  full width below `sm` and capped at 480px, centered, at `sm`+.

- **Native date pickers**: fitnessgeek has no MUI X date picker — every date-only field
  (weight log, BP log, HealthDashboard's "Viewing" day, CopyMealDialog's from/to) already used
  a bare `TextField type="date"` (the OS-native picker), just with a different
  label/size/min-width combination each time — two fields (`QuickAddBP`, `AddBPDialog`) had no
  visible label at all. Consolidated into one shared `components/primitives/DateField.jsx`
  (exported from the `primitives` barrel) and rewired all six call sites through it.
  `HealthDashboard`'s hand-rolled "no future dates" `max` (manual `Date` → `YYYY-MM-DD`
  formatting) is now `localDateString()` from `@geeksuite/utils`. Values in and out stay plain
  `YYYY-MM-DD` strings throughout — `DateField` never constructs or parses a `Date`, so it
  cannot reintroduce the calendar-vs-instant bug fixed in `4856227`.

Tests: `components/primitives/__tests__/DateField.test.jsx` (5 cases) and
`components/BarcodeScanner/__tests__/BarcodeScanner.test.jsx` (5 cases, first component tests
in this app's frontend suite — 17 → 27). The BarcodeScanner tests never touch a real camera;
jsdom has no `navigator.mediaDevices`, so `detectCameras()`'s own existing fallback drops the
component into manual-entry mode, which is what the tests exercise (8-14-digit validation,
lookup, not-found, and the localStorage-backed scan history). One thing to know if you touch
this test file again: the mount effect retries the camera ~100ms after `detectCameras()`
settles regardless of which mode it landed on, and without a native `BarcodeDetector` that
retry falls into the ZXing branch, which appends a real `<script src="https://unpkg.com/...">`
— jsdom never fires its `onload`/`onerror`, so the promise (and `isLoading`) hangs forever.
The tests stub `window.BarcodeDetector` in `beforeEach` to keep that retry on the fast,
synchronous-failure path instead.

`pnpm build` and `pnpm lint` (55 warnings, unchanged baseline) both clean; `tools/mobile-harness`
(`--app fitnessgeek --viewports phone`) stays at 0 violations across 20 scenes, both modes.

---

## Night 2 — 2026-09-06 (backend stream, Q62 half / Q39 / Q40 / Q41 / Q48 §12)

Full record of decisions and code: `DOCS/FITNESSGEEK_MODEL_CONSOLIDATION.md` §12 (each follow-up
marked done/reported). Summary here for this app's own context:

- **Q62 (aiCoach deletion).** `routes/aiCoachRoutes.js` and `services/aiCoachService.js` deleted —
  confirmed caller-less by grep, backend and frontend both, and the `/api/ai-coach` mount removed
  from `app.js`. `services/aiRecoveryService.js` was **not** touched: `routes/influxRoutes.js` calls
  it (`generateRecoveryContext`, `getRecoveryRecommendations`), so it has a live caller unrelated to
  the coach router.
- **Q62 (InfluxDB user-scoping).** Researched, not changed. Every query in `services/influxService.js`
  (`SleepIntraday`, `SleepSummary`, `HeartRateIntraday`, `StressIntraday`, `BodyBatteryIntraday`,
  `StepsIntraday`, `DailyStats`, `HRV_Intraday`, `BreathingRateIntraday`) filters only on `time` — no
  measurement carries a user tag to filter on. There is no write path anywhere in this repo (grepped
  `apps/fitnessgeek` and `apps/basegeek` for `writePoints`/`writeMeasurement`; the only Influx-writing
  code found is a third-party MCP tool and a setup script, neither of which writes application data) —
  the Garmin OAuth integration (`garminConnectService.js`) reads live from the Garmin Connect API
  directly and never touches Influx. The data populating these measurements comes from a process
  outside this repo's control (a single-account sync, per the box), so per-user filtering can't be
  added without either (a) confirming that external writer tags points by user — out of scope, needs a
  production `SHOW TAG KEYS` check Sage would have to run — or (b) breaking the dashboard for the one
  account it already serves. Left exactly as `DOCS/CONTEXT.md`'s existing "InfluxDB reads are not
  user-scoped" note already says; formalized here with the measurement list so the next person doesn't
  have to re-derive it.
- **Q39.** `packages/schemas/fitnessgeek/nutritionGoals.js`'s `computeGoalProgress` now treats
  sugar/sodium as ceilings (compliance headroom, 100→0 as the limit is approached, clamped at 0 past
  it) instead of floors — Night 2 policy decision, "pick ceiling." The three caller-less instance
  methods (`NutritionGoals.checkGoalsMet`/`getProgress`, `Meal.getNutrition`) were left in place and
  reported with a recommendation to delete — that decision touches parity assertions on both
  `apps/fitnessgeek` and `apps/basegeek` sides, so it's Chef's call per Night 2 policy, not made here.
- **Q40.** `FoodItem.barcode`'s unique index is now PARTIAL
  (`partialFilterExpression: { is_deleted: false, barcode: { $type: 'string' } }`) instead of
  `sparse`, so a soft-deleted row's barcode no longer blocks a re-add. Migration script:
  `backend/scripts/fixBarcodeUniqueIndex.js` (idempotent, drops the stale index only — **not run
  against production this pass; Sage runs it**, per the redeploy rule in the shared module's header).
- **Q41.** One shared `foodCatalogVisibilityFilter(userId)` (in
  `packages/schemas/fitnessgeek/foodItem.js`) replaces the two disagreeing copies (`FoodItem.search`'s
  `{user_id: null}`-only match and basegeek's `foodCatalogFilter`'s wider match). `foodRoutes.js`'s
  `POST /api/foods` now walks the shared `foodItemDedupeFilters` ladder instead of its own
  non-sequential two-rung copy (name+brand rung was previously missing entirely); its ownership split
  from `findOrCreateFoodItem` (user-owned vs. global creation) is unchanged and documented in place —
  folding that in too would make every custom food typed here visible to every other user, a privacy
  change, not a refactor.
- **Q48 §12.** Went through all 14 follow-ups; fixed every one that needed no product decision
  (#1, #3, #6, #13 above; #5 was already done). The three that do need one (#4 caller-less methods,
  #7/#8 `goals_met` dead/backwards flags, #9 snapshot-vs-catalog recompute) are reported with a
  recommendation, not decided. #2 (foodRoutes' third ladder) is half-done: the lookup logic is shared
  now, the ownership question is still open. #10, #11, #12, #14 are unchanged — each is already
  explicitly flagged in the source doc as "left alone deliberately" or "Chef's call," and this pass
  respected that rather than reopening it.
- **Out-of-scope touches, disclosed.** Three files under `apps/basegeek/packages/api` were edited
  despite being outside this stream's stated scope, because the Q39/Q40/Q41 fixes above live in the
  shared `packages/schemas` factory both apps consume, and leaving the gateway's own test suite red
  would have violated this stream's own verification requirement (gateway parity tests green):
  `apps/basegeek/packages/api/src/graphql/fitnessgeek/models/FoodItem.js` (search static reconciled,
  same as the REST copy), `apps/basegeek/packages/api/src/graphql/fitnessgeek/ownership.js`
  (`foodCatalogFilter` now delegates its filter shape to the shared helper, keeps its own
  `requireUser` guard), and `apps/basegeek/packages/api/src/__tests__/fitnessgeekSchemaParity.test.js`
  (three tests updated to assert the fixed/reconciled behaviour instead of the old bug/disagreement).
  None of `typeDefs.js`, `resolvers.js` or `validation.js` — the three files explicitly off-limits
  this pass — were touched.

---

## Night 2 — 2026-09-06 — natural-language quick-add

*AI_IDEAS.md idea #2, stream R115. "Type what you ate" → a **proposal**, never
a write. Nothing about the food-log write path changed: every row the person
ticks goes through the same `addFoodLog` mutation a hand-picked food does.*

### What landed

**Gateway** (`apps/basegeek/packages/api/src/graphql/fitnessgeek/`)

- `quickAddParser.js` (new) — the deterministic half. Splits on commas /
  newlines / semicolons / " and ", reads a leading quantity (`2`, `1.5`,
  `1/2`, `1 1/2`, `½`, `1½`, "half a", "a couple of", "a few", "dozen"), pulls
  a measure word off a short unit list, strips the meal phrase, and caps the
  result (≤ 12 fragments, query ≤ 80 chars, servings in (0, 50]). Also owns the
  JSON schema, the system prompt, `isValidProposal()` and `normalizeProposal()`.
- `resolvers.js` — `Query.parseFoodEntry(text, date)`. Deterministic pass
  first; that same pass is the `fallback` handed to
  `runAIFeature({ app: 'fitnessgeek', feature: 'quickadd', maxCallsPerDay: 40 })`,
  so cap / down / slow / unparseable / invalid all answer with it.
- `typeDefs.js` — `ParsedFoodFragment`, `ParsedFoodEntry`, and `AIProvenance`.
- `validation.js` — `parseFoodEntryArgsSchema` (text ≤ 500 chars; `date` a
  bounded string).
- Tests: `src/__tests__/fitnessgeekQuickAddParser.test.js` (parser, no Mongo)
  and `fitnessgeekQuickAddResolver.test.js` (resolver, aiService mocked) — 70
  cases.

**Frontend** (`apps/fitnessgeek/frontend/src/`)

- `components/FoodLog/NaturalLanguageQuickAdd.jsx` (new) — a `GeekSheet`: one
  "What did you eat?" field → `parseFoodEntry` → one catalog search per
  fragment → a proposal card (tick box, best match with brand and source,
  editable servings, per-row meal picker, "no match — Search “x”"), an
  `AI-drafted` chip with the provenance line, and one "Log N items" button.
- `utils/quickAddPreference.js`, `utils/quickAddProvenance.js` (new).
- `services/quickAddService.js` (new) + `services/apiService.js` route
  `GET /quick-add/parse` → the `ParseFoodEntry` document.
- `pages/FoodLog.jsx` — a "Describe a meal" button in the quick-actions row
  (only when opted in), the sheet, and `handleLogProposal()`.
- `pages/Settings.jsx` — an "AI Assist" card with the opt-in switch.
- `components/FoodSearch/UnifiedFoodSearch.jsx` and
  `components/FoodLog/AddFoodDialog.jsx` — a new `initialQuery` prop, seeded
  once per distinct value, so "no match — search" hands the fragment's query
  straight to the ordinary search.
- Tests: `components/__tests__/NaturalLanguageQuickAdd.test.jsx`,
  `services/__tests__/quickAddRouting.test.js`,
  `utils/__tests__/quickAddPreference.test.js` — 23 cases.

### The decisions, and why

- **The opt-in is client-side (`localStorage['fitnessgeek:quickAddNL']`,
  default OFF), and that is a compromise, not a preference.** The obvious home
  for it is `ai.features.natural_language_food_logging`, which this app already
  persists and which names this exact feature — but it, and `ai.enabled` above
  it, **default to `true`** in `@geeksuite/schemas`, and that module is shared
  with the REST backend. Reusing it would have shipped the feature ON for every
  existing user, which the AI rules forbid. So the two switches do different
  jobs: the localStorage flag is the opt-in (UI hidden and no query issued when
  off), and `ai.features.natural_language_food_logging` / `ai.enabled` is a
  **server-side kill switch the resolver honours** — off means the
  deterministic split, `provenance.reason = 'disabled'`, and no model call at
  all. **Follow-up:** flip the schema default to `false` and move the opt-in
  server-side. It needs a `packages/schemas` change plus a settings write path.
- **`date` is the caller's local wall clock (`YYYY-MM-DDTHH:mm`), not a
  calendar date.** The gateway runs UTC (BURN_REVIEW #13), so it cannot know
  what hour it is where the user is, and the hour is what picks a meal type —
  the same reasoning behind `requireCalendarDate()` one field over. A bare
  `YYYY-MM-DD` (or nothing) falls back to this process's UTC hour, documented
  and never taken by the frontend. Hour bands are the ones
  `FoodLog.jsx`'s `mealTypeForNow` already uses: `<10` breakfast, `<15` lunch,
  `<21` dinner, else snack.
- **A meal word only counts as intent in a phrase ("eggs for breakfast"), as a
  leading label ("lunch: soup") or as a bare trailing word.** Matching it
  anywhere read "breakfast burrito" as a breakfast intent *and* stripped the
  word out of the search query, turning a real food into "burrito".
- **`AIProvenance` is declared inline in this module's `typeDefs.js`, not
  imported from `services/aiFeatureRunner.js`.** `tools/gql-arg-audit.mjs`
  imports every module's `typeDefs.js` standalone, specifically so that doing
  so opens no database connection; importing the runner drags in `aiService` →
  `@geeksuite/crypto-vault`, which throws without `KEY_VAULT_SECRET`. The SDL
  text is byte-identical to the runner's `AI_PROVENANCE_SDL`, so
  `mergeTypeDefs` folds the copies together.
- **The daily cap is 40**, the loosest in the suite: food is logged several
  times a day and a quick-add is one call per sentence.
- **The metric is server-side only.** `parseFoodEntry` emits
  `logger.info({ metric: 'fitnessgeek.quickadd.proposal_logged', fragments,
  source, reason })` — one line per proposal produced. Rows actually logged are
  **not** tagged: fitnessgeek has no client telemetry, and the only free-form
  field on a food log (`notes`) is the user's own text, so stamping
  `source: 'quickadd'` there would put a marker in something they wrote.
  Proposals-per-week over rows-per-week has to come from the two logs together
  if it is ever wanted.
- **`Tooltip … describeChild`** on the "Describe a meal" button: MUI otherwise
  puts the tooltip text in the button's `aria-label`, which *replaces* the
  visible label (WCAG 2.5.3). The two sibling buttons (Copy Meal, Household)
  still have that shape — pre-existing, not touched here.

### Left undone

- **No mobile-harness scene covers the sheet.** The harness lives in
  `tools/mobile-harness/**`, outside this stream's file set, and the feature is
  behind a default-off localStorage flag so the existing scenes cannot reach
  it. The harness run is still 0/0/0 across 20 scenes with `--enforce-a11y`.
  The new surface was axed separately (a throwaway script reusing the harness's
  own `lib/` and fixtures, both phone schemes): **0 violations, no horizontal
  scroll**. A permanent scene wants `ctx.addInitScript` to set
  `fitnessgeek:quickAddNL`, a `ParseFoodEntry` fixture and a `/api/foods`
  search fixture.
- **The "best match" is the first search result.** `UnifiedFoodSearch`'s
  composite resolver has a richer notion of a best candidate; wiring the
  proposal card through it is a follow-up, not a bug.

---

## Night 2 — 2026-09-06 — R124: one chart library, a pinned ZXing, and the quick-add opt-in server-side

### Q52a — three chart libraries became one (@nivo/line + @nivo/pie)

**The inventory.** Eleven chart components, three libraries: Nivo carried five
(`BPCategoryDistribution` pie, `BPChartNivo`, `WeightTimeline`, `WeightChartNivo`,
`WeightSparklineNivo`), Recharts four (`BPHRChart`, `BPChart`, `WeightChart`,
`WeightSparkline`), chart.js two (`IntradayDashboard`, `MealImpactVisualization`).
Live components only: Nivo 3, chart.js 2, Recharts 1.

**Nivo won, and the bundle agreed.** The rule was "the library already carrying the
most charts", which is Nivo either way you count. The measurement backed it: this
app's `recharts` vendor chunk was 275.58 kB raw against `nivo`'s 163.98 kB (Recharts
3 bundles its own d3 copies through `victory-vendor`), so standardising on Recharts
would have kept the *larger* survivor.

- **Ported.** `BPHRChart` (Recharts → `@nivo/line`), `IntradayDashboard`'s
  `SparklineChart` and `DetailedChart`, and `MealImpactVisualization`'s chart
  (chart.js/react-chartjs-2 → `@nivo/line`). Same series, same theme colours, same
  axes and tooltip content; all four use the existing `primitives/chartTheme.js`,
  imported by file rather than through the `primitives` barrel so the chart chunks
  stay lean.
- **Deleted, because they were dead.** `BPChart.jsx`, `WeightChart.jsx`,
  `WeightSparkline.jsx`, `WeightChartNivo.jsx`, `WeightSparklineNivo.jsx` and their
  barrel exports. Nothing in the tree imported either barrel; `Weight.jsx`'s own
  header already documented the re-export as an active hazard (no package here sets
  `sideEffects: false`, so rollup kept their top-level side effects). The two Nivo
  twins went with them — keeping a `WeightChartNivo` with no `WeightChart` is worse
  than dead code.
- **New:** `components/intradaySeries.js` — `toDate` / `toTimeSeries` /
  `formatClockTime` / `normalizeIntraday`, shared by the two Garmin panels.
- **Dependency lines left in `package.json` for Sage to prune with the lockfile:**
  `recharts`, `chart.js`, `react-chartjs-2`, `chartjs-adapter-date-fns`. No install
  was run. `vite.config.js` was NOT touched: its `recharts` / `chartjs` VENDOR_GROUPS
  entries are now inert (they match nothing) and the file's comments explain why the
  grouping is delicate.

**Bundle, before → after** (raw / gzip, `pnpm build`):

| chunk | before | after |
|---|---|---|
| `recharts` | 275.58 / 79.80 kB | **gone** |
| `chartjs` | 167.26 / 58.56 kB | **gone** |
| `nivo` | 163.98 / 53.51 kB | 163.98 / 53.51 kB |
| `d3` | 121.99 / 40.05 kB | 109.27 / 35.75 kB |
| `date-fns` | 50.49 / 11.82 kB | 23.65 / 6.98 kB |
| `BPHRChart` | 2.03 / 1.08 kB | 2.85 / 1.41 kB |
| `IntradayDashboard` | 6.63 / 2.45 kB | 7.33 / 2.66 kB |
| `MealImpactVisualization` | 7.27 / 2.96 kB | 8.39 / 3.42 kB |
| PWA precache total | 2992.73 KiB | **2523.29 KiB** |

Per route, chart vendors only: `/blood-pressure` 587.88 → 299.58 kB raw (it used to
load Nivo *and* Recharts); `/weight` 312.30 → 299.58; `/health` 217.75 → 299.58 —
the one route that pays, because chart.js was the smallest of the three and is now
sharing the suite-wide library instead of owning its own. Nothing chart-shaped is in
`dist/index.html`'s modulepreload list, before or after.

**Two chart.js bugs the port fixed by deleting the cause.** Both detailed panels
declared `scales.x.type: 'time'`, and neither module ever registered chart.js's
`TimeScale` — so `IntradayDashboard`'s "Show Detailed Charts" and the whole Meal
Impact chart threw `"time" is not a registered scale` on render. `MealImpact`
additionally described its meal markers as `plugins.annotation` entries for
`chartjs-plugin-annotation`, which is not a dependency of this app: the dashed
"you ate here" rules its own help text tells you to look for had never once been
drawn. They render now, as native nivo `markers`.

**And one payload bug found while porting.** `GET /api/influx/intraday/:from/:to`
returns raw InfluxQL rows keyed by the measurement column (`HeartRate`,
`stressLevel`, `BodyBatteryLevel`, `BreathingRate`).  `IntradayDashboard` always
renamed them to `value`; `MealImpactVisualization` read `.value` off the raw rows,
so its chart had no y values *and* `calculateMealImpact` averaged NaN — every meal
card has always said "minimal physiological impact". One shared `normalizeIntraday()`
now, so the two panels cannot disagree about the payload again.
`MealImpactVisualization` also read `intradayData.heartRate` without a null guard,
which was a TypeError for anyone with meals logged and no sensor feed.

### Q52b — ZXing is pinned and integrity-checked

`@zxing/library` is not installed anywhere in this workspace (checked
`node_modules/@zxing` from the frontend and from the repo root, plus the pnpm store),
and adding a dependency was off the table, so it stays a CDN script — with the two
things that make a remote script survivable closed off. `utils/zxingLoader.js` (new)
owns the exact-version URL (`@zxing/library@0.19.1`), an SRI `sha384-` digest and
`crossOrigin="anonymous"` (without which the browser does not check the digest at
all), memoises the in-flight load so re-opening the scanner cannot append a second
tag, and clears the memo on failure so a flaky network retries. A blocked hash
surfaces as an ordinary load error, which `BarcodeScanner` already handles by
dropping the user into manual entry. The hash was computed from the file and
cross-checked against jsDelivr serving byte-identical content, so it pins the
canonical npm artifact rather than one mirror's copy.

**The real fix is still vendoring** — add `@zxing/library` and
`await import('@zxing/library')`, which makes it an ordinary lazy chunk, precached by
the service worker and offline-capable, with no third-party host in the trust
boundary. The loader's header says exactly what to change. Until then, bumping the
version REQUIRES recomputing the digest in the same commit; `utils/__tests__/zxingLoader.test.js`
pins the literal so a bump without a recompute fails the suite instead of silently
killing the scanner.

### The quick-add opt-in moved server-side

R115's compromise (`localStorage['fitnessgeek:quickAddNL']`) is gone.

- **`packages/schemas/fitnessgeek/userSettings.js`:**
  `ai.features.natural_language_food_logging` now defaults to **`false`** — the only
  one of the four AI feature flags that does, and commented as such so nobody
  "makes it consistent". That was the single objection R115 recorded; with the
  default off, the field that already names this feature can be both the opt-in and
  the kill switch the resolver honours. `frontend/src/services/settingsService.js`'s
  `getDefaultAISettings()` matches.
- **`utils/quickAddPreference.js`** is now a pure reader plus a migration:
  `isNaturalQuickAddEnabled(settings)` (strictly `=== true`, and `ai.enabled === false`
  vetoes it, same as the resolver), and `migrateLegacyQuickAddOptIn({ settings,
  saveAISettings })` — moves an R115 `'true'` onto the document once through
  `PUT /settings/ai`, then drops the key. It only ever migrates ON; a legacy `'false'`
  is indistinguishable from "never touched it" now and is simply discarded. The key
  survives a failed write so the next load retries; `ai.enabled === false` means the
  key is dropped *without* being honoured, since migrating under a wholesale "no AI"
  would quietly re-enable something the user switched off.
- **`pages/Settings.jsx`:** the AI Assist switch reads the loaded document and writes
  a single field through the existing `settingsService.updateAISettings()` →
  `PUT /settings/ai` → `UPDATE_USER_SETTINGS { input: { ai } }` path. It saves on flip
  rather than riding the Save bar (which posts the whole document), is optimistic and
  **reverts on failure** — a switch that says ON while the server says OFF would show
  a Food Log entry point the resolver then refuses to serve — and mirrors the new
  value into both `settings` and `baseline` so an unrelated Save or Discard cannot
  undo it.
- **`pages/FoodLog.jsx`:** reads the flag off the settings request it already makes
  for keto mode (one request, not two), starting `false` so the entry point cannot
  flash on before the answer is known.
- Both call sites run the migration, which is idempotent and self-clearing.

### Verification

Frontend `pnpm test` 129 passed / 17 files (was 92 / 14 — +37 in
`utils/__tests__/zxingLoader.test.js`, `components/__tests__/intradaySeries.test.js`,
`pages/__tests__/SettingsAIAssist.test.jsx`, and the rewritten
`utils/__tests__/quickAddPreference.test.js`). `pnpm lint` 49 warnings, down from 54,
none new (the five that went are in the deleted files). `pnpm build` clean.
`node tools/syntax-check.mjs` OK. `tools/mobile-harness --app fitnessgeek --serve
--enforce-a11y --viewports phone`: 22 scenes, 0 violations / 0 a11y / 0 page errors.
Both parity suites re-run for the schema default flip: backend `npm test` 335/335,
gateway `pnpm test -- fitnessgeek` 325/325.

The charts themselves cannot be verified in jsdom (nivo measures its container, which
is 0×0 there), so they were driven in a real browser with a throwaway script reusing
the harness's own `lib/` and fixtures: BPHRChart draws its `#0D9488` 2px line with
its `aria-label` intact, the intraday sparklines and detailed charts draw with clock
ticks, and the meal-impact chart draws with seven dashed meal markers — all with zero
page errors. Not committed; it is thirty lines of route stubs plus assertions.

### Left undone, and one thing found

- **`nivo` prop misuse on two PRE-EXISTING charts, not fixed.**
  `BPChartNivo.jsx:212` passes `pointSize={(serie) => …}` and `WeightTimeline.jsx`
  passes `pointSize` / `lineWidth` / `pointBorderColor` as functions. In @nivo/line
  0.99 `pointSize` is a plain number handed to `DotsItem` as `r = size / 2`, so a
  function yields `<circle r="NaN">` — the browser console logs
  `<circle> attribute r: Expected length, "NaN"` on every `/blood-pressure` load and
  those charts' points never render. Confirmed pre-existing (it reproduces with
  `BPHRChart` absent from the page) and left alone: it is a visual change unrelated to
  the library consolidation. `colors={(line) => line.color}` IS function-capable and
  is fine.
- **`DOCS/USER_SETTINGS_SCHEMA.md:462`** still documents
  `ai.features.natural_language_food_logging` as "default `true`". Outside this
  stream's stated file set; one word.
- **`tools/mobile-harness/apps/fitnessgeek/`** — `scenes.mjs`'s
  `page.addInitScript()` seeding of `fitnessgeek:quickAddNL` is now vestigial (it
  exercises the migration rather than the opt-in), and `fixtures.mjs` sets
  `natural_language_food_logging: true`, so EVERY fitnessgeek scene now renders the
  "Describe a meal" button, not just scene 11. Still 0/0/0. Outside this stream's
  file set.
- **`parseFoodEntry`'s gate is `!== false`, not `=== true`** (gateway
  `resolvers.js:873`). With the schema default flipped, Mongoose hydrates a missing
  path as `false`, so a real user is safe — but a caller with NO settings document at
  all still reads as enabled. Now that the flag is the opt-in rather than a kill
  switch, that asymmetry should be tightened. Gateway file, out of scope.

---

## Night 2 — 2026-09-06 — R128: the R124 points-never-render nivo bug, fixed

Picked up R124's left-behind finding: `BPChartNivo.jsx` and `WeightTimeline.jsx` passed
`pointSize` / `lineWidth` to `@nivo/line`'s `ResponsiveLine` as **per-series functions**. Checked
the installed version's own types (`@nivo/line@0.99.0`'s `dist/types/types.d.ts`): both are typed
as a plain `number` — `pointSize` goes straight to `DotsItem` as `r = size / 2`, `lineWidth` goes
straight to the `<path>`'s `strokeWidth` — so a function produced `<circle r="NaN">` (BP) and a
literal function reference where a stroke width belongs (Weight), and Chrome dropped both. Also
found, tracing exactly how nivo threads these props: `pointBorderColor` is genuinely
function-capable (`InheritedColorConfig`), but nivo calls it with the **point** datum, not the
series — `WeightTimeline`'s `(line) => line.color` was really reading `point.color` (already
stamped to the shared static `pointColor` by the time the border function runs), so every
series' "ring" came back the same flat background-paper color as its own fill. And `BPChartNivo`'s
`pointBorderColor={{ from: 'serieColor' }}` was a typo — the real per-point field `@nivo/line`
sets is `seriesColor` (plural), confirmed against `Point.seriesColor: string` in the type defs and
against the one place in the bundle that actually builds these objects — so that lookup always
returned `undefined` and the border was invisible regardless of the NaN bug. Same typo, same
fix, in `WeightTimeline`'s `sliceTooltip`: `point.serieColor` / `point.serieId` → `seriesColor` /
`seriesId`, which is why the tooltip's legend swatch and series label were always blank.

**The fix, not a workaround.** `pointSize` can't vary per series in this nivo version — it's one
number for the whole 'points' layer (confirmed by reading how the bundled `Points` component
applies it: a single value taken once, not resolved per point). Neither can `lineWidth` for the
`'lines'` layer. Rather than pick one static size and lose the "reference bands get no dots" /
"only the Actual series gets a dot" distinction the original functions were reaching for, both
components now draw their points with a **custom layer** — the same pattern the files already use
for their dashed reference/goal lines (a function in the `layers` array reading `points`/`series`
from nivo's own computed context and rendering raw `<circle>`/`<path>` elements). `'points'` is
removed from `layers`; the custom layer filters by `seriesId` and renders exact-radius circles
using `point.color`/`point.borderColor` — which are still computed correctly from the (now fixed)
`pointColor`/`pointBorderColor` props regardless of whether the built-in `'points'` layer consumes
them. `lineWidth` turned out to be dead in `BPChartNivo` already (`'lines'` was never in its
`layers` list — the two custom path layers draw the real strokes), so it's now just a
type-correct static `2.5`. In `WeightTimeline`, `'lines'` **is** active and shared across all
three series, so per the brief's own suggested compromise the static value is the max of the two
originals (2.5, was 2/2.5) — the Goal line is 0.5px heavier than before, the only visual delta
from this whole fix that wasn't a pure bug repair.

**Decisions made on Chef's behalf:**
- Custom points layer over "split into two `ResponsiveLine`s": trivial for neither file (both
  layer arrays intermix reference/goal lines with the real series against one shared scale), and
  the custom-layer pattern was already established in both files for the same reason.
- Fixed the `serieColor`/`serieId` typos (BPChartNivo's `pointBorderColor`, WeightTimeline's
  `sliceTooltip`) even though the brief named only the function-vs-number defect — leaving them
  would have made pointBorderColor's fix invisible (a NaN-free but colorless/borderless dot is
  still not "rendering" in any useful sense) and the tooltip fix is one file, two words, zero risk.

**Verification:** `pnpm test` 140 passed / 19 files (R124 baseline was 129/17; the two new files —
`BloodPressure/__tests__/BPChartNivo.test.jsx`, `Weight/__tests__/WeightTimeline.test.jsx`, 3 tests
each — account for +6/+2; the remaining +5/+0 predate this stream, from other Night 2 work already
landed in this tree). Each new test mocks `@nivo/line`'s `ResponsiveLine` to capture props (asserts
`lineWidth` is a finite number, `pointSize` is never a function, `pointBorderColor` is
`{ from: 'seriesColor' }`, `colors` legitimately stays a function) and separately invokes the
custom points-layer function with a synthetic point set to prove it renders finite, positive `r`
only for the real series (Systolic/Diastolic; Actual) and none for the reference bands / Goal /
Projection — jsdom can't paint the real chart (nivo measures its 0×0 container there), so this
is the direct substitute the brief called for. `pnpm lint` 49 warnings, same count as R124 left,
none new. `pnpm build` clean, bundle sizes unchanged within noise (PWA precache 2523.50 KiB vs
R124's 2523.29 KiB). `node tools/syntax-check.mjs` clean over 847 files. Mobile harness
(`--app fitnessgeek --serve --enforce-a11y --viewports phone`): 22 scenes, 0/0/0, unchanged.

Also driven in a real browser (Playwright via the mobile harness's own `lib/`, throwaway script,
not committed): `/blood-pressure` painted 8 circles at `r="2.5"` (phone viewport, so the old
`isMobile ? 5 : 7` branch), `/weight` painted 24 circles at `r="3"` for the Actual series — no
`r="NaN"`, no console errors on either page.

**Left, with reasons:**
- None of this touches `BPCategoryDistribution.jsx`'s pie chart, `@nivo/pie` types were not
  audited — out of scope (the brief named BPChartNivo/WeightTimeline specifically, and the pie
  points R124 saw on `/blood-pressure`'s circle count are unrelated, incidental circles from that
  component, not this bug).

## 2026-09-16 — describe-and-log reached the UI, and three bugs under it

`POST /api/logs/describe` and everything behind it landed on 2026-09-15 and **nothing in the
frontend called it for a day**. Both the search box and `SearchBar`'s default placeholder
invited you to "describe your meal" and then ran a search. Wired `e5aa9c12`:
`foodService.describe()`, `useFoodLogging.describeMeal`, and an offer pinned above the search
results with Enter bound to it (Enter used to re-run the deep search, which was only ever
impatience — wave two already fires 400 ms after you stop typing).

Three defects came out of taking it to the real stack, and each is the kind that survives a
green test suite.

**1. The gateway rejected every call.** `DISH_ESTIMATE_SCHEMA` and `DISH_JUDGE_SCHEMA` were
raw JSON Schema; aiGeek's door validates `schema must be { name, description?, schema }` and
answers **400 INVALID_SCHEMA**. So describe-and-log had never once worked in production. The
unit tests mock `aiGeekClient` at the boundary *below* the envelope, so the shape was never
shown to the real validator — `aiFoodService.test.js` now asserts it against the door's own
rule, which needs no network. (`03c18757`)

**2. The log line that would have said so was empty.** pino takes the object FIRST.
`logger.error('msg', { status, code })` silently drops the fields, and **175 call sites** in
this backend were written that way — 123 with object literals, 52 passing a bare `Error` as
`logger.error('msg', error)`, which loses the stack. The failure read
`{"level":50,"msg":"aiGeek feature call failed"}` with nothing else. After the swap the same
line read `"status":400,"code":"INVALID_SCHEMA"` and named the bug outright. (`6c034e85`)

**3. The model cannot express uncertainty.** Asked for a genuine range, `allam-2-7b` returned
`0–1000` for pancakes and `0–2400` for nachos — zero lower bound, upper exactly twice the
estimate. §3.8's spread threshold passes on that and the portion question would have offered
"Smaller · ~0 cal". `usableRange` now refuses a range whose low is not above zero, whose high
is not above the low, or that does not contain the logged value. (`0e9dac7b`)

**How to verify this end to end** (the only thing that found any of it): connect to Mongo
first, use a scratch user id, delete its rows after. A script that imports the service without
`connectDB()` buffers every query for 10 s and the whole feature looks like an AI outage —
that misread cost a detour. With the connection, the three canonical lines log in ~0.5–1.2 s,
the nachos stay ONE entry, and the breakfast/lunch line splits across two meals.

**Also fixed, found by the harness scene rewrite:** logging a saved meal returned no log ids
(`addMealToLog` has always returned them), so it had no undo; and callers paired items to ids
by index, which mis-attributes as soon as one item writes several logs — undoing a row after
a meal deleted somebody else's food. `logItems` now returns `perItem` alongside the flat
`logIds`. (`cc11c6f9`)

**Harness scene 11** drove the deleted quick-add sheet and had been **skipping** since
2026-09-14 — `setup` returning false is a skip, not a failure, so the run kept saying PASS
while one scene covered nothing. It now drives the real path, and finding it immediately
surfaced a missing `aria-label` on the search bar's clear button (it only renders once the box
has text, which is why nothing had caught it). 22 scenes, 0/0/0.
