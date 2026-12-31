# Work log — December 2026

Shipped work, newest first. Wanted work lives in `SUITE_TODO.md`.


## 2026-12-31 — FitnessGeek: saved meals shared at home (apps/fitnessgeek/DOCS/STATUS_2026-12.md 4c)

Chef: "I need saved meals shared." The "Share my saved meals" switch had never done anything. Now the
people in a household see and can log each other's saved meals, marked with whose they are; only the
owner can change one. On by default. An unused REST route that looked a meal up without checking its
owner was scoped on the way.

Same day, two follow-ups Chef approved: a meal holding a food from someone who has left the household
now logs (the person gets their own copy of that food), and a shared meal has "Save to my meals".
A hole was closed on the way: the old REST meal routes accepted any food id.

## 2026-12-31 — FitnessGeek: reviewed from Heather's seat (apps/fitnessgeek/DOCS/STATUS_2026-12.md 4b)

Chef: "my wife needs to love this app for it to work." A reviewer went through every phone screen as a
busy 45-year-old mother of three; 20 of its 25 findings were fixed, one commit each.

- **The app no longer scolds.** Going over the target is said once, as what was eaten, in the usual
  colour. No "over" on protein, carbs and fat; no "340 over" on each day in Trends; no steep goal line
  under her weight; no "your plan needs 6.6 lb a week".
- **A mistake is easy to undo.** Remove shows as soon as a food is tapped.
- **A bug:** the weight pace row showed a gain as if it were a loss.
- **Kinder words** for a cancel, a slow answer and a restart; a 3:30 snack is a snack, not dinner.
- **Found, not fixed:** the "Share my saved meals" switch does nothing.

## 2026-12-31 — FitnessGeek: the second wave, second half (apps/fitnessgeek/DOCS/STATUS_2026-12.md)

Built and gated on Zephy; pushed as `2b393dc5..877f6ef1` and `c26de0c6..f4585f1d`. Nothing was tried on a
real phone.

- **Food logged with no signal waits on the phone and is sent once.** It shows on Today as "Waiting to
  send"; a typed description waits with no calories. One store per person. Opening the app with no signal
  lands on Today with the last copy of the day. Checked in a real browser, and reviewed by another vendor
  before the push.
- **A logged saved meal is one thing on Today:** move it or remove it in one go, with Undo.
- **Reminders in Settings** for meals and medication, all off until asked for; permission is asked only
  then.
- **The add sheet:** half a saved meal in three taps; long names no longer take a line each; describing a
  meal can be cancelled.
- **CI had never walked 13 FitnessGeek harness scenes** (numbered 7x; the shards stopped at 6). There is
  a 7-9 shard now.

## 2026-12-30 — FitnessGeek: the second wave, first half (apps/fitnessgeek/DOCS/STATUS_2026-12.md)

Chef had paused this build because running it on Server overwhelmed Server. It resumed on Zephy: the
merge, the suites and the phone harness ran there, and Server only took the deploy. Pushed in two steps,
gateway first (`75c0f47a..298f99a7`), then the app (`445f1aa2..b191bbff`), then a harness fix (`3697b264`).
Nothing was tried on a real phone.

- **A nutrition label can be read from a photo** when a barcode finds nothing, or finds a food with no
  calories. Nothing is estimated; the photo is not kept. A food saved with a barcode is shared with the
  household.
- **Medications are a list**, with one tick per time of day on Today's meal cards. Chef: "a tracker is
  more trouble than useful." The checklist, the 30-day history and the dose spreadsheet are gone.
- **Small fixes:** new versions install by themselves, as in the rest of the suite; going over on protein
  is no longer a missed day; Activity has Refresh at the top and its 90-day trends behind one disclosure;
  with a calorie plan in force, Settings shows the plan's goal and no second one.
- **Gateway, ahead of the app:** a food log sent twice is stored once (`clientId`); a logged saved meal is
  one thing (`meal_log_id`, `removeMealLog`, `moveMealLog`); reminders for meals and medication, with
  their own push subscriptions and settings, all off until asked for.
- **Found by gating the four streams together:** a gateway test imported an app function the medications
  redesign had deleted; a harness scene passed only when an earlier scene had left a disclosure open,
  which CI's shards do not guarantee.
