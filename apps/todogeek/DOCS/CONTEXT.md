# TodoGeek — Project Context

Current state reference for development work. Update this when architecture, data models, or feature status changes significantly.

> Renamed from BuJoGeek on 2026-10-10; older docs/logs under ARCHIVE use the old name.

> What is true today. The retired screens' history (blocked tasks, Collection/Habit/Template/Journal prose, the 2026-09-05 going-over, the AI weekly review, R125, the old bundle tables) was moved verbatim on 2026-11-28 to `DOCS/ARCHIVE/CONTEXT_HISTORY_2026-09_to_11.md`.

Amended 2026-09-05: first-load pass — routes are now `React.lazy`, `manualChunks` is a
path-matching function, and the markdown renderer loads on demand. Entry chunk 1605 → 449 kB,
`/today` 1606 → 1324 kB. See "Frontend — Bundle" below before touching `frontend/vite.config.js`
or adding a heavy dependency.

Amended 2026-09-29: **Phase 1 "stupid simple" + the Red Pen identity** (`DOCS/SIMPLE_PLAN.md`,
its "As built" section is the record). Routes are now Today / Upcoming / Done / Search; every other screen
redirects to `/today` (its code and data untouched until Phase 4). All four views read `allTasks` through
`context/PenContext.jsx` and slice it in `utils/penViews.js`. Pinned tags are gone (2026-12-05, see the
"Tag filter" paragraph below); `appPreferences.todogeek.pinnedTags` is no longer read. The Routes and Keyboard lines below are current, and so is the rest of
this file; the history of the retired screens moved to `DOCS/ARCHIVE/CONTEXT_HISTORY_2026-09_to_11.md`.

Amended 2026-10-01: **Private tasks** — see "Private tasks" under Data Model. Gateway first
(`Task.private`), then the UI (`context/PrivacyContext.jsx`, `components/pen/PenRow.jsx`).

Amended 2026-10-29: **Today drag-to-reorder** — per-day manual order for Today and Anytime; gateway
`dailyTaskOrder` query and string ids in `TaskOrder`. See "TaskOrder" under Data Model.

Amended 2026-11-16: **Tablet layout (wave 3, local, not deployed)** — `hooks/useTodoLayout.js` decides the
layout from the suite's `useFormFactor` (pointer first, then size) instead of MUI's `md` (which called an
800 px portrait tablet a phone). Phone: unchanged (tab bar + drawer, docked add box, Reorder toggle, sheet
editor). Tablet (600–1199 px, or any touch tablet): `GeekNavRail` from the ONE items array in `navConfig.jsx`
via `useGeekNavSlots` in `AppShell.jsx` (`MobileTabBar.jsx` is gone; reminders stay in the account menu);
page column 640 px (`PenPage`, on `GeekContentColumn`; 720 on desktop); a row's time follows its words
(`PenRow inlineWhen`, `data-row-when="inline"`); grips always on. Portrait tablet: add box docked at the bottom
beside the rail (`left = useGeekShell().leftInset`), as wide as the column; editor is the (600 px, centred)
`GeekSheet`. From 1024 px (landscape tablet, desktop) Today is `GeekTwoPane` — list | the open task's editor
(`usePenRows(order, { pane: true })` returns `detail`); Upcoming/Done/Search keep the inline editor. A failed
load wider than a phone is `GeekLoadError`. Tests: `__tests__/tablet/` (`device.js` fakes size + pointer;
`__tests__/setup.js` makes jsdom a 1280x900 desktop). Harness scenes `70`–`73`.

