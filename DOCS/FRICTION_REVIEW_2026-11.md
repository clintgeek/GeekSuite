# Friction review: NoteGeek, TodoGeek, BookGeek, GameGeek

2026-11-28. Review only: nothing was changed. For discussion.

The question: where is each app over-engineered, or more complicated to use than it needs to be? NoteGeek
and TodoGeek are held to "pretty much zero mental friction"; BookGeek and GameGeek to a lower bar.

**How it was done.** One reviewer per app read the app's docs, frontend, and gateway module, and looked at
screenshots. I then checked the headline claims against the code myself; those are marked ✔. The rest is
the reviewers' reading, with file references, and I believe it but did not re-read every line.
NoteGeek's screenshots are from today. The other three reviewers finished before today's shots were
ready and used sets from 2026-11-19 and 11-26, which show fixture data. Nobody queried production, so
**there is no usage data in this report**: every "cut if unused" is a question for you, listed at the end
of each app.

Effort: S is an afternoon, M is a day or two, L is a redesign.

---

## The short version

| App | Verdict | The one thing |
|---|---|---|
| TodoGeek | Closest to the bar. Add, see, tick are already near zero friction. | Repeats and reminders are half-built, and that is the part you said you wanted made obvious. |
| NoteGeek | Capture and search are good. Everything around them has grown. | A typed note opens read-only, then into raw Markdown. Every edit pays for it. |
| BookGeek | Works, but asks the person to keep three things in step by hand. | Eight shelves, two of which are the same list; reading never updates progress or shelf. |
| GameGeek | Browsing and rating are fine. | "What should I play?" does not follow your taste model. It uses hours and never suggests an installed game. |

Three patterns show up in all four:

1. **Finished removals that left their plumbing.** Each app retired something (TodoGeek's eight old
   screens, NoteGeek's three note types and locking, GameGeek's hours and install prompt, BookGeek's
   shared reader fields) and the gateway, the schema and "for old tabs" compatibility are still there.
   None of it is visible, all of it is carried by tests and misleads whoever works there next. Roughly
   7,000 to 9,000 lines across the suite, most of it deletable with no behaviour change.
2. **Admin panels in Settings.** Import tools, provider status, diagnostics, shown to both of you.
   Heather needs none of it.
3. **Several AI verbs with no evidence of use.** Fold in, Compose, Diagram (NoteGeek), What next and
   Draft description (BookGeek), What should I play (GameGeek). Each is a few hundred to two thousand
   lines. A one-off count in the database would say which are earning their place.

---

## TodoGeek

Four tabs (Today, Upcoming, Done, Search) and nothing else. Adding a task is one tap, typing, Enter; no
date means today; focus stays for the next one. Ticking is one tap or a swipe, with Undo. This is
already right and should not be touched.

### Complicated to use

1. **Repeats are half-built.** M ✔
   A task can only be made repeating while typing it, with `(daily)`, `(weekly)` or `(monthly)`. The
   editor shows its Repeats field only on a task that already repeats, so an existing task can never
   become one. No weekdays, no "every Monday"; the word `every` is on the list of words that stop date
   parsing. SIMPLE_PLAN Phase 2 promised plain words, a Repeats choice on every task and a "Next: Mon 6
   Oct" line, and quotes you: "I'd like to use them if they weren't so complicated to figure out. Keep
   them, and make them obvious." None of that was built.
   Also ✔: a repeat typed without a time is stored at 09:00 as a real time. "Water plants (daily)" shows
   "9am", turns red after nine, and qualifies for a 9am push. The same bug was fixed for one-off tasks.
2. **A reminder on a repeating task fires once, ever.** M, gateway ✔
   "Take meds daily 9pm" pushes on day one and never again. It is documented in the code as known and
   not fixed. Reminders are also a global switch in the account menu; there is no "Remind me" on a task.
