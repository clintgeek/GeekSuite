# GameGeek: overnight UI/UX pass, 2026-11-29

GameGeek is Chef's game library: what he owns, what is installed and ready (Playing), and what
he thought of it. Playnite's export feeds it, and he browses, rates and shelves games on his
phone. Browsing and rating already worked. What got in the way was leftovers. A filter and a
sort were still built on play tracking that is switched off. A retired install prompt still
had a banner and a filter switch. The detail sheet had two shelf buttons and two panels for
"what I think of it". Settings opened on the manual-upload fallback, with a server panel and an
explainer card in the way. The starting list was the GameGeek section of
`DOCS/FRICTION_REVIEW_2026-11.md`. Its recommender and import findings were fixed on 11-28 and
were not touched again.

Each unit below is separate and can be reverted on its own. Units 2 and 3 share
`utils/facets.js` and `utils/libraryFilter.js`. Units 2 and 4 share `views/detail/GameDetail.jsx`.

## Units

### 1. Genre and tag chips are 44px touch targets at every width
- **Now:** the genre and tag links on the detail sheet are 44x44 targets everywhere. The
  painted pill is still 28px.
- **Replaced:** the target dropped to 36px at md and up. A landscape tablet is a touch screen
  at md, so the harness found 94 tap-target failures there (e.g. 72x36).
- **Lost:** nothing. Rows on desktop sit a little taller.

### 2. The retired "Not installed anymore" prompt is gone from the app
- **Now:** no "how did it end?" banner on the detail sheet. No "Not installed anymore" switch or
  caption in the Cleanup filter section, and no chip for it. An old `?decide=1` link opens the
  whole library.
- **Why:** `PLAYNITE_IMPORT.md` records that on 2026-10-09 this flow was replaced: the import
  moves an uninstalled Playing game to Backlog itself and never sets the flag. Only rows
  flagged before then could still show the banner. Any shelf change clears such a flag
  (gateway `setGameState`), so the shelf picker still does the banner's job.
- **Kept:** the gateway's `resolveInstallFlag`, `installFlag`, `needsDecision` (filter and
  facet) for old tabs, and the stored flags.
- **Lost:** the four-answer shortcut for a leftover flagged game. Pick its shelf instead.

### 3. Filters: no "Played", no "Last played" sort; fewer sections open by default
- **Now:** the filter panel and phone sheet have no Played section. The sort menu has no Last
  played. List rows no longer say "Played Sep 22". The sheet opens with Shelf, Genre, Tags and
  Length expanded. Store, Platform, Modes, Release year, Format and Favourites are one tap each.
  A section you opened or closed yourself stays remembered as before.
- **Why:** Played was built on hours and `lastPlayedAt`, and Last played on `lastPlayedAt`.
  Both come from Playnite's activity tracking, which Chef has off (`TASTE_MODEL.md`), so they
  sorted and filtered by stale data. Twelve open sections made the phone sheet a long scroll.
- **Kept:** the gateway's `played` filter and facet and its `lastPlayed` sort, for old tabs.
  The CSV export still has a Last played column.
- **Lost:** a saved view that used Played opens without that one condition. A view sorted by
  Last played opens sorted by Title.

### 4. Detail: one place for each thing ("My take")
- **Now:** under the action bar (Shelf · Rate · More), one panel called **My take** holds the
  stars and their meaning, Favourite, and the Progress slider. Notes & review follows.
- **Replaced:** the "My shelf" panel (a Shelf row with a second Change button, Progress, Last
  played, Favourite) and the separate "My rating" panel.
- **Why:** the friction review counted two "change shelf" buttons a screen apart, and a Rate
  button that scrolled to stars a whole panel away. Now the bar's Shelf button is the only
  shelf control, and Rate lands on stars directly below the bar. Last played was stale (see
  unit 3).
- **Lost:** nothing. The shelf name is on the bar's Shelf button.

### 5. Settings: the real feed first, upkeep lower, no explainer card
- **Now:** the Playnite card is called "Playnite import". When the Nextcloud folder import is
  on, its status line leads the card at body size, then "Last imported...", then a quiet "Upload
  an export by hand". Without the folder import, "Choose your export" is the main control as
  before. One sentence says Playnite is how Steam, GOG, Epic and Amazon get in.
- The card order is: Playnite import, Platforms, Shelves, Play assistant, Shelves & ratings
  meanings, Metadata, Deleted games, Appearance, Account.
- **Metadata card:** one line of counts ("640 matched · 3 waiting · 2 no match"; zeros left
  out). A provider line shows only when a provider is off. Then Run now. It replaced five
  scoreboard tiles and a row of provider chips.
- **Removed:** the "GOG, Epic, Amazon & Luna" card (an explainer, not a setting; its point is
  the sentence above).
- **Lost:** nothing that did anything. The upload, dry run, preview, commit, Run now and the
  counts all remain.

### Harness
- Scene `21-install-decision` was removed (unit 2).
- Scene `20-shelf-sheet` looked for a "Status:" button that was renamed "Shelf:" on 11-18, so
  it skipped silently. It now finds the button.
- The `06-settings` comment was updated.

## Evaluated and left alone
- **The three-button action bar, one-tap stars on cards, the shelf strip on the phone:** the
  review called them right, and they are.
- **"What should I play?" off by default (review question 5):** an owner's decision with a
  cost attached (paid model calls). Left off.
- **Custom shelves vs Modes vs tags vs saved views (review "four ways"):** merging them would
  reshape data or remove a capability someone may use. Left as a question.
- **Progress slider, Playthroughs, the separate Review, Favourite next to 5 stars (review
  question 3):** no usage data. Progress and Favourite now sit in one panel. Nothing removed.
- **Store / Platform / Format as three filters:** they answer different questions for a
  Switch box vs a Game Pass title. They now start closed instead.
- **Enrichment internals, gateway MCP queries, and gateway hours/session fields:** invisible
  or gateway-only. The hours fields must stay until after 2026-11-30.
- **packages/collection** (shared with BookGeek): not edited.

## Questions for Chef
1. Do you use custom shelves (e.g. "Couch co-op")? A game has one shelf, so putting it there
   takes it off Playing, and Couch co-op is already a Mode. If not, the "Add a shelf" control
   could go.
2. Do you use Playthroughs (dates, difficulty, completion) or the separate Review field? If
   not, both could hide behind More.
3. Does Playnite's "last played" ever change with tracking off? If it does, Last played could
   come back as a sort.
4. Should the play assistant be on by default?
5. Is the Format filter (Game Pass / subscription, physical) worth a section, or would a
   single "Game Pass" switch do?