Amended 2026-11-29: **One list, one flag** (`DOCS/UX_REVIEW_2026-11-29.md`, Chef's answers). (1) A task
typed without a date has NO date (`toCreateInput(..., { undated: true })` in `@geeksuite/task-grammar`;
opt-in, so StartGeek, GeekDay and NoteGeek still send today) and sits in Today's one list until done; only a
dated task can be late, and late rows are shown in place under "N late" with **Remove dates** for several
(`PenContext.removeDates`; it was "Move all to today"). No Anytime section, no carried-over fold. A note,
an event and a repeat still get today. (2) Priority is one flag: `isImportant(task)` in `utils/penViews.js`
is priority 1 or the old `!` kind; `utils/parseTaskInput.js` settles the shared grammar's three levels into
it (`!high` or a leading `!`; `!medium`/`!low` set nothing); the editor has one "Important" tick box. The
`?` `>` `<` glyphs and the Medium/Low bars are not drawn (data untouched). (3) The saved manual order
stays from day to day (gateway `taskService.findOrderDoc`). (4) StartGeek's glance lists undated pending
tasks in `tasks.due` (`graphql/glance/resolvers.js`). (5) Phone: a one-line date header
(`DeskDate compact`), a one-line empty add box, no hamburger drawer (`phoneDrawer: false`); Done has no
search box (Search covers it). Where an older section below says Anytime, "carried over", "Move all to
today" or three priorities, read this paragraph.

Amended 2026-11-29 (overnight, `DOCS/OVERNIGHT_2026-11-29.md`): **Repeats and reminders made obvious.**
Repeats: plain words in the shared grammar (`every day|weekday|monday|2 weeks|month …`, first or last words
only); a Repeats menu in every task's editor (`utils/repeats.js`, `editorForm.repeatChoiceOf/ruleForChoice`;
a change to the repeat saves ALL_INSTANCES; an override row shows no menu); a ↻ on repeating rows; "Done.
Next: Mon 30 Nov" (`PenContext.nextOccurrence`). Gateway: `expandableRule` (BYDAY on the local calendar for a
timed zoned series) and `shiftSeries` rounding to UTC midnight when a series goes date-only. Reminders: a bell
on timed rows when this device is subscribed and a once-per-device offer to turn them on
(`hooks/reminderStatus.js`, `components/pen/ReminderOffer.jsx`, localStorage `todogeek:reminder-offer-done`);
Done/Tomorrow notification buttons open `/today?task=<id>&act=…`, handled in the app
(`hooks/useNotificationAction.js`), never written from the worker. Also: a passed time is grey; tag chips only
on Today and Upcoming (Done/Search clear the filter); Upcoming has a day line on a phone and the add box
(`components/pen/AddDock.jsx`); editor tag chips (`penViews.tagSuggestions`); the move sheet is ruled paper; the
add box has no Private button (type `(private)` or use the editor). Where a section below says the add box has
a Private tick box, or that Repeats shows only on a repeating task, read this paragraph.