3. **Too many marks to learn.** S to M
   The help sheet has 21 rows. Four overlapping systems: first-character kinds (`@ - ? !`), three
   priorities, `!` meaning important as well as `!high`, and the old `>` and `<` glyphs, which still
   draw and are in the legend but can no longer be typed. Notes (`-`) and events (`@`) have no checkbox,
   so an undated one sits in Anytime until someone opens and deletes it.
   Suggest: drop `>` and `<`; fold `!` into `!high`; drop `?`; keep `-` and `@` because NoteGeek's
   handwriting import uses them, but let an event leave when its day is over. This rubs against "Keep
   traditional bujo possible".
4. **Overdue tasks are hidden and still counted.** S
   "13 to do" includes rows folded behind "N carried over". After a few days away the backlog is one red
   number. Show them inline at the top, or make the count match the screen.
5. **Today and Anytime differ subtly.** S
   A task with no date goes to Today, not Anytime; Anytime is reached only from the editor. Two lists,
   two saved orders.
6. **The Private button lives in the add box.** S
   About 110px of the most-used field on a phone, for a rare need. The `(private)` word and the editor
   checkbox would remain. (Plan item 3.17 put the button there on purpose.)
7. **The tag filter follows you between tabs** and tags new tasks while it is on. Rows can be missing
   on Done because of a choice made on Today. S
8. **Two ways to search finished tasks**: a box on Done and the Search tab. S
9. **Reordering on a phone is a mode** (toggle, hold, drag) and the order resets each day. With it on,
   where a new task lands cannot be predicted. S, or cut.
10. **About 40% of the phone screen is above the first task**: date heading, tag chips, carried-over
    line. S
11. **Leftover grammar**: `~blocked` still parses but is in no help; `$^note` sends a note to NoteGeek;
    `/fri` and `friday` both work.

### Over-engineered

- **The gateway still serves the eight retired screens**: habits, collections, templates, journal, the
  AI weekly review, blocked, backlog, subtasks. About 950 lines of services, 250 of models, 1,850 of
  tests. GeekDay uses `dailyTasks` and `weeklyTasks`, which must stay; StartGeek defines a habit mutation
  nothing calls. SIMPLE_PLAN Phase 4 already says to delete these.
- **Two state layers**: a 1,040-line TaskContext under a 488-line PenContext that uses a fifth of it.
  One context of 400 to 500 lines would do.
- **About two-thirds of the 1,050 lines of GraphQL documents have no caller**, plus 300 lines of Apollo
  cache upkeep for screens that no longer exist (every list is no-cache now).
- **11 dead frontend files**, about 530 lines plus their tests.
- **Per-day manual order**: about 600 lines on both sides. Worth it only if you reorder.
- **CONTEXT.md is 960 lines, mostly about retired screens.** It will mislead the next agent.

### Questions

1. Do you reorder Today by hand?
2. Do you use `?`, `!` as a kind, `$^note` or `~blocked`? Can `>` and `<` go?
3. Overdue inline, or collapsed as now?
4. Is Anytime useful as its own section?
5. Repeats as planned in Phase 2: plain words, a choice on every task, a reminder per occurrence?
6. May the Private button leave the add box?
7. May the retired gateway features be deleted (data kept)?
8. GeekDay also lists and ticks tasks. Is it your main "today" on the tablet now?

---

## NoteGeek

Search is the strongest part: one focused box, results as you type, one best match. The home capture box
is two taps and no decisions. Save safety (autosave, draft copy, conflict dialog, 30-day bin) is
invisible until needed. The pen path is specified by you and should stay.

### Complicated to use

1. **A typed note has two surfaces, and the writing one shows raw Markdown.** L
   Opening a note shows a read-only viewer. Editing means tapping the pencil, which opens a text box
   showing `## Roadmap` and `**bold**`, with its own Edit / Preview / Split switch. The same text is
   drawn three ways, and every edit costs a tap. The New sheet describes the type as "With the keyboard,
   in Markdown". The fix is one surface that renders when you are not typing in it (already on the list
   as Tier 7.2). The cheap first step is to open straight into the editor and drop Split.
