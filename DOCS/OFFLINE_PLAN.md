# Server-down plan: TodoGeek, NoteGeek, GeekDay (2026-11-30)

**Status: approved by Chef 2026-11-30, recommendations D1–D8 accepted as written.
Milestone A is being built on branch `offline-milestone-a`; progress is in §8.**
Written from a code survey of the three apps and the shared packages on 2026-11-30;
nothing was run with the server off.
FitnessGeek was surveyed too and is left out of this plan on purpose (see the end).
*(2026-12-31: FitnessGeek now uses the outbox for food logging, with a store per person; see
`apps/fitnessgeek/DOCS/STATUS_2026-12.md` section 4.4.)*

This supersedes the one-paragraph "Phase 7 — Offline-first" in
`SUITE_FORM_FACTOR_PLAN_2026-11.md` and "Tier 7.1" in
`NOTEGEEK_TODOGEEK_REVIEW_2026-11.md`.

---

## 0. The goal (Chef, 2026-11-30, after Milestone A was built)

"The power went out yesterday. I had my tablet, I did not have ANY access to my
notes. I want to be able to use these apps on a plane, I want to be able to
access them in the event of hardware failure."

Three situations, and what each asks of this plan. The plan was written around
the first one and a ten-minute fleet restart; the other two are longer and
fail differently.

| Situation | How long | What it needs | Where the plan stands |
|---|---|---|---|
| **Power out, box off** | hours | Open and read on a device already in hand. | Milestone A. Built; on no device until it is pushed and each app has been opened once on that device with the server up. |
| **A plane** | hours, known in advance | Read **and write**. A way to see, before leaving, that the device holds everything. | Writing is Milestone B, so B is not optional. The "is it all here" readout is not in the plan (D11 below). |
| **Hardware failure** | days to weeks | Read and write for as long as it takes. The device may now hold the newest copy of something. Getting the data off the device if the server never returns. | Reading is A. Three gaps, below. |

What the long cases change:

1. **A dead box hangs; it does not refuse.** Requests wait for the timeout
   instead of failing at once. A captive portal (plane or hotel Wi-Fi) answers
   every request with a web page. Neither was in the first browser check; both
   are checked in §8.
2. **A server restored from a backup is older than the device.** Backups are
   nightly. Today the server's answer replaces the device copy, and
   `syncLibrary` removes the body of any note the server no longer lists. So a
   note written after the last backup, which the tablet still holds, is
   deleted from the tablet the first time it reaches the restored server. That
   is the one case where the device copy is the only copy, and the plan loses
   it. (D9.)
3. **The device copy is for access, not a backup.** It leaves out sketches
   older than 90 days that are not pinned (D2), archived notes, and locked or
   encrypted notes (D6). After a hardware failure those wait for the restore.
   (D10.)
4. **A queue that waits for weeks** (Milestone B) must survive an expired
   session and a closed app, and say how old it is. §5 already says so; it is
   now a requirement, not a risk.

### New decisions (all four accepted as recommended, 2026-12-01)

| | Question | Recommendation |
|---|---|---|
| D9 | The server comes back older than the device (restored from a backup). | Two parts. A guard: when the server's newest note is older than the newest one this device read from it before, stop removing anything from the device and say so in the status line. And "Save a copy of the notes on this device" (one file) in NoteGeek's settings, which works with the server down. |
| D10 | Keep more sketches on the device now that outages may be long? | Drop the 90-day rule; keep sketches newest first until the 300 MB is used. Pinned ones first, as now. |
| D11 | A readout of what is on the device, to check before a flight. | Yes: in each app's settings, "On this device: 412 notes and 38 sketches, read at 2:02 PM. 12 sketches not kept." and a "Read everything now" button. |
| D12 | Order. | Push Milestone A now (it is on no device until then), drill it, then Milestone B. D9–D11 are each under a day and go in before B. |

---

## 1. What "functional" means

The server is unreachable: the box is off, the fleet is restarting after a push, or
the device has no signal. For an app that has been opened at least once on that
device while the server was up:

| | Must work | Will not work until the server is back |
|---|---|---|
| **All three** | Opens without asking to sign in. Draws the last saved copy at once, with a line saying when it was saved and how many changes are waiting. Changes made while down survive a reload and a closed app, and send themselves when the server returns, once each. | First-ever open on a device. Signing in or out of a different account. |
| **TodoGeek** | Today, Upcoming, Done, Search. Add, tick, edit, move, delete, reorder Today. | Reminders for tasks that have not been sent yet. `+note`. Push on/off. |
| **NoteGeek** | List, tags, open any text note and the sketches kept on the device. Create and edit text notes and sketches. Pin, archive, delete. A plain word search over what is on the device. | Search by meaning, Related notes, handwriting transcription, Compose, Fold in, Diagram, version history, tag rename, purge. |
| **GeekDay** | Today and this week: tasks and the ink page. Tick, add, move. Ink survives a reload. | Circle-ink-to-task (it needs the AI reading). Days never opened on this device. |

A change that the server refuses when it is finally sent is never dropped quietly.
It stays on the device, marked, until Chef deals with it.

---

## 2. Where the apps are today