Amended 2026-12-05: **Tag filter** (`components/pen/TagFilter.jsx`; Chef: "that pinned tag thing … can go. I
like the concept of filtering by tag or by tag/tag/..."). The pinned chips, `usePinnedTags` and the pin sheet
are removed; nothing is managed. A tag now covers what is beneath it (`penViews.hasTag` uses the suite's
`isUnder`): `#home` shows a task tagged `home/garage`, and `house` is never over `houseboat`. The row on Today
and Upcoming: with nothing chosen, the six busiest top-level tags (by open tasks) and "All tags…", which opens
every tag as a tree with counts; with a tag chosen, "All", one chip per level of the path (the level that is on
goes back up one), then the tags inside it. No tags at all, no row. The tree is `penViews.tagForest`
(`@geeksuite/tags` `tagTree`). Where this file or `SIMPLE_PLAN.md` says "pinned", read this paragraph.

Amended 2026-12-05: **Tags from the rest of the suite** (`context/SuiteTagsContext.jsx`, mounted inside
`PenProvider` in `App.jsx`). Two gateway reads, `suiteTags` and `taggedAcross` (`graphql/suiteTagQueries.js`),
both `errorPolicy: 'ignore'`: a failed read is an empty answer and no message, because the task list must not
depend on either (server-down plan). (1) **Tags to offer when writing** (`useTagOptions`): this list's tags, most
used first, then the suite's. The editor's tap-to-add chips are the first eight. The add box completes a tag as
it is typed: `#` offers the top five, more letters narrow (`#ro` finds `house/roof`), a tap or Tab puts one in,
Escape puts the offer away (`utils/tagComplete.js`). (2) **"Also tagged"** (`components/pen/AlsoTagged.jsx`):
with a tag filter on, one line under the filter row, "Also tagged: 3 notes · 2 things", for NoteGeek and
ThingGeek items under that tag or anything inside it; a tap opens the list and each line is a link to the note
or the thing in its own app. Nothing found, no line. A component rendered without the provider (a page test)
gets the same empty answer.

Amended 2026-10-01: **Tags follow the suite standard** (`@geeksuite/tags`, `DOCS/TAG_STANDARD.md`) —
lowercase kebab-case, `/` nests. The add box reads `#tags` with the suite's one reader
(`findTagTokens`, hex-colour skip off): `#GeekSuite` saves `geek-suite`, `#home/garage` is one nested tag
(so `#work/tomorrow` with no space is a tag, not a date), and `C#`, `a#b`, `#1` are no longer tags. The
underline still sits under the token as typed. The editor's Tags field, pins
(`appPreferences.todogeek.pinnedTags`, normalized on read and on the next pin), the tag filter and the pin
picker all compare in the standard spelling. The gateway normalizes every write and reads legacy spellings
until `scripts/migrate-tags-kebab.js` runs (prod had 7 camelCase tags on 121 tasks).

---

## Project Overview

**todogeek** is a daily-driver todo app: four tabs (Today, Upcoming, Done, Search) under the "Red Pen" identity (`DOCS/SIMPLE_PLAN.md`, "As built"). Tasks, tags, recurrence, reminders, private tasks, manual order for Today.

Part of GeekSuite. Authenticates via `@geeksuite/auth` (basegeek SSO). **All data flows through Apollo to the basegeek GraphQL gateway** — the local Express backend serves only static files, the SSO proxy, `/api/me`, and `/api/health`. The todogeek data layer lives in `apps/basegeek/packages/api/src/graphql/todogeek/`.

---

## Tech Stack

**Frontend:**
- React 18 + Vite + VitePWA
- Material-UI (MUI) v5 (`@mui/material ^5.18` in `frontend/package.json`; this line said v7 until 2026-11-15), Framer Motion, Lucide icons
- Apollo Client (GraphQL), React Router v6, date-fns

**Backend (local, thin):**
- Express, ES modules; SSO proxy + static serving only
- pino + pino-http

**Data layer (in basegeek):**
- Mongoose models + services + GraphQL typeDefs/resolvers under `graphql/todogeek/`
- Jest + mongodb-memory-server tests in `packages/api/src/__tests__/todogeek*.test.js`
  (`node --experimental-vm-modules node_modules/jest/bin/jest.js todogeek --runInBand`)

**Infrastructure:**
- Single Docker container `todogeek` (port 5005); React build served by Express
- basegeek GraphQL gateway at `GATEWAY_URL` (`host.docker.internal:4100`)

---

## Routes

| Route | View |
|-------|------|
| `/` | Redirect → `/today` |
| `/today` | Desk-calendar date, pinned tags, the add box, carried over (collapsed), today, Anytime |
| `/upcoming` | The next 14 days as a timetable (empty days skipped), then Later by month |
| `/done` | Finished tasks by day, searchable; the square un-completes |
| `/search` | Every task, open or done (`?q=`) |
| `/review` `/plan/*` `/templates/*` `/tags` `/collections/*` `/habits` `/journal` `/settings` `/tasks/*` … | Redirect → `/today` (`RETIRED_PATHS`, `components/layout/navConfig.jsx`) |
| `/login` | Login (SSO splash) |

Keyboard: `j/k` move, `x` done, `t` tomorrow, `d` pick a date, `e`/Enter edit, Alt+↑/↓ reorder (Today
only) (focus follows the task id, `hooks/useRowKeys.js`); `g→t/u/d/s` chords; `/` and `Cmd+N` the add box; `?` help. Phone: swipe right done,
left tomorrow, long left pick a date (`hooks/useSwipe.js`).

---

## Data Model (gateway: `graphql/todogeek/models/`)

### Task
```
content, signifier,
status (pending|completed|cancelled|blocked|migrated_back|migrated_future),
dueDate (UTC midnight = date-only; non-midnight = carries a due time),
priority (1=High 2=Medium 3=Low, null=None), note, tags[],
originalDate, originalDueDate, migratedFrom/To, isBacklog,
completedAt, cancelledAt, blockedAt (mutually exclusive; set/cleared by
  updateTaskStatus, which reaches taskService.blockTask for 'blocked'), blockedReason (≤280 chars),
recurrenceRule (RRULE string; ONLY recurrence mechanism — recurrencePattern is a
  deprecated input shim translated server-side), seriesId, isSeriesMaster, exdates[],
collectionId (undated collection tasks are excluded from log views/carry-forward),
private (hide the words on a desktop; redacted from reminder pushes — see below),
remindedAt (push reminder dedup), remindedOccurrence (series master: the occurrence last reminded, 2026-11-28), parentTask, subtasks[], createdBy, timestamps
```
Recurring tasks are virtual: masters are expanded per view window as
`virtual_<masterId>_<epochMs>`; edits materialize overrides via editScope
(THIS_INSTANCE / ALL_INSTANCES / FUTURE_INSTANCES — the last splits the series).

Blocked ("parked") tasks, the `blockedAt`/`blockedReason` fields and the `blockTask`/`unblockTask` operations: data and `Task` fields kept, no UI (the Blocked section and dialog are deleted; the typed `~blocked` token still parses, as a `#blocked` tag with the reason in the note), and the `blockTask`/`unblockTask`/`blockedTasks` operations were removed from the gateway 2026-11-28. `updateTaskStatus(status: "blocked")` still parks a task. The original description is in the archive.
#### Private tasks — added 2026-10-01

> **Superseded 2026-11-15 (D5):** private tasks are now masked on every device, phone included, until tapped
> (`useHidesPrivate` is always true); the date sheet no longer prints private words. Where this section says
> "desktop only" or "phone: words shown", read the section at the end of this file.

Chef: a todo like "Fire Jane" should not be on a screen that is accidentally shared. **Desktop
only** — on a phone it shows normally.

- **Data:** `Task.private: Boolean` (default false). `createTask(private:)`,
  `UpdateTaskInput.private`; `null` is read as false and never stored; rows without the key
  resolve false (`Task.private` resolver). A series master's flag is copied onto its virtual
  occurrences. Old bundles never send it. The gateway commit deploys first; the UI selects
  `private` in every task query (pinned by `__tests__/graphql/taskSelections.test.js`).
- **Server-side redaction:** a private task's reminder push is `{ title: "Private task due",
  body: "Due hh:mm UTC", tags: [] }` — no content, tags or note in the payload
  (`reminderService.buildPayload`, DOCS/REMINDERS.md). (The AI weekly review, which also
  redacted private tasks, was removed 2026-11-28.) **Not** redacted:
  StartGeek's glance tasks and glance search (`graphql/glance/resolvers.js`) still return the
  words — StartGeek has no reveal UI, so hiding there is a product call for Chef.
- **Marking:** the add box's eye-slash **Private** tick box and the typed `(private)` token are
  one thing — the line is the only state (`quickAdd.setPrivateToken`); the token is underlined
  like `(daily)`. The inline editor has a Private checkbox. HelpSheet lists both.
- **Desktop = `md`+ AND `(pointer: fine)`** (`useHidesPrivate`). There, every list (Today,
  Upcoming, Done, Search — all `PenRow`) renders a private task as an eye-slash, an ink
  redaction bar (width in 8-char steps) and one button named "Private task, hidden. Activate
  to show." **The words, tags and note are not in the DOM** while hidden; the checkbox reads
  "Done: Private task". The square, priority mark, kind glyph and date stay.
- **Reveal:** click / Enter / Space on that button shows that one task in place (and the
  eye-slash becomes a "Hide private task" button; clicking the words then opens the editor as
  usual). Re-hides on that button, Escape, window `blur`, `visibilitychange` → hidden (every
  revealed task), or `REVEAL_MS` = 60 s. An open editor counts as revealed while open, and is
  `filter: blur()`-ed (not closed — the edit is kept) while the window is away. Nothing is
  persisted; a reload starts hidden. Outside a `PrivacyProvider` (mounted inside
  `PenProvider`) a row fails safe: hidden and not revealable.
- **Phone:** words shown, a small grey eye-slash before them, ", private" for screen readers.
- **Said out loud:** the add box's live region says "Added a private task."; no Pen toast ever
  echoed task words (pinned by a test). Retired screens (`TaskRow`, `TaskList`, Review…) are
- **Tests:** gateway `todogeekPrivate.test.js`; UI `utils/privateToken.test.js`,
  `pen/privateRows.test.jsx`, `pen/privateAddEdit.test.jsx`. Harness scenes `40`–`43`.

### Collection / Habit / HabitLog / Template / JournalEntry

Data kept (Mongo collections stay), no UI, and the gateway operations were removed 2026-11-28 (the `Habit`/`HabitLog` models and `habitService.getCurrentStreak` stay for StartGeek's glance; the `Collection` model stays for the collectionId ownership check). Task `collectionId` stays on the Task type. The original model descriptions are in the archive.

### PushSubscription
`createdBy, endpoint (unique), keys{p256dh,auth}` — web-push reminders; see `DOCS/REMINDERS.md`.

### TaskOrder / Template / JournalEntry
`TaskOrder`: `userId, dateKey ('yyyy-MM-dd', the client's LOCAL day), orderedTaskIds [String], updatedAt` —
unique `(userId, dateKey)`, upserted. Today's manual order (2026-10-29; rules in `DOCS/SORTING_RULES.md`
§ "Manual order (Today)"):
- **Read** `dailyTaskOrder(dateKey: String!): [ID!]!` — the caller's own row only (`[]` signed out or none).
  `dailyTasks` still applies the same row to its own result, unchanged.