2. **A new typed note does not put the cursor anywhere, and quick captures are all called "Untitled".**
   S ✔ New, then choose from six entries, then tap the body: three taps and a decision before the first
   letter. Notes saved from the home box have an empty title, so a list of them is a column of
   "Untitled". Fix: focus the body; show the first line as the title when there is none.
3. **The ways to start a note appear twice on every screen.** S to M
   Phone home is the capture box plus four tiles (Write, 1:1, Meeting, Photo) taking about 40% of the
   screen; the New tab then opens a six-entry sheet with the same choices. Three of the four tiles are
   pen or work pages. This contradicts a decision you made on 2026-11-25 (tiles on the phone, box
   first), so it is yours to keep. SUITE_TODO already lists "per-user choice of what New offers".
4. **Notes are split across seven lists, and the phone files the others under "Tags".** M
   Notes, Dailies, Meetings, 1:1s, Everything, Archived, Recently deleted. "Notes" means "not the other
   three". Reaching a meeting on a phone is four taps. One list with a row of kind chips would keep the
   separation you asked for in NOTE_KINDS_SPEC and remove the hunt.
5. **Eight controls sit above the first note**: count, Select, Tags, three sorts, three type filters.
   The type filter repeats the glyph on each row. S
6. **Three ways to put a note away**: Archive (kept forever, hidden everywhere), Delete (30 days),
   plus Pin as a fourth state. Archive and Delete sit side by side as bare icons. M
7. **The ⋯ menu has up to nine items and the viewer offers a different set.** "Save now" in an app
   that autosaves; Print first. S
8. **Many AI verbs with unclear names**: Fold in, Compose, Compose N notes, Convert to text, Turn into a
   diagram, Send tasks, Photo of a page. Fold in appears as an unlabelled icon next to Save on home, and
   every Android share now stops to ask "new note or add to an existing one". Suggest: share saves at
   once with "Add to a note instead" in the toast. M
9. **Settings are mostly noise.** S ✔ The font slider runs 10 to 24 but the editor never goes below 16
   and the viewer ignores it, so most of its range does nothing. "1:1 tag" is a raw tag path shown to
   everyone. Two rows do nothing.
10. Smaller: back goes to different places from the viewer and the editor; the phone sketch editor
    opens on the hand tool with the canvas a third of the way down; search's empty state tells a phone
    user to "Press /"; the sign-in page says "Built for developers who think in text"; possibly a
    "Loading note…" flash on every open (not confirmed in a browser).

### Over-engineered

- **Locking and encryption exist only in code.** ✔ Nothing can lock a note, but the idea runs through
  14 gateway files, and the app tells people "Locked notes aren't readable yet — this feature is in
  progress". Cut it, after checking no note is flagged.
- **AI document machinery**: Fold in about 1,900 lines both sides, Compose about 1,300, select and
  archive about 960 (mostly there to feed Compose), Diagram about 1,000 plus a chart library. Diagram
  came from a one-line request and has never been run on a real page. Convert, Send tasks and automatic
  transcription are core to the pen and stay.
- **A tail for the three note types removed on 11-25**: HTML sanitising, a browser-emulation library,
  mind-map handling. Kept alive only because restoring an old version writes its old type back. Convert
  on restore and the tail can go.
- **Two data layers kept in step by hand**: Apollo for lists and the editor, a separate store for home
  and search, and tags from three sources.
- **Dead**: an unused header component, a 235-line register page that only redirects, old-bundle
  arguments.
- Scale, for proportion: 20,700 lines of client, 16,600 of tests, 8,100 in the gateway, 105 scenes.

### Questions

1. Do you use Fold in, Compose, Diagram, or Archive outside Compose? (Five counts in the database would
   answer this; I did not run them.)
2. One Notes list with kind chips, or separate places as now?
3. Should the tiles stay on the phone home?
4. May typed notes open straight into the editor?
5. Tags: chips, inline `#tags`, or both? Nested beyond the 1:1 folder?
6. Should Android share save at once?
7. May restoring an old version convert it to Markdown?

---

## BookGeek

The per-reader overlay is the right size for two readers. The reader itself is minimal and good. Undo
instead of confirm, the Read date filling itself in, and the Used Bookstore look should stay.

