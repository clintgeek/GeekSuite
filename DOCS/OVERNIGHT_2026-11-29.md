# Overnight UI/UX pass, 2026-11-29

Chef's ask before bed: make every app in the suite mentally friction free and pleasant, simplify where it
makes sense, remove what is overcomplicated or unnecessary, document it, and commit in reversible commits.

**State: committed on `main` locally, NOT pushed.** A push deploys (GitHub Actions, ghcr.io, Watchtower) and
restarts the fleet, so it waits for Chef's word. Nothing was deployed, no data was touched, no migration was
run, and no GraphQL field was removed.

Each app has its own write-up with every decision, what was left alone, and questions for Chef:
`apps/<app>/DOCS/OVERNIGHT_2026-11-29.md` (StartGeek: `apps/startgeek/DOCS/`). TodoGeek also has the full
review that started this: `apps/todogeek/DOCS/UX_REVIEW_2026-11-29.md`.

## How to undo anything

Every line below is one commit. `git revert <hash>` undoes that one change and nothing else, with two
exceptions noted in place. `git log 39a5b5a0..HEAD` lists all of them; `39a5b5a0` is what is deployed.

## What changed, by app

### TodoGeek (the model for the rest: Chef's five answers)
- `ffff3dbd` **One list, one flag.** A task typed with no date has no date: it sits on Today and never goes
  late. Priority is one flag (Important). The Anytime section and the phone drawer are gone. Late tasks sit
  under one "N late" line with "Remove dates".
- `bed714d7` An order set by hand carries over to later days.
- `15e1628d`, `2119ffed` Shared task grammar: "no date typed means no date" (opt-in per app), and repeats in
  plain words ("every weekday", "every 2 weeks").
- `0c047eca` Repeats on named days use local days; clearing a series' time makes it date-only.
- `485ecf51`, `090102f3` The tag filter lives on Today and Upcoming; repeats and reminders are visible in the
  editor; the review's smaller items. `090102f3` also moves the Private button out of the add box and is not
  separable from the rest of that commit without a hand edit.
- `407e4606` StartGeek's glance lists tasks with no date as due.

### StartGeek and GeekDay (the other two places today's list shows)
- `ce851da3` StartGeek capture follows TodoGeek's rules. `fcc9530f` each task is listed once, the dot is red
  only when late, shorter help. `31fa8928` less padding on the phone hero.
- `cc7cce1a` GeekDay: one Important flag, repeats in plain words, "Late". `6a4f21ff` the phone header shows
  the whole date. `61302955` the phone task list gets 60% of the screen.

### NoteGeek
- `1626a98b` Tap a typed note's text to write there; one Edit and one menu on the viewer; Split view removed
  (Edit and Preview remain).
- `2c1c1a06` A note with no title is named by its first words. `80848312` one sort button.
  `3c4dee90` Settings loses two rows that did nothing; the 1:1 tag is behind "More settings".
  `58afa41a` "Type a note" no longer says Markdown.

### FitnessGeek
- `1ddac06c` Today shows no number nobody measured (streak, steps, macro targets).
- `f39812af` The plan note sits under "What did you eat?" on phones.
- `cb90a401` Medications: a row is one button, Remove is in the dialog, two export choices.

### BookGeek
- `ff2cf853` no Owned tick on cards; `d196505b` Shelf, Author, Tags filters open by default; `bac2400d`
  "Just for you" fields first when editing; `24b9197d` Library maintenance behind one tap; `88f475d4` empty
  built-in shelves hidden, "Abandoned" reads "Gave up".
- `263e877a` **New behaviour:** reading a book in the app moves it to Reading and saves progress. Chef had
  not answered this one; it is its own commit so it can go on its own.

### GameGeek
- `592323c4` chips are 44px; `1d8b39fd` Settings leads with the auto-import; `3ed654f2` one "My take" panel,
  no Played filter, the retired install prompt removed.

### ThingGeek
- `92dab9f1`, `fedb7d6d` Search: a plain word also matches a thing's type and the places it is inside; the
  helper leads with plain words.
- `fe2b29dd` A place's page leads with what is inside; Where shows two actions and a menu; New location is
  folded. `3b41b8cf` "Adding lots?" goes straight into the place's walk. `f5f31fed` Settings reordered.

### NewsGeek
- `635c1c4c` tighter phone masthead; `85c90ae4` Sources is a reader's list first; `cf37dca9` feed
  diagnostics behind "Feed details"; `144157aa` one menu item dropped; `14d962af` the story page is part of
  the shell and the coverage line is one link to it.

