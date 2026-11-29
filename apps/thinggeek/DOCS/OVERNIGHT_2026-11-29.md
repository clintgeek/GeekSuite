# ThingGeek — overnight UI/UX pass, 2026-11-29

ThingGeek is the household inventory: where a thing is, what it is, which box it is in, and the
records an insurer would ask for. Two people use it, and the test was Heather standing in the garage
with a phone in one hand: can she find a thing, or put one in a box, without thinking? Most of the app
already passed. The look (Storage Yard), Add on one screen, the Walk loop and the Move sheet were all
solid. What got in the way was smaller. Search only found a thing by its own text, so "garage" found
nothing and you had to know `in:garage`, and the search helper taught that syntax first. A room's page
showed a "Claim readiness: everything an insurer asks for is on file" panel and a "No value recorded"
box: for a room, both are wrong as well as noisy. A container's contents sat at the bottom of its page.
A Where level had five buttons over two rows. The place picker always showed a three-field "new
location" form under the list. Settings put a privacy essay and a second set of links ahead of the one
real setting.

Screenshots used for the review: `tools/mobile-harness/out/final1/thinggeek/` (2026-11-26, the newest
set; there is no `cleanup/thinggeek`).

## Units (each can be reverted on its own)

### 1. Search: a plain word also names the place and the type (gateway)
- **Now:** typing `garage` lists everything inside the Garage, at any depth. `boat` lists every Boat.
  `garage drill` finds a drill somewhere in the Garage. Words still AND together, and are still literal
  and case-insensitive. A place never lists itself: the Garage is still not a row, because locations
  are not inventory.
- **Before:** words matched only a thing's own name, notes, tags and attribute values. "Where is it?"
  needed `in:garage` and "show me the boats" needed `type:boat`.
- **How:** `filters.js` adds two alternatives to each word's `$or`: `typeId ∈ types whose name
  matches`, and `parentId ∈ (live things whose name matches + everything inside them)`. The reach is
  the same as `in:`, but by substring. There is no schema change and no change to what any AI or MCP
  call sees (the identifier rule is untouched). The harness fixture mirrors this.
- **Lost:** nothing. A word now matches more than before.

### 2. The search helper leads with plain words
- **Now:** "Type what it is or where it is: drill, garage, boat." Below it: "To narrow it" and the
  tokens as taps (`missing:receipt due:30d tag:fishing has:document before:2020`).
- **Before:** "Try type:boat tag:fishing in:garage missing:receipt / Also … or just type a name".
- **Lost:** `type:` and `in:` are no longer advertised. They still work when typed.

### 3. A place's page: Inside first, and no insurance panels for a room
- **Now (phone):** a location's or container's page leads with **Inside** (what is in the box, the
  van, the room). An item keeps Claim readiness first, as the owner set on 2026-10-01. A **location**
  drops Claim readiness and Value, plus Details, Dates, Accessories and Documents while they are empty.
- **Why:** the plan says locations are not inventory. For a room, the readiness panel said
  "Everything an insurer asks for is on file" (a false all-clear) and Value said "The insurance report
  totals whatever is here". People open a box's page to see what is in it.
- **Desktop:** a location's page is one column, since it has no insurance column to fill.
- **Lost:** nothing. Anything a location does have (a date, a document, an accessory) still shows.
  Edit and the action bar (Photo, Document) still reach every section.
- **Owner decision touched:** "the insurance payoff right under the action bar" on a phone. That still
  holds for items. For containers, Inside now comes before it. This is separable: revert the
  `insideFirst` lines in `ThingDetail.jsx` to undo only that part.

### 4. Where level: two actions and one ⋯
- **Now:** a level (phone drill-down) shows **Add here** and **Walk this room**, plus a ⋯ ("More for
  Garage"). The ⋯ holds Notes, photos & details (the place's own page), Print labels for these places,
  Add a location inside, Rename, Move to… and Show what's inside in the library.
- **Before:** Add here · Walk this room · Move · Its page · Print labels, wrapping onto two rows.
- **Lost:** nothing. Move, the place's page and labels are one extra tap away. "Its page" is renamed
  "Notes, photos & details".

### 5. The place picker: "New location…" folded
- **Now:** the "Where is it?" sheet is a filter box and the list, then one button: **New location…**,
  or **New location "Attic"…** when the filter holds text. Tapping it opens the same name / Inside / Add
  form, with the name filled in and focused.
- **Before:** the three-control form sat under the list every time, about a quarter of a phone sheet.
- **Lost:** nothing. Making a location now takes one extra tap.

### 6. Add: "Adding lots?" goes straight into the walk
- **Now:** under "Where it is", "Adding lots? Walk Garage instead" (or "…Walk a room instead" when no
  place is chosen). It opens Walk the room already in that place, with no "Which room are you walking?"
  step. It disappears once a name is typed or a photo is taken, so it can never drop what was started.
- **Before:** "Walk a whole room…" with a camera icon, which always asked for the room again and
  silently dropped a half-typed thing.

### 7. Settings: the setting first
- **Now:** Appearance, then the account, then "How identifiers are kept" (text unchanged).
- **Before:** the identifier essay, then "The household's setup" (links to Types, Where, Insurance and
  Trash), then Appearance and the account.
- **Lost:** the four duplicate links. Each is still one tap away in More (phone) or the sidebar
  (desktop). The Trash page states its own purge window.

## Evaluated and deliberately left alone
- **The look.** The Storage Yard identity, the Dymo tape, the murals and the roll-up doors are the
  owner's call and are kept as they are.
- **Add vs Walk vs "Save & add another".** These are three ways to add, but each has a reason. Add is
  one careful thing, and it allows "Nowhere yet". Save & add another keeps the tags, type and place for
  a shelf. Walk is camera-first and needs a place. Unit 6 makes the hand-off between them clean instead
  of removing one.
- **Add's fields.** Only the name is required. Photo, type, where and tags are optional, and where
  defaults to the last place used. Nothing to cut.
- **Phone navigation.** Things · Where · Add · Attention · More is right.
- **Needs attention and the Record check gauge.** Owner-designed and recently revised.
- **The Attic.** Security-sensitive and owner-specified; not touched.
- **Edit.** Already matches Add, after recent work.
- **The thing page's action bar** (Edit · Photo · Document · More). Fine.
- **Library header** (Filters · sort · view toggle). Already compact.

## Questions only the owner can answer
1. **Types in More.** "Types: what each kind of thing asks for" is a type editor (fields, identifiers,
   kinds): admin. Should it move into Settings, leaving More with Insurance, Attic, Trash and Settings?
2. **Saved views.** They sit at the foot of the More sheet. Does anyone use them? If not, they could go
   behind a tap.
3. **The Where top-level mural.** "The storage yard" hero takes about a fifth of the phone screen above
   a single House unit. Keep it full height, or shorten it on the top level?