- **Write** `saveDailyTaskOrder(dateKey, orderedTaskIds)` — Today ids then Anytime ids. Validated
  (`validation.js` `saveDailyTaskOrderArgsSchema`, and again in `taskService.saveDailyOrder`): `dateKey` is
  `yyyy-MM-dd`; at most 500 ids, each a 24-hex ObjectId or `virtual_<24-hex>_<digits>`; anything else is
  BAD_USER_INPUT. Duplicates keep their first place.
- **Ids are strings** since 2026-10-29. They were `[ObjectId]`, which cannot hold a repeating task's
  `virtual_…` occurrence id, so those were dropped and a dragged repeat snapped back. Rows written before
  still hold ObjectIds; every reader goes through `String(id)`, so both read the same. No migration.
- **Frontend:** `hooks/useDailyOrder.js` (query + optimistic save, rollback + toast), `utils/manualOrder.js`
  (the merge), `pages/TodayPage.jsx` (framer-motion `Reorder` groups, live region), the grip in
  `components/pen/PenRow.jsx` (`dragListener={false}` + `useDragControls`; touch must rest `HOLD_MS` = 200ms
  first), Alt+↑/↓ in `hooks/useRowKeys.js`. PenContext now also moves `now` on at local midnight, so a page
  left open reads the new day's (empty) order. The old drag code (`components/today/TodaySection.jsx`,
  `components/tasks/TaskList.jsx` and its test, `TaskContext.saveDailyOrder`) was unreachable and is deleted.