### FlockGeek
- `ce230fb7` Home: log today's eggs in one tap, with Undo; three numbers. `bf310579` one summary line per
  record on phones, plainer words. `b9f64229` fewer chips, search only on long lists.

### StoryGeek
- `96137be6` Carry on first; Begin a tale is one page; the canon record behind one tap. `b875875f` one row of
  chrome on the phone play screen. `3412e0dd` sidebar tidy.

### BaseGeek (admin console)
- `c0246e20` AI app cards show routing as one line; `5eb50775` sidebar reads AI, Databases, Users;
  `968a43c2` Users in plain words, no delete button on your own row; `ae847834` the AI page opens at the top.

### Housekeeping
- `d0f8aabd` regenerates `DOCS/GRAPHQL.md`. The pushed commit `39a5b5a0` is red in CI on exactly this check;
  this commit fixes it and goes out with the next push.

### Found by the harness afterwards and fixed
- `822b3a52` ThingGeek place picker: the "Nothing called … yet" line was a row inside the listbox.
- `28c2d2fd` NoteGeek Settings: the Dark mode switch and font slider had no name for a screen reader.

## Verification

- **Tests and lint:** every app's own suite and lint pass. task-grammar 20, TodoGeek 588, NoteGeek 1,148,
  FitnessGeek 1,516 of 1,517, ThingGeek 561, BookGeek 444, NewsGeek 384, GeekDay 335, BaseGeek console 297,
  GameGeek 201, StoryGeek 136, FlockGeek 103, StartGeek 102. Gateway: 3,872 passed, with the BookGeek schema
  parity suite (10 tests) failing inside the full run. That suite and the one FitnessGeek test pass when run
  alone (24 of 24; 14 of 14): the machine was loaded all night (4 cores, and a large unpack running on the
  same disk). A fresh full gateway run at 07:37 passed outright: 197 suites, 3,882 tests, 1 skipped.
- **GraphQL checks:** `gql-audit` and `gql-surface` exit 0.
- **Mobile harness** (`--enforce-a11y --desktop --tablet`, screenshots looked at): PASS for TodoGeek, NewsGeek,
  GeekDay, StoryGeek, BaseGeek, GameGeek, BookGeek, FitnessGeek. NoteGeek and ThingGeek failed, were fixed
  (above) and re-run: both PASS (ThingGeek 568 scenes, NoteGeek 798, 0 findings).
- **Not gated, left alone:** FlockGeek (Birds table sort headers) and StartGeek (most links) have tap targets
  under 44px on a landscape tablet only. CI gates tablet for NoteGeek and TodoGeek only; both apps are clean
  on phone and desktop. Not checked whether these predate tonight.
- **Not verified at all:** nothing was tried on a real iPhone or Android phone, and there is no usage data
  (the production database query was denied, so nothing was removed on the grounds that "nobody uses it").

## Questions for Chef

Decisions made for you that you may want to reverse:
1. **BookGeek `263e877a`:** reading in the app now moves the book to Reading and saves progress. Keep?
   (Saving in the background is unreliable on iOS.)
2. **TodoGeek:** the Private button left the add box (reverses plan item 3.17). `!medium` and `!low` are
   accepted and set nothing. Tasks that already have a date will show late once; "Remove dates" clears them.
3. **NewsGeek `14d962af`:** the coverage line is one link to the story page (changes the 11-27 placement).
4. **GeekDay `61302955`:** the phone task list takes 60% of the screen, though the spec says phones are
   "not designed for". The week view still puts undated tasks under "Not scheduled", and GeekDay's own
   capture still stamps today's date.
5. **GameGeek:** saved views that used the Played filter or "Last played" lose that part.
6. **ThingGeek:** a container's page shows Inside before the claim-readiness block on a phone; plain-word
   search now matches more.
7. **FlockGeek:** the one-tap egg log has only an 8-second Undo. Home also has both a "Log eggs" link and
   a "Log eggs" floating button.

Things seen and not changed, because only you can say:
8. The shared task grammar still parses `~blocked`, `$^note` and three priority levels (StartGeek's AI
   drafts depend on them, and the gateway's draft prompt still mentions medium/low).
9. StoryGeek has "paused" and "abandoned" statuses with no way to set them in the UI.
10. BaseGeek's API still lets an admin delete their own account; only the button on your own row is gone.
11. StartGeek says "Overdue" where TodoGeek and GeekDay say "Late"; the gateway lists some events twice
    (hidden client-side only).
12. NoteGeek's tap-to-write may need a second tap on an iPhone; old 9am repeats in TodoGeek are fixed by
    hand with "Remove time" then "Save every one"; notification Done/Tomorrow act through URL parameters.