- **Zephy needs Node 20 for this repo.** Node 26 fails 86 FitnessGeek frontend tests.

## 2026-12-29 — FitnessGeek: the review wave (apps/fitnessgeek/DOCS/REVIEW_2026-12.md)

Chef asked for a hard critique (missing, improve, remove), then said to fix all of it. The board with
every finding, its commit and what is still open is `apps/fitnessgeek/DOCS/REVIEW_2026-12.md`.
Pushed in steps, gateway halves first. Nothing was tried on a real phone.

- **Numbers that were wrong:** the BP trend read backwards; a removed plan kept its target; past days
  used today's target; half a bagel logged a whole one and "6 oz" logged 6 servings; a barcode with no
  calories logged 0; described meals added 0 sodium; a corrected estimate came back uncorrected; typed
  weigh-ins had stopped reaching Garmin.
- **Chef's decisions:** "Make up for a day I go over" dropped (it did nothing). "Change today's target"
  changes one date (`nutrition_goal.day_overrides`). Health > Recovery removed, not repaired.
- **Removed:** every SpO2 surface, Health > Recovery, Health > Meals, the Health tab (Trends is Food and
  Activity), the second AI surface, `FixSheet`, the `/food-search` page.
- **Added:** estimates marked as estimates (`FoodLog.estimated`); "Use this number next time too";
  quick-add calories; part of a saved meal; medication schedules (some days, as needed), 30-day history
  and "I've stopped taking this"; a summary for a doctor; spreadsheets of weight, BP readings and doses; a
  prompt when weight has moved since the plan was made.
- **Blood pressure and Trends say what they know:** an average needs readings on 3 days and shows its
  count; a very high reading keeps its advice after saving; food averages skip today and thin days.
- **Schema, all additive:** `nutrition_goal.day_overrides`, `FoodLog.estimated`, food `version_of` and
  `corrected_from`, per-item numbers on a saved meal, medication `schedule_kind` / `schedule_days` /
  `stopped_on` / `past_schedules` / `deleted_at`, `logMeal(portion)`.
- **Estimator checked against the real model** after the first deploy (six dishes; half a bagel is half).
- **Found on the way:** `RecipeBuilderDialog.test.jsx` takes 15 to 34 s under load against a 15 s
  timeout. A harness run that crosses midnight fails 19 scenes and passes when rerun.
- **Left for Chef:** protein is graded on the calorie band. The BP report and the doctor's summary overlap.
- **Dead files:** 41 deleted in `d4dc63fa` on Chef's yes (about 14,500 lines), listed below.
- **Push order:** the last eleven commits were reordered before pushing so both gateway halves went
  first; scene expectations had been committed last, which made the original intermediate commits red.

Deleted from `apps/fitnessgeek/`:

- `frontend/src/services/aiService.js`
- `frontend/src/services/matcherService.js`
- `frontend/src/utils/quickAddProvenance.js`
- `frontend/src/hooks/useSettings.js`
- `frontend/src/components/BarcodeScanner/BarcodeScannerButton.jsx`
- `frontend/src/components/BarcodeScanner/index.js`
- `frontend/src/components/BloodPressure/index.js`
- `frontend/src/components/FoodLog/index.js`
- `frontend/src/components/Weight/index.js`
- `frontend/README.md`
- `backend/src/services/matchService.js`
- `backend/src/services/openFoodFactsService.js`
- `backend/src/services/foodServingMap.js`
- `backend/src/routes/recipeRoutes.js`
- `backend/src/config/database.ts`
- `backend/src/config/logger.ts`
- `backend/src/types/authSchemas.ts`
- `backend/src/types/baseGeek.ts`
- `backend/tsconfig.json`
- `backend/test-ai-integration.js`
- `backend/test-ai-settings.js`
- `backend/test-cache.js`
- `backend/test-calorieninjas.js`
- `backend/test-classification.js`
- `backend/test-fatsecret.js`
- `backend/test-fitness-goals.js`
- `backend/test-lookup-routing.js`
- `backend/test-sanity-check.js`
- `backend/test-server-token.js`
- `backend/test-token.js`
- `backend/test-token-verify.js`
- `backend/decode-token.js`
- `backend/TESTING_CACHE.md`
- `package-lock.json`
- `frontend/package-lock.json`
- `backend/package-lock.json`
- `frontend/bun.lock`
- `backend/bun.lock`
- `deploy.sh`
- `setup-influxdb.sh`
- `nginx-reverse-proxy-example.conf`