- **Tests:** gateway `todogeekDailyOrder.test.js` (+ `goingOverGateway.test.js`'s two order cases, now
  "virtual ids kept"); UI `utils/manualOrder.test.js`, `hooks/useDailyOrder.test.jsx`, `pen/reorder.test.jsx`,
  `pen/dragGrip.test.jsx`, Alt cases in `pen/rowKeys.test.jsx`, midnight in `pen/PenContext.test.jsx`.
  Harness scenes `50`–`53`.


---


## Invariants (do not regress)

- **Ownership**: every gateway read/write is scoped by `createdBy` in the service layer (`requireUser` pattern). Cross-user ids behave as not-found. Covered by jest suites.
- **Dates**: date-only is now an explicit `hasDueTime: false` flag on the task (2026-11-15); the old rule "date-only = UTC midnight" is only the fallback for rows without the flag; date KEYS on the client use date-fns `format(date, 'yyyy-MM-dd')` (local), never `toISOString()`.
- **Sorting**: one canonical comparator (`compareTasks` in TaskContext, `sortTasks` in taskService) per `DOCS/SORTING_RULES.md`; completed/cancelled sink (cancelled last).
- **Errors**: Apollo error shapes parsed by `handleApiError`, surfaced via the TaskProvider snackbar. Status toggles are optimistic with rollback.

---

## Local Express API (all that remains)

- `POST /api/auth/*` — SSO passthrough to basegeek
- `GET /api/me`, `GET /api/health`
- Static SPA serving

Everything else is GraphQL on the gateway (`apps/basegeek/packages/api/src/graphql/todogeek/typeDefs.js`): allTasks, task CRUD + updateTaskStatus, saveDailyTaskOrder/dailyTaskOrder,
taskTags/tasksByTag, pushVapidKey + save/removePushSubscription. Also `dailyTasks`/`weeklyTasks` (GeekDay), `monthlyTasks`, `tasks`, `task`, `updateTodoPreferences`. The habits, collections, templates, journal, review-draft, blocked, subtask and migrate operations were removed 2026-11-28; the old list is in the archive.

---


## Frontend — Bundle (2026-09-05)


Every page is a `React.lazy` boundary behind one `<Suspense>` in `src/App.jsx` (fallback `RouteFallback`, which draws `PenLoading`). The original route-level write-up and the first-load and route-cost tables are in the archive.

### 2. `manualChunks` as a path-matching function, and one group that is *not* here

