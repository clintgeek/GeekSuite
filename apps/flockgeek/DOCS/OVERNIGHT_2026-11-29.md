# FlockGeek: overnight UI/UX pass, 2026-11-29

FlockGeek is a backyard flock ledger ("Field Ledger": parchment, amber, DM Serif
numerals). Its daily job is recording the day's eggs, done standing in a run with
a phone in one hand. Birds, groups, hatches, pairings and pens are the
occasional bookkeeping around that. The app was already in good shape (a
three-tap egg log, a Today line, themed dialogs). What was still in the way: the
day's job took three taps behind a FAB and a sheet when the app already knew the
pen, the usual count and the days covered; Home spent most of the phone screen
on a three-line greeting and five stats (two of them low value, one of them
wrong); and every list on a phone drew each record as a tall label/value table,
two records to a screen.

Screenshots used for the evaluation: `tools/mobile-harness/out/final1/flockgeek/`
(2026-11-26, the newest set; there is no `cleanup/flockgeek`).

## Units

### 1. Home: log today's eggs in one tap
**Now:** while today is not logged, Home's Today line reads "How many eggs from
North Coop?" over five big count buttons (56px tall, serif numerals) around the
usual count at that pen, plus "Other". One tap on a count logs it: today, that
pen, covering the days since the last harvest there. The toast says
"Logged 9 eggs · North Coop" and carries **Undo** (8 s). The line then flips to
"Today: 9 eggs · North Coop". When the last harvest at the pen was more than a
day ago, the line says so before the tap ("Counts as 3 days, since the last
harvest on 26 Nov"). "Other" opens the full harvest sheet on a phone (another
count, another pen, a note, other days) or goes to the Egg log on a desktop.

**Replaced:** "Today: not logged yet · Log eggs" (which opened the sheet), and
on desktop the "Log today's eggs" button and the "View birds / Groups" links
under it (the sidebar has both).

**Why:** the app already decides pen, counts and days for the sheet
(`utils/harvestDefaults.js`); asking the person to confirm each of them was the
friction. One tap is safe because Undo removes exactly the record just made.

**When the app does not guess:** two or more pens and none remembered on this
device. Then the line keeps "Today: not logged yet · Log eggs" (the sheet, where
the pen is picked), and from the next morning it is one tap. Counts also stay
disabled until the last-harvest read for the pen has answered, so a tap can
never log "1 day" for a pen last collected three days ago.

**Still reachable:** everything. The "Log eggs" FAB and sheet are unchanged.

Files: `components/home/TodayLine.jsx`, `hooks/useQuickLog.jsx` (new),
`utils/harvestDefaults.js` (`defaultPen`, `daysSinceHarvest`), `pages/HomePage.jsx`.

### 2. Home: three numbers and a one-line greeting
**Now:** the greeting is one smaller serif line with the date above it (the
"Here's what's happening with your flock today." sentence is gone). The stat
strip is three numbers in one row on a phone: Eggs / day (14-day average),
Laying hens, Birds. The activity feed says "1 egg logged" (was "1 eggs") and
"24 eggs set to hatch" (was "Hatch:" followed by the notes, empty for most).

**Removed from Home:** "Groups" (a count; the Groups tab has the list) and
"Hatches · recent", which was in fact the count of every hatch ever logged. Home
no longer reads the groups list at all, so a failed groups read can no longer
blank the page.

Files: `components/home/SummaryCards.jsx`, `hooks/useHomeData.js`,
`pages/HomePage.jsx` (shared with unit 1).

### 3. Logging wording: the sheet and the past-day entry
**Now:** in the harvest sheet the disabled button says "Pick a count" instead of
"Log 0 Eggs", and "Log 9 eggs" in sentence case; the select is "Pen" (was
"Location / Pen"), the one-pen line is "Pen: North Coop" (was a 📍 emoji),
"Add a note" (was "Add Notes"), "No earlier harvest at this pen". The desktop
panel is titled "Log today's eggs" (was "Quick Harvest Entry"). On the Egg log,
"Add Detailed Entry" (an outlined button that read as a second, fussier way to
log) is a quiet "Log an earlier day", and its dialog is titled the same: it is
the one way to log a day other than today.

Files: `components/QuickHarvestEntry.jsx`, `pages/EggLogPage.jsx` (shared with
unit 4).

### 4. Phone lists: one summary line per record
**Now:** on a phone, Egg log, Birds, Hatch log and Pairings cards are the title
plus one line: "9 eggs · North Coop" (days and rate only when a harvest covers
more than one day; the note only when there is one); "Henrietta · Hen · Buff
Orpington · hatched 9 Jun 2024" (a status chip only when the bird is not
active); "24 set · 23 fertile · 23 hatched (96%)" with Incubating/Hatched and a
second line for hatch date and sexes; "1 rooster · 3 hens · Spring 2026" (an
Inactive chip only when inactive). About three times as many records fit on a
screen.

**Replaced:** a label/value table per card (LOCATION, EGGS, DAYS, RATE,
NOTES "-"...). Every field is still one tap away (⋯ → Edit) and the desktop
tables are unchanged. `ResponsiveTable` keeps the old card for any page that
does not pass `cardSummary` (none today).

Files: `components/primitives/ResponsiveTable.jsx` (`cardSummary` prop),
`pages/EggLogPage.jsx`, `pages/BirdsPage.jsx`, `pages/HatchLogPage.jsx`,
`pages/PairingsPage.jsx`.

### 5. Groups: mark only the exceptions
**Now:** a running group wears no status chip; one that has ended says "Ended",
one that has not started says "Not started" (was "Active" on nearly every row
and "Inactive" on the rest). Search and the purpose filter show only when there
are more than six groups (or a filter is set). Edit and delete are outlined
icons in the secondary text colour; delete turns red on hover and still asks in
the themed dialog. The row of solid red trash cans read as an alarm.

Files: `pages/GroupsPage.jsx`.

## Evaluated and left alone
- **The bottom tab bar** (Home, Eggs, Birds, Hatch, Groups). Hatch and Groups
  are occasional, but a five-tab bar is the suite grammar and nothing better
  would take their place.
- **The harvest sheet's structure** (stepper, counts, "Covers 1 day · Change",
  notes). It was rebuilt on 2026-11-18 and works; only words changed. It is now
  the "Other" path, not the daily one.
- **The seasonal note** at the foot of Home: below the fold, quiet, and part of
  the ledger's character.
- **Birds' desktop accordion editor, Locations, Pairings forms, Settings.**
  Setup screens used rarely; no friction worth the risk overnight.
- **Delete confirmations.** The gateway has no restore, so deletes still ask
  (see `ConfirmDelete.jsx`). The one-tap log's Undo is the undo of a create (it
  deletes the record it just made) and needs no restore.
- **Dead code:** `components/HeroCard.jsx` (a starter-kit card linking to
  `/README.md`) and `components/home/QuickActions.jsx` are imported by nothing
  but a test. Not deleted tonight; safe to remove.

## Questions only the owner can answer
1. Is the household's flock really one or two pens most mornings? With three or
   more pens walked in a row, a per-pen one-tap row (one line per pen) could
   replace the single remembered pen. Not built: no usage data.
2. Pairings and Hatch log are a breeding workflow. If you do not breed, should
   they leave the tab bar and the sidebar's main sections (behind Setup)?
3. The Birds form has fifteen fields (strain, cross, foundation stock,
   temperament score, status reason...). Are any of them ever filled in? They
   could fold behind "More details".
4. Groups have a "Type" free-text field next to "Purpose". Is Type used, or is
   it a second name for the same thing?