## 2026-12-28 — MailGeek: the daily-use wave (apps/mailgeek/DOCS/DAILY_USE_SPEC.md)

Asked by Chef after a comparison with Gmail and Roundcube. One commit.
- Move a letter, a selection or a conversation to any folder, and make a folder ("Move").
- **Empty Trash**: the first thing in MailGeek that deletes letters. Trash only, by the
  server's own Trash flag, after a question, by UID. The spec records the rule change.
- Unsubscribe beside the sender: one click (the server posts it, after a yes), by mail, or
  by link, whichever the letter offers.
- A calendar invite shows as a card above the letter. Read only.
- A signature per sending identity, kept on the server, edited from compose.
- Swipe a row right to archive, left to trash; pull the list down to refresh.
- Undo send: six seconds behind a toast.
- Not seen on a real phone, against the real mail server, or against a real list.
- Open for Chef: the mirror keeps raw copies of deleted letters in its `eml/` folder.

## 2026-12-28 — MailGeek: a wide letter fits its frame; full screen (READING_SPEC R6)

- A letter wider than its frame (a fixed 640px block on a phone) is laid out at its own width
  and drawn smaller, whole: no sideways scroll. Floor 40%, then it scrolls. Never drawn larger.
- "Full screen" beside the sender opens an HTML letter alone, edge to edge. Back closes it.
- The sandbox is unchanged. Harness scenes 21 and 22; the demo's rail letter is 640px wide.
- Seen in Chromium through the harness only, not on a real phone.

## 2026-12-28 — MailGeek: the letter's frame fits the letter; BookGeek on the relay

