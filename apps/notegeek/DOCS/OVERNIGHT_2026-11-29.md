# NoteGeek: overnight UI/UX pass, 2026-11-29

NoteGeek is where Chef (and Heather) put things down and find them again: a typed note from the phone,
a handwritten page on the tablet, a photo of a notebook page, then search that understands what you
meant. The bar is "pretty much zero mental friction". Capture and search already met it. What was in
the way was everything around a typed note: it opened read-only, the pencil was one of five bare icons,
the editor then opened with no caret and offered a third "Split" way of drawing the same text, quick
captures were listed as "Untitled", and the list put five controls in a row above the first note. The
starting list was the NoteGeek section of `DOCS/FRICTION_REVIEW_2026-11.md`; each finding was checked in
the code before anything was changed.

Each unit below is one idea and can be reverted on its own (units 1 and 2 share `NoteViewer.jsx`; see the
note under unit 2).

## Unit 1: tap the text to write

**Now.** A typed note still opens rendered. A tap anywhere on its text opens the editor with the caret
in the line that was tapped, scrolled into view, ready to type. "Type a note" (and any new typed note)
opens with the caret in the body. The editor has two views, Edit and Preview.

**Replaced.** Opening a note, finding the pencil among five icons, landing in raw Markdown with no caret,
then scrolling to the line and tapping again. A new typed note needed a tap on the body before the first
letter. On a tablet or desktop the editor also offered Split (source beside preview).

**Why.** The review's headline: "A typed note opens read-only, then into raw Markdown. Every edit pays
for it." Its "Question 4" (may typed notes open straight into the editor?) was never answered, so the
viewer stays: reading a recipe on a phone still shows the rendered note, and nothing about reading
changed. The tap makes the rendered note itself the way into writing, so the cost of an edit is one tap
on the words you want to change. The full "one surface" (Tier 7.2) is still the eventual answer.

**How.** `utils/tapToWrite.js`: a rehype plugin puts each rendered block's source range on it; a tap's
position in the block's text becomes a caret in the source (block markup like `## ` or `- [ ] ` is
skipped; inline markup before the tap can shift it by a few characters, which still lands on the right
line). Links, tags, task boxes, tables, code blocks, diagrams and a text selection keep their own taps.
Notes in Recently deleted stay read-only. On iOS the keyboard may need one more tap (Safari does not
raise it for a focus that follows a navigation); the caret is already in place.

**No longer reachable.** Split view. Preview is still a tap away in the editor, and the viewer is the
rendered note.

## Unit 2: the viewer has one labelled Edit and the editor's ⋯ menu; Back goes back

**Now.** The viewer's head reads: Back, "Typed", **Edit**, ⋯. The ⋯ menu is the same component as the
editor's: Pin, Fold in new info, Print or save as PDF, Archive, Delete note. Back returns to wherever
the note was opened from (Home, search, a tag, a `[[link]]`); a note opened straight from its address
goes back to all notes.

**Replaced.** Five bare icons (pencil, merge glyph, printer, archive box, bin), Archive and Delete side by
side; the viewer offered a different set from the editor (no Pin); Back always went to /notes, so a note
opened from Home or a search lost your place.