### Complicated to use

1. **Eight shelves that overlap.** M
   Reading, On Reader, Unread, Read, Want to read, Abandoned, Need to find, custom ones, and "No shelf".
   "No shelf" and "Unread" are the same list. "On Reader" is kept by hand: sending to the Kindle does not
   set it. "Need to find" overlaps Owned. "Abandoned" is "Gave up" on its sticker. Five of nine fit on a
   phone. Suggest: Reading, Want to read, Read, Gave up, plus custom.
2. **Progress is three things that never talk.** M ✔
   The shelf, a percent slider on every book including unread ones, and the reader's place on this
   device. Tapping Read does not move the book to Reading; the reader works out a percentage and never
   saves it; 100% does not offer "Read". You ruled out syncing reading *position*; saving a percentage
   is a different thing, but it is close enough to raise with you first.
3. **Adding a book is a typing form, and the file you attach is ignored.** S to M
   Title is typed by hand even with the file in hand; cover and description need two more trips through
   ⋯. "Manga or comic?" is asked every time. Suggest: choose the file first, fill in from it. (You
   stopped manga *detection* from the file; this does not reopen that.)
4. **Four ways to fill the same fields**: Edit, Enrich, AI draft, Change cover. One "Fill in details"
   would do.
5. **Your review sits at the bottom of the shared "Edit metadata" form**, one field from the publisher
   and ISBN that change the book for both of you.
6. **Five ways to get a book onto a device**: read here, email to Kindle, download, the device basket
   with its device word, and a PIN site browsed on the Kindle. Plus the hand-kept shelf.
7. **Settings is an admin console**: Goodreads import (documented as one-time, then retired), dedupe,
   rescan, an AI "Check" readout.
8. **Filters: nine sections, nine sorts**, seven sections open by default, shelves shown twice on
   desktop. Config only. S
9. **Four kinds of tag**, and the "Unsorted 285" group is waiting on a review file that has had no
   answer since 09-26.
10. Smaller: a ✓ on cards means Owned and reads as "confirmed unread"; the app opens on all 554 books by
    title, not on what you are reading.

### Over-engineered

- **Device delivery**: the basket is about 2,450 lines, including a 1,521-line word list used only to
  make basket addresses ✔; the Kindle PIN site is another 680. Both do "pick here, fetch on the Kindle".
- **The per-reader cleanup never finished**: the old shared shelf, rating, review and progress fields
  are still on every book, unread by anything. Removal was scheduled and is a data change, so yours to
  call.
- **"For old tabs" compatibility, two months on**: flat query arguments, saved views written in two
  shapes. Production had two saved views.
- **Dead**: two gateway search queries and a merge route with no caller.
- **The AI assistant**: about 1,070 lines, off by default, usage unknown. It already logs when it is
  used, so the answer exists.
- **Docs drift**: CONTEXT.md still describes shelves as shared, and two env keys nothing reads.

### Questions

1. Which device routes do you each use?
2. Do you use On Reader, Need to find, or any custom shelf? Is Want to read versus Unread worth keeping?
3. Does anyone read in the browser reader? May it move the book to Reading and save its percentage?
4. Is the assistant on for either of you?
5. Will you do the 285-row tag review, or should Unsorted be hidden?
6. Is the rollback window over, so the old fields can go (after a dump)?
7. Should Heather see library maintenance at all?

---

## GameGeek

Playing following what is installed, hidden games being removed, the drop-folder import and strict
metadata matching are all right, subtle, and invisible. One-tap stars on cards and the three-button bar
are right.

### Complicated to use

1. **"What should I play?" does not follow the taste model.** M ✔
   TASTE_MODEL.md says it draws from Playing first, that 3★ and 2★ are signals against a type, and that
   hours are not a signal. The code treats a game as loved if it is a favourite, rated 4 or more, **or
   has five hours played**; it only ever suggests games with **zero hours on Backlog or no shelf**, so an
   installed, ready game is never suggested; low ratings are not used at all. The feature was specified
   on 10-02, before the no-hours decision on 11-16, and was never brought back in line. It is also off
   by default, so Heather gets no help choosing.