| | Cold open, server down | Kept on the device | Safe to send a write twice? |
|---|---|---|---|
| TodoGeek | Shell, then "Couldn't reach your list" | Nothing. The list lives in React state (`TaskContext.jsx:282`). | Creates yes (`clientId`, unique index). Edits are last-write-wins. |
| NoteGeek | Sign-in splash | Unsaved editor drafts only (`utils/draftStore.js`, IndexedDB) | Edits yes (`baseUpdatedAt`, conflict dialog). A second `createNote` makes a second note. |
| GeekDay | Sign-in splash | Nothing. Unsaved ink is queued in memory (`store/dayNoteStore.js`). | It writes TodoGeek tasks and NoteGeek notes, so it inherits both answers. |

Facts the plan rests on:

- **All three use one gateway and one Apollo factory** (`packages/api-client`,
  `createApolloClient`). The cache is memory-only and the apps mostly read with
  `no-cache` into their own state, so turning on Apollo cache persistence would
  change nothing. The saved copy has to be written by the apps at their own load
  points.
- **Each app is its own origin**, so each has its own device storage. A task added
  in TodoGeek while the server is down will not show in GeekDay until it has been
  sent. This plan does not try to fix that.
- **The shells already load.** All three precache their JS, CSS and fonts. What
  fails is everything after the shell.
- **TodoGeek and the auth package already survive an unreachable server** at
  sign-in: `sessionKeeper.js` keeps the last known user. NoteGeek
  (`store/authStore.js:11`) and GeekDay (`App.jsx:57`) call `getMe()` themselves
  and treat a network failure as signed out. `SUITE_TODO.md` already lists this.
- **"Server down" is not "offline".** `navigator.onLine` stays true when only the
  server is down. NoteGeek's "offline" wording keys on it; everything in this plan
  keys on whether requests succeed.
- **The sketch editor (tldraw) loads its icons, fonts and translations from
  `cdn.tldraw.com`** in both NoteGeek and GeekDay; no `assetUrls` is set anywhere.
  Fine when only the server is down, unknown with no signal.

---

## 3. Design

### 3.1 One shared package: `packages/offline`

Three small parts, no React in the core, so they can be tested like
`sessionKeeper.js` is.

1. **Saved copy** — an IndexedDB store per app, one database per user id. An app
   writes what it just loaded and reads it back before it asks the network. Every
   record carries the time it was saved. Asks the browser to keep it
   (`navigator.storage.persist()`), since an evicted store is a silent loss.
2. **Outbox** — an ordered list of changes waiting to be sent.
   - Each entry has a `clientId`, the operation, its variables, and the local id
     of anything it depends on.
   - Sent one at a time, in order, when the server is reachable again: on the
     first request that succeeds, on `online`, on return to the app, and on a
     backing-off timer.
   - A network error, timeout or 5xx keeps the entry and tries later. A 401 waits
     for the shared token refresh (the one in-flight refresh the suite already
     uses, so a replay cannot trip refresh-reuse revocation).
   - Any other refusal parks the entry as "needs attention". Parked entries never
     block the ones behind them unless those depend on the parked one.
   - When a create is answered, the server's id replaces the local id in every
     later entry and in the saved copy.
   - One sender at a time across tabs (Web Locks).
3. **Reachability** — one yes/no fed by request outcomes and by the auth
   package's `connectionProblem`.

One component in `packages/ui`, `GeekSyncStatus`: "Can't reach the server. Showing
your list from 14:02. 3 changes waiting." Styled through each app's theme.

**Signing out with changes waiting** asks first. **A session that ended during a
long outage** keeps the outbox and sends it after the same user signs back in. A
different user never sees it.

### 3.2 Phase 0 — get past sign-in (all three)

- NoteGeek and GeekDay move onto `createSessionKeeper`.
- With a cached user, draw at once and check `/api/me` behind it. Today the first
  paint waits for that check, up to 15 s when the request hangs. This is a change
  in `packages/auth`, so it reaches every app (decision D4).
- Self-host tldraw's assets and precache them (NoteGeek, GeekDay).
- Replace `navigator.onLine` wording in NoteGeek with the reachability signal.

### 3.3 Phase 1 — show the saved copy (read-only)

- **TodoGeek.** Save the `allTasks` answer and the Today order after every good
  load; start `TaskContext` from the saved copy. All four views slice that one
  list and search already runs on the device, so this is the whole job.
  "Couldn't reach your list" remains only for a device with no saved copy.
  *To check:* how far ahead the server expands repeating tasks, since that is as
  far as Upcoming can show.
- **GeekDay.** Save day tasks, week tasks and the day note per date as they load.
  On each good open, also fetch the rest of this week so the days are there.
- **NoteGeek.** The list carries previews, not bodies, so bodies have to be
  fetched ahead of time.
  - A background pass walks `notesPage` newest-changed first and fetches the body
    of any note whose `updatedAt` differs from the saved copy. No "changed since"
    query exists; the walk is enough for a library this size and also finds
    deletions.
  - All text notes are kept (100 k characters each at most). Sketches run up to
    5 MB, so they need a rule (decision D2).
  - The tag tree, counts and titles are worked out on the device from the saved
    notes. A plain word search over saved titles and bodies stands in for the
    real search, and says that is what it is.
  - *To check before building:* how locked and encrypted notes are stored. Their
    bodies stay off the device until that is known (decision D6).

### 3.4 Phase 2 — queue the writes