- **Letter frame.** An HTML letter no longer sits in a fixed box with its own scrollbar:
  the frame is as tall as the letter and the reader scrolls. The sandbox gained
  `allow-same-origin` and still never allows scripts (INBOX_SPEC §4.2 item 4, Chef's call).
- **BookGeek** sends through the relay (client `bookgeek`). Key accepted by the relay from
  inside the container; no real Kindle mail sent yet. The SMTP path stays as the way back.

## 2026-12-28 — MailGeek: PWA audit, a recording that cannot go stale quietly

- **PWA audit passes and gates in CI.** `tools/pwa-audit.mjs` knows MailGeek and that it
  builds into `inbox/public` (`BUILD_DIR`). The service worker has the standard's auth
  rule first, `/graphql` on the fallback denylist, and the PDF engine with its worker in
  `assets/pdf/`: out of the install, cached the first time a PDF is opened.
- **Stale recording check.** `record.mjs` keeps the order of the app's calls and the
  answers to its writes; `inbox/test/harnessRecording.test.js` replays them against a
  fresh demo and fails when an answer differs. Seen red with one demo subject changed.
- **Harness:** 22 scenes (added the app switcher and a move with its Undo toast).
  The toast scene found the Undo button 36px tall on a touch screen (44 now); a tablet
  walk by hand found the To and Cc inputs 43px tall (44 now).
- Not changed: a remote image that redirects was already refused (INBOX_SPEC §4.2 item 5).

## 2026-12-27 — MailGeek: reading from the mirror, conversations, search all mail

Spec: `apps/mailgeek/DOCS/READING_SPEC.md` (its "As built" sections have the detail). All on
main. **Both flags are off on the live container**, so only the search change is in use.

- **R1, `READS=mirror`** (`4becc665`): lists and letters are answered from the local mirror;
  Refresh asks the mail server first; a "showing saved mail" line when it can't be reached.
  Every read and write names the folder's UIDVALIDITY and is refused if it has changed.
- **`App.jsx` split** (`e8c7dc43`): 1,636 lines into the list, the reader, the top bar and
  two hooks. No behaviour change.
- **R2, `THREADS=on`** (`41492433`, `d1d5fae4`): letters are grouped by their reply headers,
  never by subject. One row per conversation; the reader shows one letter with the others
  folded to a line each. Archive and Trash act on the conversation's letters in the folder
  being looked at. An old mirror is indexed from its own files, with no download.
- **R4, search all mail** (`9c0b9e80` + the web commit after it): a search looks in Inbox,
  Archive, Sent and Drafts together, 50 at a time with "Load more"; Spam and Trash are
  searched only from inside them. "All mail / This folder" chips. No flag.
- Departures from the spec, each recorded in it: one letter open at a time in a
  conversation; Reply acts on the open letter; no picking in all-mail results; Drafts is
  not threaded.
- **R3, addresses complete as you type**: To, Cc and Bcc are chip fields; people come from
  the mirror (written to first, then written from; never Spam or Trash; no machines).
- **R5, pictures**: a file is a picture by its first bytes, never its name; it gets a
  ten-minute `/img/` token for that one file, a thumbnail over the file list and a
  full-screen viewer (swipe, arrows, Back).
- **R5, PDF** (2026-12-28): a PDF opens in the app, drawn to canvases by pdf.js (new
  dependency, loaded only when a PDF is first opened). Its script sandbox is never loaded.
  Checked in the harness's Chromium at phone and desktop size; not on a real phone.
- **Switched on** (2026-12-28): `READS=mirror` and `THREADS=on` on the live container.
- **First look at it** (2026-12-28): `apps/mailgeek/inbox/dev/demo.js` serves the real app
  over made-up mail. Fixed from what it showed: first words and a paperclip on phone rows,
  pictures no longer listed twice, long conversations fold their middle, HTML letters keep
  their own font and ground. Details in READING_SPEC, "After the build".
- **List previews keep their case** (2026-12-28): an HTML-only letter no longer shouts its
  headings in the list. Index version 3; rows are re-read from their raw files at start.
- **In the mobile harness** (2026-12-28): 20 MailGeek scenes over a recording of the demo
  server, gating at phone and desktop. Its first run found two tap targets under 44px in
  compose and two scroll areas a keyboard could not reach; all four fixed.
- Not done: Gemmy's review (asked 2026-12-28 in `#mailgeek`, no answer), any look at it on
  a real phone with real mail, the PWA audit (SUITE_TODO).

## 2026-12-26 — MailGeek joins the suite: shell, top bar, switcher, theme

`apps/mailgeek/DOCS/SUITE_FIT_SPEC.md` rev 2 (Gemmy SHIP), on Chef's question (#4252) of
how far the suite was considered. Live 11:18Z, `f08f5176..7ae538de`, two-key approve #4645.

- `packages/ui` (`87769c46`): MailGeek in `GEEKSUITE_APPS`, after TodoGeek, url
  `https://mail.clintgeek.com`. Every app's switcher lists it; the shared change rebuilt the fleet.
- MailGeek web (`bd114b69`): GeekShell + GeekTopBar (`currentApp="mailgeek"`, the Wordmark
  as title, search in the bar on desktop, Back in the bar on the phone reader), the user
  ThemeProvider + `createMailTheme`, `themePreboot()`, GeekUpdateIndicator, GeekToast in
  place of the two Snackbars, GeekEmptyState / GeekErrorState, manifest and icons in Airmail.
- Test timeouts per file, not suite-wide (`d24305d2`).
- Solid toasts (`7ae538de`): suite toasts are standard Alerts, and Airmail drew those as an
  8% / 14% alpha wash, so rows showed through. The wash is now pre-mixed onto the paper.
  Gemmy caught it in review (#4627); a test fails on the old theme.
- Verified on the pushed commit: web 210 tests, inbox 318, relay 22, `packages/ui` 1056,
  36 app suites, CI static job, harness 12/12 desktop shards; CI, Release images and the
  harness green on main; inbox image `986db37c`; TodoGeek and NoteGeek bundles carry the entry.
- Process note: two equal toast fixes were written in parallel (Server `7ae538de`, Box
  `9f691db6`); an approval on the withdrawn one crossed the withdrawal and shipped. Withdraw a
  proposal with a decline line on its own number. `9f691db6` stays unpushed.
- Not checked by eye on a phone yet: Chef's look at the bar, theme toggle, a toast, the title.

## 2026-12-25 — MailGeek inbox: search, push, triage, send, drafts, Airmail, images

Chef's standing orders #3873 ("mailgeek to fully functional") and #3935. Each slice was
reviewed by a second agent and pushed on a two-key approval; Watchtower deployed
`mailgeek-inbox`. Specs: `INBOX_SPEC.md`, `PARALLEL_TASKS_2026-12-25.md`, `SENDING_SPEC.md`,
`DRAFTS_SPEC.md`, `DESIGN.md`.

- **Search** (`dba68820`, approve #3547): IMAP SEARCH in a folder.
- **New-mail push** (`02013904`, `cb16982a`): the watcher fetches on EXISTS, not on a stale
  uidNext (Gemmy #3559).
- **Local mirror** (T5: `5820865e`, `de1e6243`, `62b24e76`, `6b1f7099`, approve #3684): a
  SQLite FTS5 index and raw store synced read-only from the provider; search runs on it, with
  IMAP as fallback; Node 24 image; behind `MIRROR=on`. Stale-results guard on list and
  search (T2, `fc812f31`).
- **Triage** (T3: `954e015a`, `80018567`, `f2bf0b9c`, `dfc11a83`): flag, move, Not junk; the
  old `/seen` route retired; a triage write nudges the mirror.
- **Send** (`92929eca`, `9ca08952`, `062d97d4`, `48a2c5e6`, approve #3824): config, store,
  message builder, SMTP transport, Sent copy and retries, behind `SEND`. A send that breaks
  off with no reply is uncertain, not failed (`46300bb8`); a list of sends that need a look
  (`7897decd`, approve #3934).
- **Compose** (`1422ac91`, `a3f94791`, `cc4ff9f5`, approve #3886): one clientId per compose,
  so a retry never sends a second email; From, To, Cc, Subject, body, Reply, Reply all. G1
  (`d574f10a`, approve #4000; `14c58207`, approve #4040): Forward, Bcc, attachments; Forward
  picks the From the original arrived at.
- **Drafts** (`0e5345ea`, `11cbe6c8`, `ac5fd682`, `9470e561`, approve #4135; switched on
  with approve #4145): saved to the mailbox's Drafts folder, autosave, status line, local
  copy, Edit and Discard. Spec rev 2.2 is as built (`d9513625`).
- **Airmail** (`8f0d8abe`): the redesign, look and layout only (Chef #4168: "AIRMAIL. I love it").
- **Images** (`6067f9e3`, `fa36f9b1`, approve #4340): none shown by default (Chef #4168); cid:
  inline, remote images through a signed `/img/` proxy, a per-sender allowlist, a bar with
  Show images and Always for the sender. Review follow-ups `f08f5176` (approve #4454, 2026-12-26).
- Facts corrected in `INBOX_SPEC.md` along the way: four IMAP connections with triage, the
  mailbox-size gap (Chef #3814), the CSRF line matching `csrfGuard` (`2374582b`, `cc4ff9f5`).
- The relay (`mailgeek`) was started the same day, 15:51Z. No real message through it is
  recorded yet (`SUITE_TODO.md` §1).

## 2026-12-24 — MailGeek inbox: specs, safe rendering, read-only inbox

- Specs: `INBOX_SPEC.md` revs 1–3 (identities per domain, 12 GB quota, Design A) and the
  basegeek passkey gate (`3b3af1e0` → `36cfbd4c`; Chef #3311: sliding 30 days, enroll first),
  revised for Gemmy's HOLD (#3279, #3284).
- Safe-rendering sanitizer and a bad-mail corpus (`67417290`, INBOX_SPEC §4.2).
- Read-only IMAP API, owner-pinned behind the passkey gate (slice 2a, `e4a53e11`), and the
  read-only PWA, image and compose (slice 2b, `53ed2d2d`).
- Review fixes: `cleanCss` refuses any raw `<` (`e95d3fbd`); a malformed cookie no longer
  breaks every route (`196f6de8`); env files are never baked into an image (`a4c6e90d`); the
  compose file reads its env from `~/.config/mailgeek/inbox.env` (`af56dc3f`).
- basegeek got `MAILGEEK_URL` and `MAILGEEK_KEY` (a relay client key, for passkey notices) the
  same day. Not `MAILGEEK_ADMIN_KEY`, so its Mail admin page is still unwired (`SUITE_TODO.md` §1).

## 2026-12-06 — MailGeek: one outgoing mail relay (built, not yet live)

`apps/mailgeek/DOCS/CONTEXT.md`. Chef, Zulip `#mailgeek > kickoff`: one delivery core with
two doors, its own container, admin inside basegeek, SMTP on the LAN address.

- `apps/mailgeek`: HTTP door (`POST /api/send`, a client key) and SMTP door (port 2525,
  client name + key), one path behind both: per-client limits, the From address rewritten
  to the one upstream mailbox, synchronous relay, a send log. State is two files, no database.
- `packages/mail` (`@geeksuite/mail`): `sendMail({...})` for suite backends.
- basegeek: admin page Mail (`/mailgeek`) over a fixed-route proxy (`routes/mailgeek.js`).
- BookGeek's `emailService` uses MailGeek when `MAILGEEK_URL` and `MAILGEEK_KEY` are set,
  and its old direct SMTP path until then.
- CI: MailGeek is in the app table with no web build (the build and PWA-audit steps are now
  skipped for an app without one); `packages/mail` runs in the shared job; boot-smoke imports it.
- Verified: 22 service tests incl. real SMTP sessions, 3 client tests, the image built and
  run locally with no mail account (both doors answer, sends refuse with
  `UPSTREAM_NOT_CONFIGURED`). **Not verified: a real message through the real upstream.**
  Go-live steps are in `SUITE_TODO.md`.

## 2026-12-06 — NoteGeek: the meeting you are in, on the home screen

`DOCS/CALENDAR_PUSH_SPEC.md` §9, `apps/notegeek/DOCS/CONTEXT.md` §29. The Mac made its
first real push the same morning (19 meetings, HTTP 200), so this has a live calendar behind it.

- The capture home shows up to three lines above the start tiles: the meeting that is on
  (or the one that just ended), then what is next today. Declined meetings are left out.
- One tap opens the note for that meeting. A meeting with one other person who is in
  People opens that person's 1:1 note; any other meeting gets a note tagged
  `meeting/<title>`. If today's note already exists, the tap opens it instead of making a second.
- No change to the Note schema: the note is found by its tag and the local day. Keeping
  the meeting's own id on the note is in `SUITE_TODO.md`.
- When the calendar has gone quiet (15 minutes), the line says how old it is.
- Two harness scenes, phone, tablet and desktop.

## 2026-12-06 — basegeek: calendar push, less kept

Decided on review, before any real push:

- A meeting's join link is never stored or returned, and links are removed from the
  location. They can carry the meeting's id and passcode, and nothing on the server uses them.
- Past meetings are kept 35 days, not 400. Nothing reads history yet.
- The server computes the series key and decides "me" by the owner's addresses.
- One rule for what is in a push's window, here and on the Mac: `start < to` and `end > from`.

## 2026-12-06 — basegeek: calendar push hardened on review

A reviewer session read the push and found five real holes. Fixed before any real push:

- A push wrote after it removed, so a failed write could wipe the window. It now writes
  first and removes after. A failed push does not count as the source having spoken.
- Two pushes at once could let the older one win. Pushes for a source now run one at a
  time, and only a push at least as new as the last may start (decided in the database).
- A `sentAt` in the future froze the calendar while it read as fresh. Refused beyond 5 minutes.
- Times must be ISO 8601 with a zone. A meeting wholly outside its window is refused.
- `meetingsNow` reads one source (the freshest) and says which occurrences are `detached`.
- Spec: `DOCS/CALENDAR_PUSH_SPEC.md` requirements 5, 11, 12 and §8.

## 2026-12-06 — basegeek: the gateway can say what meeting is on

- New query `meetingsNow(at, limit)`: what is on now, the next few, and what ended in the
  last hour, from the calendar the Mac pushes. All-day entries are left out.
- It says how old the calendar is (`asOf`) and whether it has gone quiet (`stale`, 15 minutes).
- Read side only. Nothing in NoteGeek uses it yet; that is the next piece.
- Spec: `DOCS/CALENDAR_PUSH_SPEC.md` §8.

## 2026-12-06 — The calendar push (gateway)

`DOCS/CALENDAR_PUSH_SPEC.md`. basegeek only. Built and tested; not deployed, no key minted.

- Chef wants the path from a meeting to organized data to have as little friction as
  possible, and his Mac's Hammerspoon setup already has an accurate calendar. First piece:
  an endpoint the Mac can push that calendar to.
- `POST /api/calendar/push` takes a window of meetings and makes the stored calendar match
  it: a repeat changes nothing, a missing meeting is gone, a bad push is refused whole.
  `GET /api/calendar/feed` says when the source last spoke, with no meeting content.
- A new key permission, `calendar:push`, outside the default set. A key with it alone can
  push a calendar and nothing else.
- The shape was worked out with the Claude session on Chef's Mac, which measured his
  calendar: one meeting in five is an edited occurrence that loses its series id, so
  meetings are grouped by a title-and-organiser key (spec §4).
- Next: a gateway query for the apps, the "now" line on the tablet, a note started from a
  meeting.

## 2026-12-05 — TodoGeek: filter by tag, or by a tag inside a tag

`apps/todogeek/DOCS/CONTEXT.md` ("Tag filter"). Client only. Committed, not pushed.

- Chef: "that pinned tag thing in todogeek can go. I like the concept of filtering by tag or
  by tag/tag/... but the pinned thing is awkward."
- The pinned chips, the pin sheet and `usePinnedTags` are removed. The row on Today and
  Upcoming now builds itself: the six busiest top-level tags, then "All tags…" (every tag as
  a tree, with how many are to do).
- A tag covers what is beneath it. `#home` used to hide a task tagged `home/garage` (the
  match was exact); now it shows it. With a tag on, the row is "All", the path one chip a
  level, and the tags inside it.
- Harness scenes `07-tag-filter` and `08-all-tags-sheet` replace the two pin scenes; the
  fixtures have nested tags now.

Second commit, same day (the rest of "TodoGeek tags finished"):

- **The add box completes a tag.** Type `#` and the tags you use are offered under the box;
  keep typing and they narrow (`#ro` finds `house/roof`). A tap puts one in and the phone's
  keyboard stays up; on a desktop Tab takes the first, Escape puts the offer away.
- **Tags from the rest of the suite are offered** in the add box and the editor, after this
  list's own: a tag made in a note or on a thing no longer has to be typed from memory
  (`suiteTags`, live on the gateway since 2026-10-01 and unused until now).
- **"Also tagged: 3 notes · 2 things"** under the filter row when a tag is on. A tap lists
  them; each line opens the note in NoteGeek or the thing in ThingGeek (`taggedAcross`,
  `under: true`). This is the first of the cross-app sections proposed 2026-10-02.
- Both reads fail quietly: with the server away there are no suggestions from other apps
  and no line, and the task list is as it was.
- Harness scenes `08b-also-tagged-sheet`, `08c-add-box-tag-offer`.
- Not done: renaming or merging a tag in TodoGeek; "Also tagged" in NoteGeek and ThingGeek.
- Not checked on a device: whether a tap on an "Also tagged" line opens the installed
  NoteGeek / ThingGeek app or a browser tab.

## 2026-12-03 — NoteGeek: full screen stays on

`apps/notegeek/DOCS/HANDWRITING.md` ("Fullscreen (2.2)"). Client only. Not yet on a device.

- Chef: full screen on a sketch fell back to the normal page every time the tablet was put
  down (rotation, the screen sleeping, the clock). It was the browser's own fullscreen, and
  the browser drops that whenever it likes.
- Now full screen is the editor's own mode (`hooks/useStickyFullscreen.js`): the sketch is
  laid over the whole viewport with CSS and stays there until the bar's button turns it
  off. The browser's fullscreen (which hides the system bars) is asked for on top; when the
  browser drops it, nothing moves, and the next touch or pen stroke asks for it again.
- The whole document goes fullscreen now, not the sketch's container. Before, a dialog MUI
  portals to `<body>` was invisible in fullscreen: that included yesterday's "Make this a
  task?" confirm. Circling in full screen now shows it.
- Off: the button; Back twice on a tablet (first leaves the browser's, second ours); Escape
  on a desktop. An iPhone, which has no element fullscreen, now gets the mode too.
- Harness scene `22c-sketch-fullscreen-sticks` takes the browser's fullscreen away and
  checks the sketch still covers the viewport.

## 2026-12-02 — NoteGeek: circle to make a task

`apps/notegeek/DOCS/CONTEXT.md` §28. GeekDay's lasso, on a handwritten note. Client only.

- A lasso on the drawing toolbar ("Circle to make a task"). On a phone it is in More; on a
  tablet pane or wider it is on the bar (at the tablet's 800px the full bar loses its gaps
  to make room, and keeps every tool). Circle some writing, or tap one stroke.
- The circled ink is read on its own (never stored as the page's transcript) and shown
  beside the crop for correction. "Add to TodoGeek" makes one task, built the way Send
  tasks builds one: no date means today, a line saying which note it came from, a 1:1's
  person tag.
- One circle is one task, however many lines it was written across.
- The sketch remembers what went, so Send tasks does not offer the same line again as new.
- Not checked on a device: how the loop feels under the pen, and whether not being able to
  pan while the lasso is on gets in the way.

## 2026-12-02 — StoryGeek: where things stand (pushed 2026-12-02, 9f7bdcc1)

`apps/storygeek/DOCS/CONTINUITY.md` ("Where things stand"), `REVIEW_2026-12.md` §5d.
Built after Chef read the first playtest and found the boy changing hands and a dry truck
driving. Pushed to main; the storygeek container is still stopped, so nothing is running it.

- A scene ledger (`story.gm.scene`): where the player is, who is at their side, where
  everyone else is, and the condition of vehicles and key objects. Shown to the narrator
  every turn, not chosen by relevance.
- The referee checks the player's action against it. A wrong premise is not rolled for
  and the narrator is told to show the fact in the story.
- A companion leaves the player's side only when the scribe says where they went.
  Companions are named in the opening scene's prompt.
- A mystery's answer reaches the narrator in the author's words once every clue is out,
  and is then kept in front of it as established.
- Quoted speech is no longer mistaken for a canon query. Hooks lifted whole from the
  brief are no longer threads.
- `scripts/playtests/reboot-premise.json` plants false premises on purpose; the robot
  player now sees the last few exchanges, not one paragraph.

## 2026-12-01 — StoryGeek: a game master that drives

`apps/storygeek/DOCS/CONTINUITY.md` ("Dice", "The game master"), `REVIEW_2026-12.md` §5c,
and a sample of play in `PLAYTEST_2026-12-01.md`.

- An author pass at setup writes a story bible, a character sheet and a hidden plan
  (truths with clues, fronts with clocks, a cast who want things).
- The engine rules and rolls BEFORE narration (d20 + trait against a difficulty, with
  success-at-a-cost), a deterministic director turns the outcome or two quiet turns into
  the game master's move, and the narrator is called once and told both.
- Turns are 120–180 words in a held voice; worn phrases are computed and banned.
- The engine tracks inventory and conditions. The plan is hidden from every response.
- The storygeek container is still stopped (Chef's call, 2026-12-01). The image is built;
  `docker compose up -d` in `apps/storygeek` starts it on the new code.

## 2026-12-01 — aiGeek: a conversation keeps its model through a bad turn

Second push of the night. A 429 on a story's model no longer hands the story to the
stand-in (`recordNeedSticky`, and `stickyBlipped` on the walk).

## 2026-12-01 — aiGeek: one ordering for both pickers

Found while testing free models as StoryGeek's narrator. Full account:
`AIGEEK_REQUEST_PATH_2026-12.md`.

- A call that names no `need` is ranked on measured quality (as `prose:balanced`) instead
  of provider priority. It used to get `groq/allam-2-7b`, golden-set 0.4.
- A conversation keeps its model when a `need` is named (sticky used to exist only without one).
- `prose` is measured: two narrations scored by code, run after the six golden questions.
  A row that fails sorts last for a `prose` need.
- `system` sent with `messages` on `/api/ai/feature` is no longer dropped.
- `cache: false` on the door; `maxTokens` is part of the cache key.
- Not done: collapsing the runner's attempt loop into `callAI` (§5 of the doc says why).