2. **Custom shelves fight the built-in ones.** S to M
   A game has one shelf, so putting it on "Couch co-op" takes it off Playing, and the install rule then
   ignores it. Couch co-op is already a Mode, and tags and saved views also group games: four ways to do
   one thing.
3. **Three ways to say how far along you are**: a progress slider (also drawn on the cover), the
   Finished shelf, and Playthroughs with dates, difficulty and completion. Plus Notes and a separate
   Review, and a Favourite next to 5★. None of it feeds anything except Favourite. S each
4. **Two "change shelf" buttons a screen apart, and a "Rate" button that only scrolls to the stars.** S
5. **Twelve filter sections.** M Store, Platform and Format are three filters over the same thing, in
   a library that is nearly all PC and digital. "Played" is built on hours. Length is both a filter and
   a sort.
6. **Leftovers of the retired install prompt** still ship: a Cleanup switch, a banner, a mutation, a
   scene. About 500 lines. The import has not set that flag since 10-09. S
7. **Settings leads with the fallback.** S The page opens on manual upload with a dry run and an
   "Include 241 games hidden in Playnite" switch, which contradicts your rule that hidden means removed.
   The automatic import, which is the real feed, is one grey line. A whole card explains why there are
   no store importers.
8. **Ten settings cards for one real setting.** The Metadata card is a server panel; its "keys missing"
   states can no longer occur.

### Over-engineered

- **Hours machinery that outlived the decision** ✔: the import still adds up playtime, uses it to choose
  a new game's shelf, and counts a change in hours as "Updated" (the 178 "Updated" in the preview are the
  178 with playtime). The gateway still has session mutations, an hours sort and the Played filter. 150
  to 250 lines. Removing schema fields needs the usual order: gateway first.
- **Enrichment, about 2,900 lines**: four providers, backoff, retry-when-a-new-provider-appears,
  fingerprints of every filled field so Unlink spares later edits. It earns the covers and tags, but the
  library was backfilled in September and now sees a handful of games per export. 300 to 500 lines could
  go (the new-provider retry, the fourth provider, the fingerprints). Not urgent: it is invisible.
- **Two Playnite front doors.** The drop folder is right. The manual path uploads the file twice for a
  preview nobody needs.
- **Three gateway queries with no caller**, there for the parked MCP branch.
- **Old plans that still read as live**: SUITE_TODO lists GameGeek phases with Steam and CSV imports and
  hours stats; the nav config promises Tonight, Journal and Stats. They invite rebuilding what you
  removed. (SUITE_TODO is yours; I have not touched it.)

### Questions

1. Should the picker draw from Playing first, as the taste model says, or is it meant to be "what to
   start next from Backlog"? Should low ratings steer it away from a type?
2. Do either of you have custom shelves?
3. Do you use the progress slider, Playthroughs, or the separate Review?
4. With tracking off in Playnite, does "last played" still change?
5. Should the play assistant be on for Heather?
6. Any reason ever to import hidden games?
7. Keep the MCP queries on main, or move them to the parked branch?

---

## If I were ordering the work

Not a plan, a starting point for the conversation.

1. **TodoGeek repeats and reminders.** The only place where a zero-friction app fails at something you
   asked for by name, and where it is quietly wrong (the 9am, the single reminder).
2. **NoteGeek typed notes**: cursor in the body, first line as title, open into the editor. Small, and
   it touches every note you type. The one-surface editor is the larger follow-up.
3. **GameGeek recommender brought in line with the taste model**, and hours removed from the import.
4. **BookGeek shelves and progress**, after you answer which shelves and device routes are used.
5. **One deletion pass per app** for the retired plumbing. No behaviour change, each its own revertable
   commit, gateway removals in the safe order.
6. **A usage count** before deciding anything about the AI features: read-only, a few queries.

What I would not touch: TodoGeek's add and tick flow, NoteGeek's search and pen path, BookGeek's reader
and per-reader overlay, GameGeek's import rules.