**Gateway first, in its own push, confirmed live before any UI that uses it**
(the suite's rule for new fields):

- `createNote` accepts `clientId`, with the same unique partial index
  `createTask` has. This also closes review item 1.10 for notes.
- GeekDay's day note is created with a fixed `clientId` built from the date, so
  two devices can no longer both create the same day's page (a "known limit" in
  `apps/geekday/DOCS/CONTEXT.md`).
- *To check:* that ticking the same `virtual_` occurrence twice cannot make two
  override rows (`Task.js` has an override index; confirm it covers this).

**TodoGeek** — the four task mutations and the Today order, all through
`TaskContext`:

- Add shows the task at once under a local id, marked as waiting.
- Tick, edit, move and delete apply to the saved copy at once and queue.
- Repeating tasks: an occurrence's `virtual_…` id is already stable, so the tick
  or move is queued as it is and the server makes the real row on replay; the
  existing `aliases` map is saved alongside. A new repeating task made while down
  shows as one waiting row and its occurrences appear after it is sent.
- A delete answered "Task not found" on replay counts as done.
- Conflicts: decision D3.

**NoteGeek** — the editor is the one write path that matters
(`NoteEditorPage.jsx`):

- The draft store becomes the outbox's note entries: one pending save per note,
  newest wins, as now. The difference is that they are sent on app start and when
  the server returns, not only while that note is open.
- A new note made while down gets a local id and its own route, and moves to the
  real id when the create is answered.
- A save the gateway answers with CONFLICT is parked. The note shows a mark in
  the list, and opening it brings up the existing Keep mine / Use theirs / Keep
  both dialog. Nothing is resolved automatically.
- Pin, archive and delete queue. Everything in the right-hand column of §1 is
  switched off with a one-line reason while the server is unreachable.
- Handwritten journal tasks to TodoGeek already carry a fixed `clientId`; they
  queue as they are.

**GeekDay**:

- Tasks use the same queued operations as TodoGeek, from one shared definition,
  so the two apps cannot drift.
- The ink queue in `dayNoteStore.js` is saved to the device. Its conflict flow
  stays as it is.
- Circle-ink-to-task is switched off while unreachable.

### 3.5 Phase 3 — prove it

- Unit tests for the outbox: order, id replacement, parked entries, send-once
  after a lost answer, two tabs. Each test is shown red with the fix reverted.
- Harness scenes per app with `/graphql` and `/api` blocked: cold open, make
  changes, reload, unblock, confirm everything arrived once. These are the
  "offline" state scenes the form-factor plan already asks for.
- A real drill, on Chef's say-so: stop the gateway for ten minutes and use the
  three apps on the phone and the tablet (decision D7).
- Docs: amend `GEEKDAY_SPEC.md` §3 and §6 and `PWA_STANDARD.md` §4, both of
  which rule this out today; update the three `CONTEXT.md` files.

---

## 4. Order and size

Sizes are estimates at agent pace, not measured.

| Step | What | Size |
|---|---|---|
| A1 | Phase 0, all three | ½ day |
| A2 | `packages/offline`: saved copy + reachability + `GeekSyncStatus` | 1 day |
| A3 | Saved copy: TodoGeek | ½ day |
| A4 | Saved copy: GeekDay | 1 day |
| A5 | Saved copy: NoteGeek (body sync, local tags and search) | 2 days |
| **Milestone A** | **All three open and read with the server down** | **about 1 week** |
| B1 | Outbox in `packages/offline` | 1–2 days |
| B2 | Gateway: `clientId` on `createNote`, override check | ½–1 day |
| B3 | TodoGeek writes | 2–3 days |
| B4 | GeekDay tasks, then ink | 1–2 days |
| B5 | NoteGeek writes | 3 days |
| B6 | Phase 3: scenes, drill, docs | 1–2 days |
| **Milestone B** | **All three accept changes with the server down** | **about 2 more weeks** |

Milestone A needs no gateway change and is useful by itself: every push to main
restarts the fleet, and after A that restart stops looking like an outage.

TodoGeek goes first in B because it has the one choke point and the server
support already exists; the outbox is proven there before NoteGeek's larger
editor depends on it.

Each step lands as its own commit. A change to `packages/auth`,
`packages/api-client`, `packages/ui` or the new package runs every app's suite
before the push, and a gateway change runs the full api suite.

---

## 5. Risks

- **The browser evicts the store.** Asking for persistent storage lowers the
  odds; an installed PWA is usually granted it. The outbox is the part that must
  not be lost, so its size and age are shown in the status line.
- **A long outage ends the session.** Covered in §3.1; needs its own test.
- **Old tabs.** An open tab from before a deploy keeps running old outbox code.
  Entries carry a format version, and a newer worker refuses to send what it
  cannot read instead of guessing.