The object form of `manualChunks` matches by resolved module id and silently
misses CommonJS proxies (fitnessgeek's finding — its `vendor: ['react',
'react-dom']` came out as a 0.03 kB chunk). todogeek never had a `manualChunks`
at all, so it went straight to the function form. `VENDOR_GROUPS` in
`frontend/vite.config.js`:

| chunk | contents | eager? |
|---|---|---|
| `react-vendor` | react, react-dom, scheduler, react-is, react-router + `@remix-run/router` | yes (166.5 kB) |
| `apollo` | `@apollo/client`, graphql and its runtime tail | yes (221.4 kB) |
| `motion` | framer-motion / motion-dom — pulled by `packages/ui`'s `GeekAppFrame`, not by app code | yes (125.4 kB) |
| `date-fns` | date-fns | yes (46.9 kB) — via `AdapterDateFns` |
| — | `@mui/*`, `@emotion/*`, `@mui/x-date-pickers`, lucide | **unclaimed on purpose** |

**There is no `mui` group, and that is the opposite of fitnessgeek's config.**
It is measured, not assumed — same tree, four configurations:

| grouping of `@mui` | shell first load | `/today` total | entry |
|---|---|---|---|
| **none — shipped** | **1010.1 kB (gz 310)** | **1324.0 kB** | 449.4 kB |
| `@mui/system`+`utils`+`@emotion` only | 1030.6 kB (gz 317) | — | 384.1 kB |
| explicit `@mui/material|system|base|…` | 1087.4 kB (gz 335) | 1339.2 kB | 165.3 kB |
| naive `/^(@mui|@emotion)\//` | 1261.5 kB (gz 383) | 1343.4 kB | ~165 kB |

A manual chunk goes eager the moment *any* eager module reaches it, so a `mui`
group puts every `@mui/material` component the app uses **anywhere** onto the
first load — including the ones only `TaskEditor` and the date pickers touch.
Leaving `@mui` unclaimed lets rollup split it at module granularity: the shell's
components go eager, the route-only ones ride their route's chunk. No group wins
on both columns that matter.

The last row is worth keeping: `/^(@mui|@emotion)\//` also swallows
`@mui/x-date-pickers`, and because `App.jsx` wraps the whole tree in a
`LocalizationProvider`, that one lazy regex character-class drags the entire
136 kB picker tree onto the first load. Same trap, one level down.

fitnessgeek's `mui` group is load-bearing for the *opposite* reason — without a
MUI chunk boundary, rollup hoisted its chart vendors (nivo, recharts) into the
entry's graph. todogeek has no chart library. **If a heavy route-only vendor is
ever added here, re-measure before trusting this.**

The trade being made: app code changes every deploy, so the 449 kB entry
(gz 139) is re-fetched every deploy, ~284 kB of it MUI that did not change. The
explicit `mui` group would keep that slice cached across deploys at the cost of
77 kB on a cold load and 15 kB on `/today`. The one-line flip is recorded in
`vite.config.js`.


### 5. Service worker

Precache-only — `VitePWA`'s `generateSW` with the default
`globPatterns: ['**/*.{js,css,html,ico,png,svg}']` and exactly one runtime rule
(the mandatory `auth-bypass` NetworkOnly). Verified after the split: **44 hashed
`.js`/`.css` on disk, all 44 present in `dist/sw.js`'s 47-entry precache
manifest** (the other three are `index.html`, `offline.html`, `favicon.svg`).
New chunk names are covered automatically; there is nothing to maintain when the
chunk list changes.

The deploy path is safe at both ends, and neither end needed changing:

- Registered routes in the built SW are exactly two — the `NavigationRoute`
  bound to the precached `index.html`, and the auth `NetworkOnly`. A
  `NavigationRoute` matches only `request.mode === 'navigate'`, so a `<script>`
  or `<link>` request for a hashed chunk is never intercepted by it. A hashed
  URL the SW does not have precached simply **falls through to the network**.
- On the network it meets `backend/src/app.js`'s SPA fallback, which 404s any
  path with a file extension ahead of `res.sendFile(index.html)` — the
  suite-wide guard todogeek already carried before the Q53 sweep (`2d0f5a5`
  lists todogeek under "already had it"). So a stale index can never be handed
  an HTML document under a `.js` URL.
- There is no StaleWhileRevalidate asset rule at all, so there is no runtime
  cache for such a response to poison even if one arrived. That is why the
  suite's `cacheWillUpdate` requirement reads "n/a" for todogeek in
  `DOCS/PWA_STANDARD.md` §1a. **If todogeek ever adds a runtime asset rule, it
  must ship with that plugin.**

Note `vite preview` is *not* a proxy for this check: it answers
`/assets/gone-DEAD.js` with 200 `text/html`, because it has its own
unconditional SPA rewrite. The Express backend is what ships.

### 6. How to re-measure

No bundle visualizer is installed and none was added. First load is
`dist/index.html`'s `<script>` + `modulepreload` + stylesheet list, sized on
disk and gzipped with `zlib.gzipSync`. Route cost is the transitive closure of a
route's chunk over the `import "./x.js"` statements in the emitted files, minus
the eager closure. Two throwaway node scripts, no dependencies; the second is
worth rewriting rather than keeping, it is fifteen lines.

