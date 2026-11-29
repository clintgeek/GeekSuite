# NewsGeek overnight pass (2026-11-29)

NewsGeek is Chef's county paper: open it, read Top Stories and Local, then the
state, nation and world, and be done. The 2026-11-27 rebuild (stories, coverage
ranking, Top Stories, the story page) is what made it worth opening, so nothing
here redesigns it. What was in the way was the rebuild's loose ends and the
older screens around it: the story page was not wired into the shell (no title,
no back arrow on a phone), the way to it was two taps into a disclosure, the
front page's masthead took about half a phone screen before the first headline,
and Sources and the source page read like the ingest desk's log rather than a
reader's list. No gateway field was added and nothing in clustering, ranking,
fetch schedules or AI routing was touched.

Screenshots used to judge: `tools/mobile-harness/out/final1/newsgeek/`
(2026-11-26, the newest set; it predates Top Stories and the story page, so
those were judged from the code and the harness fixture).

## Units

### 1. The story page is part of the shell
- **Now:** `/story/:id` has its own route entry: the top bar says "Story", the
  Today tab stays lit, and the phone gets the top bar's back arrow. The in-page
  link is for wider screens only and goes back where the reader came from
  ("← Back", e.g. to Everything); on a deep link it is "← Today's paper". The
  gone state ("This story has left the paper.") has its own "Today's paper →".
- **Replaced:** the top bar said "NewsGeek", no tab was lit, no phone back
  arrow, and the only link always went to Today, even from Everything.
- **No longer reachable:** nothing.

### 2. A story's coverage is one tap
- **Now:** when an item has a story page, its quiet line reads "Also in PBS
  NewsHour +4 · All coverage →" and is one link to the story page, which lists
  every telling with its own headline and link out.
- **Replaced:** "Also in … ⌄" opened a list of the other outlets and "All
  coverage →" sat at its end: two taps, and the list was a second, shorter
  path to the same outlets the story page shows.
- **Unchanged:** an item with no story yet (copies of one headline only), and a
  telling on the story page itself, still open the list as before.
- **No longer reachable in one tap:** jumping straight from Today to another
  outlet's copy; it is on the story page, one tap further.
- This reverses a placement made on 2026-11-27 (by Sage, under Chef's "do
  whatever you think will fix this app" mandate), so it is its own commit.

### 3. The front page reaches the news sooner on a phone
- **Now:** below 600px the masthead is set tighter: nameplate 36px (was 44),
  less air between the rules, and the edition reads "Updated 8:05 AM" so it
  shares the dateline row with Free to read (it used to wrap to two lines).
  Nameplate, county line, rules and date are all still there; tablet and
  desktop are unchanged.
- **Why:** the first headline started at about half the screen height.

### 4. Sources is a reader's list first
- **Now:** a row is the name, any paywall/official badge, its switch, and one
  quiet line ("State · 22 this week"). A feed line shows only when that feed
  needs a look (stale, failing, broken, never fetched). The filter row is "All"
  and "Needs attention", and only appears when something needs attention.
  "Journalism", the normal kind, is no longer badged anywhere (rows, the Source
  sheet, the source page); Official and Aggregator still are.
- **Replaced:** every row printed "OK · host · last OK 3m ago" for every feed;
  chips for every status (Discovered, Verified, Active, Broken, Retired).
- **No longer reachable:** filtering by a single status. Broken is in Needs
  attention, Retired has its own section, and each feed's full record is on the
  source's page.

### 5. The source page: diagnostics behind "Feed details"
- **Now:** under the reader's block (In my paper, I subscribe, Priority, Recent
  stories, then At the desk for the adder/admin), Feeds, Covers, Access and
  Notes sit behind one "Feed details" disclosure. It starts **open** when any
  feed needs a look, shut on a healthy source. The header no longer says
  "Active" (the normal case); any other status is still said.
- **No longer reachable:** nothing; one tap on a healthy source.

### 6. No "Add open-with links…" in every story's ⋯ menu
- **Now:** a reader with no open-with links gets Open at publisher,
  Share/Copy link and Source settings.
- **Replaced:** an extra item on every story that sent them to Settings.
- **Still reachable:** Settings → Open-with links, and the Source sheet's "Open
  stories with" still says "Add open-with links in Settings".

## Evaluated and left alone
- **Today's order, Top Stories, why-chips, the end line, "More <section> →".**
  This is the rebuild; it reads well.
- **Free to read on the dateline.** One switch per page, owner-requested.
- **The Source sheet** (In my paper, I subscribe, Priority, Open stories with).
  Long, but every row is a reader decision Chef asked for.
- **Settings** (Home places, Reading, Open-with links, Publishers). Each section
  is a real per-reader setting; Home places decides what Local means.
- **Everything's section flags and "Older stories".** Fine as they are.
- **Read/unread and Saved.** Read state is only the faint ink of a visited
  headline. Proper read state and Saved are N2 and need gateway fields; not
  for tonight.
- **The bottom tabs (Today · Everything · Sources).** Sources as a primary tab
  is a little desk-like for a reader, but it is also where sources are turned
  on and off; moving it is a navigation change for Chef to make.

## Questions for Chef
- Do you use Everything, or is Today plus "More <section> →" enough? If not,
  the tab bar could be Today · Sources and Everything a link at the end of the
  paper (it already is).
- Is the "Suggested" list at the foot of Sources (publishers Google News shows
  that we don't read directly) something you act on?
- Open-with links and per-publisher openers: still in use? They add a section
  to Settings, one to the Source sheet and one to Publishers.
- Should Sources move off the tab bar (into Settings or the account menu) now
  that turning sources on and off is rare?