- **Notes at rest on a phone.** Today note text lives on the server only. After
  A5 a lost, unlocked phone holds the library. (The existing rule that note text
  stays on the box is about not sending it to outside AI; this is a different
  exposure, and Chef's call. Decision D6.)
- **Two devices, both edited while down.** Notes: the conflict dialog. Tasks: D3.

---

## 6. Decisions for Chef

All eight accepted as recommended, 2026-11-30.

| | Question | Recommendation (accepted) |
|---|---|---|
| D1 | Is §1 the right definition of "functional"? | Yes as written. |
| D2 | How many sketches does NoteGeek keep on a device? | Pinned, plus any opened or changed in the last 90 days, up to 300 MB; the rest show their preview and "not on this device". |
| D3 | Two devices change the same task while down. | Last one sent wins, field by field. An edit to a task deleted elsewhere is dropped with a notice. Tasks are too small to deserve a dialog. |
| D4 | Draw from the cached user before `/api/me` answers? | Yes. A signed-out user could see the saved copy for a moment before the check lands; the saved copy is theirs and is cleared on sign-out. |
| D5 | Amend `GEEKDAY_SPEC.md` and `PWA_STANDARD.md` §4? | Yes, as part of A1, so the work is not built against a spec that forbids it. |
| D6 | Locked and encrypted notes on the device? | Keep them off until their storage has been read; decide then. |
| D7 | A real outage drill with the gateway stopped? | Yes, once, after Milestone A and again after B. |
| D8 | Ship Milestone A alone first? | Yes. |

---

## 7. Left out

- **FitnessGeek.** Surveyed 2026-11-30: no saved data, day totals come from the
  server, and a replayed food log duplicates. The offline queue there was
  deferred earlier and this plan does not reopen it. `packages/offline` is built
  so it can be the fourth caller later.
- **Sharing a saved copy between apps.** Separate origins; see §2.
- **Background sync with the app closed.** Changes are sent the next time the
  app is opened.

---

## 8. Progress

**A1 — get past sign-in (2026-11-30, branch `offline-milestone-a`, not pushed).**

- `packages/auth/src/sessionKeeper.js`: with a cached user, `start()` hands that
  user over and settles at once, then checks `/api/me` behind it (D4). Every app
  on `AuthProvider` gets this. `eager: false` restores the old wait.
- NoteGeek (`store/authStore.js`) and GeekDay (`App.jsx`) now use
  `createSessionKeeper`. An unreachable server keeps the last known user; a
  device that knows nobody shows the splash with "Can't reach … right now".
  NoteGeek's first list load no longer blocks the first paint.
- `GEEKDAY_SPEC.md` §3 and `PWA_STANDARD.md` §4 amended (D5).
- **Moved to A2:** replacing NoteGeek's `navigator.onLine` wording. The session
  keeper only knows about `/api/me` at start, not about a server that goes down
  mid-session, so the wording has to wait for the reachability signal.
- **tldraw assets self-hosted (NoteGeek, GeekDay).** `src/tldrawAssets.js` in
  each app passes `assetUrls` to every `<Tldraw>` mount; the four editor fonts
  and the icon sprite are precached (notegeek 30 → 35 entries, 2.92 → 3.35 MB;
  geekday 38 → 43, 2.33 → 2.75 MB). English needs no translation file; the
  other 31 locales are not precached. Checked in a headless browser for
  NoteGeek with `cdn.tldraw.com` blocked; not checked with the service worker
  active and the network cut, and not checked in a browser for GeekDay.

**A2 — the shared package (2026-11-30).**

- New `packages/offline`: `createSavedCopy` (IndexedDB, one database per app,
  owned by one user id; a different user empties it; no user id keeps
  nothing), `forgetSavedCopy` for sign-out, `requestPersistence`, and
  `reachability` with `isUnreachable`. The `outbox` store is created now so B1
  needs no schema upgrade.
- `packages/api-client`: `reachabilityLink`, outermost in the shared Apollo
  chain, reports every GraphQL outcome. A refusal counts as reachable; no
  answer, a timeout, or 502/503/504 does not.
- `packages/ui`: `GeekSyncStatus` ("Can't reach TodoGeek. Showing your list
  from 2:02 PM." with an optional "Try now" and a waiting count for B1).
- CI runs `packages/offline`'s tests.

**A3 — TodoGeek opens to its saved copy (2026-11-30).**

- `TaskContext` writes each good `allTasks` read to the device with the time it
  was read, opens to that copy, and re-saves 800 ms after local changes once a
  fresh read has been applied. `useDailyOrder` keeps each day's order the same
  way. Signing out removes the copy.
- The page frame shows the status line while the list could not be re-read.
  It replaces the "may be out of date" toast, which left while the list stayed
  stale.
- Writes are unchanged: with the server down they still fail and roll back
  with a toast. That is Milestone B.
- *Not yet checked:* how far ahead the server expands repeating tasks (§3.3).

**A4 — GeekDay opens to its saved copy (2026-11-30).**

- `useDayTasks` and `useWeekTasks` write each good read to the device and open
  to it; a copy restored while the read fails is marked stale, and the stale
  banners now say "Can't reach GeekDay. Showing your tasks from 2:02 PM."
- `dayNoteStore` does the same for the ink page, including "this day has no
  page". Ink drawn on a restored page is saved against the version the copy
  was read at, so the existing conflict check still applies. After a save the
  server accepts, the copy is updated.
- `offline/prefetchWeek.js`: once the day on screen has loaded, the other six
  days of this week are read quietly, one request at a time. Tasks are re-read
  when the copy is over an hour old. An ink page is fetched only when a check
  without `content` (`CheckDayNote`, the same `notes` read) says it changed.
- Signing out removes the copy.
- **Not done here:** unsaved ink still lives in memory and is lost on a reload
  (B4). The week page's thumbnails are not kept. Nothing was checked in a
  browser with the server off.

**A5 — NoteGeek opens to the library it kept on the device (2026-11-30).**

- `offline/noteLibrary.js` keeps every active note's list row, the tags, and
  the bodies that belong on the device. `syncLibrary` reads the rows (no
  bodies), fetches only bodies whose `updatedAt` changed, and removes bodies of
  notes that are gone or no longer kept. It runs 3 s after sign-in, on return
  to the app, every 10 minutes, and 8 s after any write.
- **D2 as built:** typed notes always; a sketch or mind map when pinned, or
  changed or opened here in the last 90 days, pinned first then newest, up to
  300 million characters.
- **D6 as built, and what was found:** a locked or encrypted note's body
  arrives from the gateway in plain text, with no passcode and no decryption
  anywhere; the "lock" is only a flag and a notice in the viewer. Their bodies
  are never written to the device (checked on the row and again on the body
  answer). They stay in the list and open only when the server answers.
- The note list and the sidebar tags draw from the device rows until the
  server answers, and keep them when it can't: the same filter and order the
  gateway applies (`localNotes`). A list that could not be re-read shows the
  status line. Home's recent rows fall back the same way.
- Opening a note: `useDeviceNote` puts the kept body into Apollo's cache before
  the page asks, so the viewer and the editor open from it and keep it when
  the request fails. A note whose body is not kept says "This note isn't on
  this device. It will open when NoteGeek can be reached."
- A save the server accepts updates the device copy directly, so a sketch is
  not downloaded again to learn what this device sent.
- `useOnline` now also follows the reachability signal, so the editor says
  "offline · not saved" when only the server is down (the item moved from A1).
- Signing out removes the library; an expired session keeps it.
- Word search over the notes on the device (`offline/noteSearch.js`, added
  after the browser check): when the search request fails, or the server is
  already known to be unreachable, the search page answers from the device.
  Every word of the query must be in the note's title, tags or kept text; a
  note whose body is not kept matches on its list preview; a locked or
  encrypted note on title and tags only. The page says "Showing word matches
  in your notes from …". Search by meaning still needs the server.
- **Not done here:** sketch thumbnails in the list are drawn only for bodies
  already in memory; the reference pane, backlinks, Related notes, history
  and the archive and Recently deleted lists still need the server. Nothing
  was checked in a browser with the server off.
- A new note or an edit made while the server is down still fails to save
  and waits as a draft, as before (Milestone B).

**Browser check (2026-11-30), built apps in Chromium, gateway stubbed, then
`/graphql` and `/api` refused, and again answered with 502.**

- Passed for all three: no sign-in splash, the kept data on screen 220–700 ms
  after a cold start (no wait for a timeout), the status line, no uncaught
  page errors, and the shell from the service worker with the whole origin
  dead. TodoGeek: Today, Upcoming, Done, Search. GeekDay: today, tomorrow
  (from the prefetch), the ink canvas. NoteGeek: the list, tag pages, the
  sidebar tree, a typed note, a sketch. No locked or encrypted note text in
  IndexedDB or localStorage.
- It found three gaps the unit tests had not, all fixed and re-checked:
  1. NoteGeek Home showed an error on a cold start: the request failed before
     the device library had been read. `fetchNotes` now waits for that read
     (`deviceLibraryWhenRead`).
  2. `/notes/:id/edit` did not read the device copy; only the viewer route
     did. `NoteEditorPage` now calls `useDeviceNote` too.
  3. GeekDay's week page worked only if it had been opened while up. The
     prefetch now keeps the week page's own list (`readWeekTasks`).
- And one hardening: a locked or encrypted note's row is stored with no
  preview whatever the server sends. The gateway already sends null; the
  device no longer relies on it.
- Seen and left: TodoGeek's toast for a tick that fails while down reads
  "Failed to fetch" (that path is replaced in B3); "Opening the list…" shows
  for about 200 ms on TodoGeek's Upcoming behind the service worker; NoteGeek's
  editor stamp reads "saved · 2h ago" on a note opened while down, until the
  first edit turns it to "offline · not saved"; NoteGeek search and Archived
  still need the server.
- The check's scripts are scratch files, not harness scenes; §3.5's scenes are
  still to be written.

**Milestone A is built and committed on `offline-milestone-a`. Not pushed, so
not deployed.** Before a push: D7's drill on the phone and the tablet.

**Second browser check (2026-11-30), against the goal in §0: a server that
hangs, a captive portal, airplane mode.** Same built apps; the server replaced
by a socket that accepts and never answers, by one answering every request
with `200 text/html`, by a 302 to a portal, and by nothing at all.

- Airplane mode and the 302 portal passed for all three, reload and cold
  start, kept data on screen in 220–1100 ms.
- It found four failures and three smaller things. Fixed the same day:
  1. **A captive portal signed the user out of all three apps** and hid the
     kept data. `getMe()` read the portal's page as "no user". A 2xx that is
     not JSON is now "can't reach the server" (`packages/auth`), so the kept
     copy stays on screen with the line.
  2. **NoteGeek Home sat on skeleton rows for as long as the server hung.**
     Its read had no time limit and the device copy was used only after a
     failure. Home now draws the kept rows while it asks, and the read gives
     up after 15 s.
  3. **A kept sketch and the editor sat on "Loading note..." for 33 s** with a
     hung server. The editor now opens the copy it has after 4 s without an
     answer (`SEED_WAIT_MS`); the save's base check protects it, as offline.
  4. **TodoGeek and NoteGeek's lists never said they were a copy** while the
     server hung: their reads had no time limit. TodoGeek's list read now
     gives up after 20 s, NoteGeek's after 15 s, a note's after 30 s.
  5. NoteGeek's service worker kept the portal's page as an API answer. Its
     `api-cache` now stores JSON only.
  6. GeekDay flashed "Couldn't load your tasks" ahead of the kept tasks in
     airplane mode. The hooks now wait for the device read before calling a
     failed read an error.
- Re-checked in the browser after a rebuild: all six pass, no regressions
  across the 3 apps × 4 modes. Behind the portal the kept data and the line
  are on screen in 240–980 ms; with a hung server NoteGeek Home draws in
  0.3 s and says so at 15 s, the editor and a sketch open at about 4.5 s,
  TodoGeek's line arrives at 20 s.
- The re-check found one more, fixed after it and **covered by unit tests
  only, not yet seen in a browser**: the first search against a hung server
  sat on "Searching…" for good. A search with no answer after 2.5 s is now
  answered from the device while the server is still asked, and the request
  gives up at 20 s. Also from that run, same standing: `packages/user`'s
  bootstrap took a portal's page as its answer and then wrote the theme back;
  a non-JSON answer is now a failure.
- Seen and left: GeekDay's status line has a refresh icon, not "Try now"; an open typed note
  says nothing about being a copy.
- Not tested: a box that is truly powered off (the stand-in accepted the
  connection; a real one drops it, which fails sooner or later depending on
  the OS); a real phone; pressing sign-in after a portal.

**Pushed 2026-12-01** (`224a4ef2`, Milestone A with the second check's
fixes), after the mobile harness passed for the three apps with a11y enforced
(NoteGeek 798 scenes, TodoGeek 212, GeekDay 10; 0 violations). CI passed.

**D9, D10, D11 — NoteGeek (2026-12-01, branch `offline-on-device`).**

- D10: the 90-day cut-off for sketches is gone. Every sketch is wanted,
  pinned first, then the most recently changed or opened, until the 300 MB is
  used.
- D9: a kept note the server no longer lists is held for 30 days instead of
  removed (`library.held`); a kept body newer than the server's row is not
  overwritten and is recorded (`library.ahead`). A note that becomes locked
  still loses its body at once (D6).
- D9: Settings › On this device › "Save a copy" writes one JSON file of every
  body on the device, each marked kept, ahead or held, and a list of what is
  not on the device and why. It works with the server down.
- D11: the same section says how much is here and when it was read ("412
  notes and 38 sketches. Read from NoteGeek at 2:02 PM."), what is not kept
  and why, and has "Read everything now".
- **Limits:** a held note is in the file but not in the list, and cannot be
  opened in the app. A note that is "ahead" still shows the server's older
  text when opened with the server up; the newer text is on the device and
  in the file. Putting either back on the server by hand is the only way
  until Milestone B's queue exists. The file is JSON, not something NoteGeek
  can import. TodoGeek and GeekDay have no such readout: TodoGeek keeps its
  whole list by construction, GeekDay keeps this week.

**Milestone B, begun 2026-12-01 (branch `offline-on-device`, nothing of B pushed yet).**

- **B1 — the outbox** (`packages/offline/src/outbox.js`, committed). As §3.1
  describes, with these choices: the app supplies `send(entry)`; a failure is
  sorted into unreachable (keep, stop, back off 5 s / 15 s / 60 s / 5 min),
  session ended (keep, stop, `needsSignIn`), or refusal (park with the
  reason). A parked create holds back only what depends on it. `mergeKey`
  lets the newest waiting save replace an older one, but never the one whose
  request is in the air. Entries carry a format number; a build that does not
  know it leaves the entry alone. Web Locks give one sender across tabs.
- **B2 — gateway** (committed, **not pushed; it must go out and be confirmed
  live before any UI sends `clientId` on `createNote`**): `createNote` accepts
  `clientId`, unique partial index on `(userId, clientId)`, a retry returns
  the first note. Full api suite: 198 suites, 3,890 tests. Not done: GeekDay's
  day note with a `clientId` built from the date; the check that ticking one
  `virtual_` occurrence twice cannot make two override rows.
- **B3 — TodoGeek writes** (built, unit-tested, browser check running; not
  committed until it is back). Add, tick, edit, delete and Today's order: a
  write that cannot reach the server shows at once, is kept on the device and
  survives a reload; once the server is known to be down nothing is even
  tried; new writes queue behind what is waiting so the order made is the
  order sent. A read that lands while changes wait has them re-applied on
  top. A refusal on the way out is shown by name with Try again and Discard.
  Sign-out asks first when changes are waiting. A delete answered "not found"
  counts as done.
  - Found by its own tests: the queue was rebuilt whenever the Apollo client
    object changed, and a queue that has not yet read the device knows of no
    waiting changes, so a read applied just then undid them on screen. One
    queue per device store now.
  - Limits: a repeating task made while down is one waiting row until it is
    sent. An edit to a task deleted on another device is parked ("Task not
    found") for the person to discard, not dropped with a notice (D3 said
    dropped). Two devices editing the same task: last one sent wins, as D3.
    Reminders for a task not yet sent do not exist (§1).
- **B3, first browser check** (stateful stub server counting every mutation):
  kept through a reload, sent once each and in order, `clientId` de-duplicated
  a lost answer, local ids replaced, the refusal notice and the sign-out
  question all worked. It found three faults, fixed, each with a test that
  fails without the fix: (1) after a write found the server gone, nothing
  scheduled another try, so the queue waited for the 5-minute poll; a try is
  now always on the clock while anything waits. (2) A tab that lost the
  cross-tab lock was left showing "1 change waiting"; it now tries again.
  (3) Two tabs, one reloaded while down: the first tab's changes were sent
  twice (harmless on the server, but not "once"); each pass now reads the
  device again under the lock. Also: the "Can't reach" line could outlive a
  reconnect by a minute, and a tick logged a missing-field error.
  **Left:** with a server that hangs, the first add sits in the box for 15 s
  before it is queued (later ones are instant).
- **B4 — GeekDay** (built, unit-tested, not yet in a browser, not committed).
  Tasks: tick, move, undo-move and add queue through one queue shared by the
  day and week pages (`offline/taskQueue.js`), with the same operation names
  and variables as TodoGeek; reads have waiting changes re-applied; the pages
  say how many wait and name a refusal. Ink: what the server has not accepted
  is written to the device 0.8 s after the last stroke and on leaving the
  page, and is the page again after a reload; it is sent against the version
  it was drawn on, so a page changed elsewhere still gets the existing
  conflict choice. Days with unsent ink are picked up when the app opens.
  Sign-out asks first.
  - Not done: the two apps do not share the queue code, only the gateway
    mutations and the outbox. GeekDay's day page is still created without a
    `clientId` (a fixed one per date would hand back a deleted page, since a
    retry returns the first note even if deleted), so the known two-device
    limit stands. Circle-ink-to-task is not switched off while unreachable;
    it fails as before.
- **B3, second and third browser checks.** The second confirmed the queue
  sends itself (5 s after a lost answer; on the next back-off step after an
  outage), no duplicates with two tabs, and Today's order queued and sent
  once. It found one regression from the fix before it (the whole list
  replaced by "Opening the list…" until the 5-minute poll after the queue
  sent itself) and that a tab which lost the lock could still wait 60 s. The
  third, after fixes: two tabs 15 of 15, the losing tab clear in 1.7 s; the
  blank list reduced to a single 30–85 ms frame, since removed by deriving
  "loaded" from the read itself (**that last one-line change is unit-tested
  but has not been back in a browser**). No regressions across the matrix.
  Committed.
- **Pushed 2026-12-01, second push** (`f4b2cc50`): D9–D11, the outbox
  package, and the gateway's `clientId` on `createNote`. CI and the release
  passed; the gateway was confirmed live with a validation-only query, and
  NoteGeek confirmed serving the new build.
- **B5 — NoteGeek, first part** (built, unit-tested, browser check running;
  not committed). Not the outbox: NoteGeek already kept unsaved work in its
  draft store, with the version it was made on, so that store is the queue.
  What was missing was a sender: `offline/draftSender.js` sends every draft
  no editor has open, at start, when the server answers again, on `online`,
  on return, and every minute while any wait. A new note carries a
  `clientId` kept in its draft (fixed before the first try), so a lost answer
  cannot make a second note. An edit goes against the version it was made
  on; "changed elsewhere" is not resolved in the background: the draft is
  marked, named on Home and the list, and opening the note runs the existing
  choice. Home and the list show how many notes wait and list new notes that
  have no place in the library yet (`/notes/new?draft=<key>` opens one).
  - **Not built:** pin, archive and delete while down; switching the
    server-only features off with a reason; a sign-out question (and the
    draft database is not cleared on sign-out, which predates this work);
    a note made while down has no thumbnail or tags in the list until sent.
- **B4, browser check** (stateful stub; phone, and scenario 1 on a tablet):
  ten scenarios passed: tasks queued, kept through a reload, sent once each
  and in order with real ids; the week page shares the queue; ink kept
  through a reload and sent once (save, or create for a day with no page);
  the ink conflict choice with both outcomes; airplane mode; a refusal named
  with Try again and Discard; the sign-out question; two tabs. Per-frame
  sampling showed the list never blank. Two faults, fixed, each with a test
  that fails without it:
  1. With a server that hangs, a change made in the first 15 s was only
     written to the device after its request timed out, so a reload in that
     window lost it. A request still unanswered after 1.5 s is now written
     to the device, held, and released to the queue or removed when the
     request ends (`hold` / `release` / `settle` in the outbox).
  2. "Can't reach GeekDay" stayed up to 5 minutes after the server was back
     when nothing was queued. The lists are re-read as soon as any request
     is answered.
  **These two fixes have not been back in a browser.** TodoGeek had fault 1
  too; its four write paths now use the same hold (unit-tested, not yet in a
  browser). Committed.
- **B5, browser check** (stateful stub; tablet portrait, scenario 1 also on a
  phone): every scenario kept the work and sent it exactly once: a new note
  closed and reopened from its "not sent yet" row, a lost answer on create
  (same `clientId`, one note), an edit, a sketch new and existing, airplane
  mode, a refusal named, and the conflict flow with all three choices. Five
  faults, fixed the same day (unit-tested; a browser re-check was running
  when this was written):
  1. **Sign-out left unsent notes on the device and the next person to sign
     in sent them under their own account.** The draft database is one per
     device and drafts had no owner; that was harmless until the background
     sender existed. Every draft now records its owner; only the owner's are
     sent, listed or offered; Sign out asks first when notes are unsent and
     removes that person's drafts. **This was never pushed.**
  2. An open editor did not send by itself when the server came back (no
     `online` event fires for a server that was down); it now retries when
     any request is answered.
  3. Home and the list said nothing for 5 s after leaving the editor (35 s
     behind a server that hangs); the line is refreshed as the editor closes.
  4. Behind a server that hangs the editor said "saving…" for good; its
     saves now give up after 30 s.
  5. Quick capture on Home kept the text in the box, unsaved, and lost it on
     a reload; it is now kept on the device and sent later.
  - **Seen and left:** on a phone the first tap on Back does nothing while
    the note body has focus (`Layout.jsx` moves the top bar on blur, mid-tap);
    this is not an offline bug but offline use hits it every time. Pin and
    archive show the raw "Failed to fetch"; delete, the Archived page and
    Recently deleted need the server. "Keep both" creates without a
    `clientId`. `/notes` flashes an error for two or three frames on a reload
    while down. While an edit waits, the viewer and the list row show the old
    text and nothing marks which note it is.
- **B5, second and third browser checks.** The second confirmed the sign-out
  and second-account fix in four variants (the question; an accepted
  sign-out removes the drafts; another person signed in over them sends,
  lists and is offered nothing; a draft from before drafts had owners is
  never sent in the background), and found: the open editor still took 115 s
  to send after a refused server returned (nothing in the app was making a
  request to notice); two identical saves in airplane mode; a "not sent yet"
  row that outlived its note by up to 36 s; quick capture stuck on "Saving…"
  behind a server that hangs; and that two people could meet on one draft key
  and remove each other's work. Fixed: a failed save is retried every 15 s
  while the note is open; a "connection is back" retry is skipped while a
  save is out; the lines are refreshed whenever any draft is written or
  removed; quick capture's create gives up at 15 s; drafts are stored per
  person. The third round passed all six with no regressions: editor sends
  6–9 s after the server returns, one save 5 of 5 in airplane mode, row gone
  150 ms after its draft, quick capture kept at 15.1 s and sent once.
  Committed.
  - **Known and left:** quick-capture text typed behind a server that hangs is
    lost if the page reloads inside its 15 s. A toast "Could not reach the
    server" can show for 4 s at the moment a note is in fact being sent (the
    closed editor's own hung request failing). After a conflict caused by
    another account on the same note, it is named for the person to choose,
    as any conflict is.
- **Pushed 2026-12-01, third push** (`094f2307`): B3, B4 and B5 (TodoGeek,
  GeekDay and NoteGeek writes while the server can't be reached). All suites,
  lint and the harness (a11y enforced) passed first. The release passed and
  all three sites were confirmed serving the build. **CI on that commit went
  red on one static check**, the GraphQL argument audit, which was not re-run
  before this push (it had been before the second). It was a false finding:
  the audit kept documents by const name alone, NoteGeek and TodoGeek each
  export a `CREATE_NOTE`, and NoteGeek's call (which declares and passes
  `clientId`) was judged against TodoGeek's document. The deployed code is
  right. The audit now matches a call site to the document in its own app
  (`dae659fc`, **committed, not pushed: main's CI stays red until it is**).
- **B5, second part — pin, archive, delete** (built, unit-tested, browser
  check running; not committed). Through the same outbox as TodoGeek and
  GeekDay (`offline/noteActions.js`): the change shows at once in the library
  kept on the device, waits there, survives a reload, and is sent in order,
  once. The newest pin or unpin of a note replaces one still waiting. Undo in
  the toast takes an unsent archive or delete back off the queue. A refusal
  is named with Try again and Discard, and the list goes back to what the
  server has. Sign-out counts them in its question.
- **B5 second part, browser checks.** First round: each pin, archive and
  delete was sent exactly once and in order in every mode; Undo took an
  unsent one back; a refusal was named and the note returned to the list; a
  delete of a note already gone was done silently; the sign-out question
  counted them; with the server up nothing touched the queue. Three faults,
  fixed: a Notes list that was already loaded did not show the waiting
  changes (it drew the server's cached page) and stayed wrong 100 s after
  they were sent; after a reload a note's own menu said "Pin" for a note
  whose pin was waiting; and the first request behind a server that hangs
  had no time limit (a disabled control for good, and with a request that
  never errored the change was never sent). Second round passed all three:
  the list is right while down and matches the server about 0.1–0.2 s after
  the changes go out; the menus are right after a reload, both ways; the
  first try gives up at 8 s and the change is sent 14–16 s after the server
  returns, once, and a second arrival is harmless for all three. Committed.
  - **Known and left:** for 8 s behind a server that hangs, archive and
    delete show no sign of working. Home (not the Notes list) shows a pin
    made behind a hung server only after its own read times out (~14 s).
    While a pin waits, two pinned notes can sit in the other order until it
    is sent. The list keeping sent changes applied until its re-read lands
    is unit-tested by the suite passing but was added after the last browser
    round. The phone editor's ⋯ menu could not be opened by the test runner
    at 412 px in either round; it needs a look on a device.