### What was left on the table

- **Apollo (221 kB) is above the router** — `main.jsx` mounts `ApolloProvider`
  around `<App/>`, so the client is on the first paint by construction.
- **framer-motion (125 kB) comes from `packages/ui`'s `GeekAppFrame`**, which
  wraps every route transition. Out of this app's reach.
- **date-fns (47 kB) is eager** because `App.jsx` wraps the tree in a
  `LocalizationProvider dateAdapter={AdapterDateFns}` and the shell formats
  dates. Moving the provider down is a tree change for ~10 kB gzipped; not worth
  it.

---

## Known Issues / Technical Debt

- TaskContext still holds dual array/object state shapes (works, but a refactor candidate).
- ~~No frontend test coverage (gateway suites cover the data layer).~~ Stale: `frontend/src` has its own test suites now (checked 2026-11-15).

---

## Environment

| Var | Notes |
|-----|-------|
| `BASEGEEK_URL` | SSO base URL |
| `GATEWAY_URL` | basegeek GraphQL gateway (compose) |
| `PORT` | Default `5005` |
| `CORS_ORIGINS`, `LOG_LEVEL` | Optional |
| VAPID keys | Live in **basegeek** env — see `DOCS/REMINDERS.md` |

Dev: backend on `5001`, frontend on `5173` (Vite).

---

---

## Wave 1 of the 2026-11 review — as built (2026-11-15, local, not deployed)

From `DOCS/NOTEGEEK_TODOGEEK_REVIEW_2026-11.md` (per-item status is in its Status section). **Deploy the gateway
first**: the new bundle sends `clientId`, `hasDueTime`, `timeZone` and `editScope`, which an old gateway rejects.
The gateway stays compatible with the live old bundle and NoteGeek's Send tasks. Gateway code is in
`apps/basegeek/packages/api/src/graphql/todogeek/`.

### Data model and contract (all additive)
- **`hasDueTime` / `timeZone` (1.1).** `Task.hasDueTime` (no default) is explicit; the gateway derives it with
  the old UTC-midnight rule when a client omits it (`effectiveHasDueTime`, used by reminders, the resolver and
  expansion). The client sends it on every write from the value's shape (`yyyy-MM-dd` is date-only, an instant is
  timed) and moves a timed value that is exactly UTC midnight one second later. `utils/dueDate.js`
  (`hasDueTime`, `dueDayKey`, `dueDayStart`) take a task and honour its flag. `Task.timeZone` (IANA) is sent on
  creates and updates that carry a recurrence rule. The gateway's daily/weekly/monthly Mongo window clauses still
  use the midnight rule (unused by the live UI, which reads `allTasks`).
- **`clientId` (1.10).** `createTask(clientId)` is idempotent: a lookup, a unique partial index
  `{createdBy, clientId}` (strings only) and an E11000 race fallback. The client always sends one
  (`utils/clientId.js`) and retries a transient failure once with the same id; a failed add's id is remembered so
  submitting the same line again is the same create. Overrides and split series never inherit a master's id.
  Writes use the opt-in `api-client` timeout (`context: { timeoutMs: 15000 }`, no default anywhere else).
- **Series.** A series master is a task that has a rule; the client `isSeriesMaster` argument is `@deprecated` and
  ignored. A status change, THIS_INSTANCE edit or THIS_INSTANCE delete on a master **acts on its first occurrence**
  (not refused); ALL_INSTANCES acts on the series. Deleting an override pushes its `originalDueDate` into the
  master's `exdates`. An ALL_INSTANCES date change shifts DTSTART, the master's due date, exdates, the late floor
  and the overrides together. A series with a `timeZone` keeps its wall-clock time across DST. Rules are refused
  when unparseable, an RRuleSet, HOURLY or finer, COUNT over 1000, INTERVAL outside 1..1000, or more than 400
  occurrences in the first year (`recurrenceRuleProblem`). `createTask` with status completed stamps `completedAt`.
- **One late row per series (D3).** Completing or cancelling an occurrence whose time has come raises
  `master.skipMissedBefore`; expansion never produces an un-materialised occurrence before it (a future
  occurrence ticked early does not). The client drops the earlier misses at once
  (`skipEarlierOccurrences`); Undo restores the row's status but not the skipped misses. Search shows a series at
  its most recent missed occurrence, else its next.
- **Bounded expansion (5.13).** `allTasks` expands yesterday to +62 days plus one carry-forward occurrence before
  and one after (a daily series is about 65 rows, not 730). Completed rows are real documents and all returned.
  This supersedes "a year either side" in `SIMPLE_PLAN.md`. Not done: incremental reads.