**Why.** Review items 6, 7 and 10 ("Archive and Delete sit side by side as bare icons", "the viewer offers
a different set", "back goes to different places from the viewer and the editor").

**No longer reachable.** Nothing; every action is in the menu, and Pin is new in the viewer.

**Shares a file with unit 1** (`components/NoteViewer.jsx`): commit them together, or revert both.

## Unit 3: the ⋯ menu leads with what you do to a note; no "Save now"

**Now.** Pin, Version history, Fold in new info, Compose a document, (handwriting: Convert, Turn into a
diagram, Send tasks), Print or save as PDF, Archive, then Delete note.

**Replaced.** Print first, and "Save now" in the middle, in an app that autosaves.

**Why.** Review item 7. A failed save already shows a loud alert with Retry beside the menu, and
Ctrl/Cmd+S still saves at once.

**No longer reachable.** The "Save now" menu item (the save itself is unchanged and automatic).

## Unit 4: a note with no title is named by its first words

**Now.** In the lists (Home, Notes, a tag's page, Archived, Recently deleted) a note with no title is
named by its opening words, cut at a word, and the preview line carries on from there. Search results
are unchanged: their rows carry the matched passage, not the note's opening, so an untitled hit still
reads "Untitled" there. A handwritten
note with no title is named by its transcript. "Untitled" appears only when there are no words at all.

**Replaced.** A column of "Untitled" for quick captures (Home's box saves no title, deliberately, 1.21).

**Why.** Review item 2. Nothing is written: the stored title stays empty and the editor still shows its
"Untitled note" placeholder.

## Unit 5: the notes list sorts from one button

**Now.** Above the list: the count, Select, Tags (phone), and one quiet button naming the order, "Recent ▾",
whose menu offers Recently edited, Date created, Title A to Z.

**Replaced.** Three sort buttons side by side, so eight controls sat above the first note on a phone.

**Why.** Review item 5. The type chips (All, Typed, Handwritten) stay: the pen notes are a real
distinction Chef uses.

## Unit 6: Settings shows what someone would change

**Now.** Account, Appearance (dark mode, editor font size), Handwriting (automatic reading), a
**More settings** row that opens the 1:1 tag, and Sign out.

**Replaced.** "Security · Managed by GeekSuite" and "NoteGeek v1.0 · Part of GeekSuite", rows that did
nothing, and the 1:1 tag (a raw tag path such as `fd/1on1`) shown to everyone.

**Why.** Review item 9 (the font slider half was already fixed 2026-11-28). The 1:1 tag is hidden behind
one tap, not removed: Chef set it up and may change it.

## Unit 7: words

"Type a note · With the keyboard, in Markdown" on the New sheet now says "With the keyboard". Nobody needs
to know what Markdown is to type a note.

## Evaluated and left alone

- **Home's four tiles (Write, 1:1, Meeting, Photo) repeating the New sheet.** Chef chose tiles on the
  phone, box first, on 2026-11-25. His decision; listed as a question below.
- **Seven lists (Notes, Dailies, Meetings, 1:1s, Everything, Archived, Recently deleted).** Built on
  2026-11-24 to his NOTE_KINDS_SPEC; the review's "one list with kind chips" is a redesign, and the
  question was never answered.
- **Share to NoteGeek asks "new note or add to an existing one".** Saving at once would create a note that
  then has to be deleted when you meant to add it to another. Left as is; question below.
- **Home's Fold-in glyph beside Save.** It is the capture-first way into Fold in (pick the note after
  typing); the note's ⋯ menu is the note-first way. Usage is unknown, so it stays.
- **Locking / encryption.** The viewer still says "Locked notes aren't readable yet" for a note flagged
  locked. Nothing in the UI can lock a note, but a flagged note in the data would reach that line, and no
  usage count was possible, so it is not "already unreachable". Untouched, as are its gateway fields.
- **Legacy note types.** Already normalised to Typed on read (2026-11-25); nothing visible remains.
- **The sketch editor** (hand tool on open, canvas position on a phone). Documented tldraw landmines;
  not restructured.
- **The sign-in page's "Built for developers who think in text".** Sign-in is out of scope tonight; it
  should say something a person would say.
- **Tablet rail + two panes.** Unchanged. The tap-to-write and the viewer's head work the same in the
  note pane.

## Questions only Chef can answer

1. Tap-to-write keeps the rendered view for reading. Would you rather a typed note open straight into
   the editor (review Q4)? That is a one-line change in `pages/NotePage.jsx` now.
2. Do you use Fold in, Compose, Turn into a diagram, or Archive outside Compose? If not, each is a few
   hundred to two thousand lines that could go (review Q1).
3. Should the four tiles stay on the phone's Home, or should the phone show the box and the list only?
4. One Notes list with kind chips, or the separate places as now?
5. Should Android share save at once, with "Add to a note instead" in the toast?
6. May the locking/encryption thread be removed, after a count shows no note is flagged?
7. Settings → More settings: is the 1:1 tag something you would ever change again, or can it be fixed?