- **Signed out (1.12).** Anonymous TASK queries throw `UNAUTHENTICATED` instead of returning `[]`.

### Client state
- **`TaskContext`** renders nothing now (the retired screens' dialog and snackbar are gone; `filters`,
  `fetchAllTasks`, `fetchTasksForDateRange` removed; block/unblock, migrate and subtask functions kept; those and the daily/weekly/monthly fetch branches were deleted 2026-11-28).
  Writes carry a sequence counter: a read waits for in-flight writes, a read whose window overlapped a write is
  re-run (max 4), a superseded read is dropped. `fetchTasks` returns `{status: 'ok'|'superseded'|'stale'|'error'}`.
  An empty answer replacing a non-empty list is re-read once; a failed read keeps the list. Status changes are
  serialised per task and only the newest answer applies. `updateTask(id, fields, scope, { optimistic: true })`
  patches at once and rolls back on refusal (moves use it; "Move all" is parallel).
- **`PenContext`** exposes `loaded`, `loadError`, `refresh()`, `pendingTag`, `dismissPendingTag()`,
  `restorePendingTag()`. It re-reads on focus and tab return (if over 30 s old), on reconnect (over 5 s) and every
  5 min while visible. Its toasts are the only toast system (TaskContext's `error` is turned into a toast).
  Adds under a tag filter get the filter's tag (ghost chip, x to leave it off); an add that lands without it toasts
  "Added, not tagged #work." with Show.
- **Grammar (1.16)** (`packages/task-grammar`): a time after a slash date needs am/pm or hh:mm; `/mar 5` in
  November means next March (`/15th` after the 15th, next month; a typed year is kept); `/` must start a word and
  the date end one (`example.com/2024` is text); impossible days are text.

### UI
- **Editor (1.13, 3.14).** Collapsing the editor saves (a repeating task asks for scope; an emptied words field
  stays open); Escape and Cancel discard. Below `md` the editor is a `GeekSheet` bottom sheet with a sticky Save
  footer above the keyboard; autofocus only with `(pointer: fine)`. Ticking a task closes the editor first.
- **Add box (1.14, 3.17).** Clears only the line that was sent; a two-line auto-grow textarea, Enter adds, a
  parsed preview line (`addPreview.js`), Private labelled.
- **Reorder mode (3.16).** On phone the date sits under the words and the grips appear only in "Reorder" mode.
- **Private masked everywhere (D5).** See the note on the Private tasks section above.
- **Notes and events (D4).** `penKinds.applyKinds` drops notes and events from carried-over and from the to-do
  count, and the checkbox is gone, **in the display only**: events do not expire in the data. Moving the rule into
  `penViews.todaySections` is open.
- **Done ink (D7).** Done is a neutral ink on the checkbox and swipe, not the priority red; the Help sheet carries
  a priority legend. Passed times read "9am - passed"; counts are blank while loading.
- **Retired pages deleted (Phase 4).** The eight retired pages, `components/{plan,review,templates,today,tasks,
  shared,primitives,navigation}` (`components/tasks/RecurringEditDialog.jsx` too, since 2026-11-18: a repeating
  task's editor saves with two buttons, "Save this one" / "Save every one", and asks no dialog),
  `layout/PageHeader`, five hooks, `TemplateContext` and their tests are gone. Redirects remain
  (`RETIRED_PATHS`). The gateway subtask API was untouched then (removed 2026-11-28; the `subtasks`/`parentTask` fields stay). Unreachable leftovers are listed in `DOCS/SUITE_TODO.md`.
- **Shell.** Swipe actions have icons and vibrate; swipe-left is disabled on done rows; scroll resets on route
  change and when the active tab is tapped; Reminders is in the account menu; Help and Pins sheets have close
  buttons; row actions and swipe follow `any-hover` / any touch, not width. Android Back closes sheets and dialogs
  (`useBackToClose` in `@geeksuite/ui`).

### Known gaps
- ~~`editorForm.js` and `DatePickSheet.jsx` pass a bare `dueDate`~~ — they pass the task since 2026-11-29.
- ~~`utils/quickAdd.describeParse` still says Private is "hidden on a desktop".~~ Stale: it says "hidden until you tap it".
- The recurring-edit dialog's Escape discarding the edit could not be reproduced (MUI Modal swallows Escape); a
  guard was added anyway.
- Whole-page tests need the 20 s `testTimeout` raised on 2026-11-15.
