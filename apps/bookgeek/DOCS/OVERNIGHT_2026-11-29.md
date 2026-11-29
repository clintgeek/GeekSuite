# BookGeek — overnight UI/UX pass, 2026-11-29

BookGeek is the household's library and reading app: one shared catalogue,
and for each of the two readers their own shelf, rating, progress and tags
per book. What was in the way (FRICTION_REVIEW_2026-11, BookGeek): the person
had to keep three things in step by hand. Reading a book in the app never
moved it to Reading or recorded how far in you were; an unread book still
showed a 0% slider; nine shelf signs sat across the phone, two of them the
same list ("No shelf" and Unread) and several empty for most readers;
Settings opened onto a console of imports and rescans; the filter panel
opened seven sections deep; and your private review sat one field below the
ISBN that changes the book for both of you.

Nothing here touches data shape, the gateway schema, shared packages, the
reader's position (S-D3 stands: no position sync), or the per-reader overlay.

## Units

### 1. Reading keeps the shelf and progress in step
**Now:** opening a book you have not started (Unread / no shelf, Want to read,
Need to find) in the reader moves it to Reading and fills in the start date if
it had none. Closing the reader saves how far in you are as a percentage, but
only after a page was actually turned and only *forward* (opening the browser
reader at an old place never lowers a number set by hand while reading on the
Kindle). Sending the app to the background saves too. On close one toast says
what happened ("Moved to Reading · 25% read") with **Undo**, which puts back
the shelf, the start date and the percentage. Reaching the end says "You
reached the end" with **Mark as read** (never automatic: the last page may be
the appendix). Dragging the slider to 100% on a book that is not on Read asks
"Finished it?" with **Move to Read**. Both Read paths go through the existing
`updateShelf`, so Last read fills in today, with its own Undo toast. The
progress slider now shows only on Reading / On Reader books, or any book that
is part-read.
**Replaced:** a reader that saved nothing, a slider on every book, and 100%
offering nothing.
**Left where you put it:** books on Read, Gave up, On Reader (that list mirrors
the e-reader and is kept by hand), and custom shelves.
**No longer reachable:** setting progress on an unread, 0% book without first
moving it to Reading (or opening it in the reader).
Files: `web/src/utils/readingSession.js` (rules), `web/src/views/detail/readingSessionToast.jsx`,
`web/src/hooks/useBookDetail.js`, `web/src/views/ReaderModal.jsx` (two report props),
`web/src/views/BookDetailRoute.jsx`, `web/src/views/BookDetailModal.jsx`.

### 2. Shelves: fewer signs, one word for each list
**Now:** the phone strip and the desktop sidebar leave out a built-in shelf
with no books on it (custom shelves always show, the shelf being viewed always
shows, and every shelf shows until the counts load). Someone who has just
started sees All, Unread and Reading rather than nine signs. The book's Shelf
sheet has no "No shelf" row: no shelf and Unread were the same list, so a book
with no shelf shows its check on Unread. The `abandoned` shelf is labelled
"Gave up" everywhere, the word its sticker always wore.
**Replaced:** nine signs, "No shelf" next to Unread, "Abandoned" in the caption
but "Gave up" on the sticker.
**Still reachable:** every shelf is in the Shelf sheet and the Filters panel,
so an empty shelf is one move away from appearing. Clearing a shelf is
choosing Unread. Shelf ids are unchanged (the Kindle page and gateway match on
ids).
Files: `web/src/components/navConfig.jsx` (`visibleShelves`), `components/ShelfStrip.jsx`,
`components/Sidebar.jsx`, `views/detail/ShelfSheet.jsx`, `hooks/useProfile.js`,
`components/PriceSticker.jsx` (comment only).

### 3. Settings: maintenance folded away; default shelf saves when picked
**Now:** Account, Send to device, Shelves, "Opens on" (the default shelf,
saved the moment you pick it, no Save button), Library assistant, Recently
deleted, and then a single **Library maintenance** button that opens the
Goodreads import, Goodreads dedupe, Calibre rescan, comics folder scan and
the AI service "Check". It starts closed every visit.
**Replaced:** a page that put those jobs (and an AI key readout) in front of
both readers; a second Save button.
**No longer reachable without a tap:** the maintenance jobs (one tap).
Files: `web/src/views/SettingsView.jsx`, `web/src/hooks/useAppSettings.js`.

### 4. Filters open three sections, not seven
**Now:** Shelf, Author and Tags open; Format, Copy, Year last read, My rating
(and Series, Language as before) start closed. A device that already
remembers its own open/closed set keeps it.
File: `web/src/utils/facets.js`.

### 5. Cards and rows lose the Owned ✓
The tick meant Owned and read as "done" or "confirmed"; nearly every book is
owned. "Books I own" in Filters still finds them; the flag is untouched.
Files: `web/src/components/BookCard.jsx`, `web/src/components/BookRow.jsx`.

### 6. Edit metadata: yours first, the shared book after
**Now:** two headed groups. "Just for you" (rating, review, last read, my
tags; nobody else sees them) comes first, then "About the book" (title,
authors, publisher and IDs, the AI draft button, description), captioned as
shared. Same fields, same save, same diffing.
File: `web/src/views/detail/EditMetadataDialog.jsx`.

## Evaluated and left alone
- **Device delivery (five routes: read here, email to Kindle, download, the
  device basket with its word, the Kindle PIN page).** Which ones you each use
  is unknown; removing any could strand a real job. Left as is.
- **Add book as a typing form.** Worth a redesign ("choose the file first"),
  but that is a new flow, not a cleanup; not done overnight.
- **Four ways to fill the same fields (Edit, Enrich, AI draft, Change
  cover).** Merging them is a design change across three backends; left.
- **Opening on All by title instead of what you are reading.** "Opens on"
  in Settings already does this per reader; changing the default for someone
  who never set it would surprise. Left; the setting is now one pick.
- **The reader, the per-reader overlay, Undo-not-confirm, the bookstore look**:
  the review says keep them, and they are good.
- **Legacy reader fields on `Book`, flat `books()` args, `bookSearch` /
  `booksLike`**: data/schema decisions or a parked branch's; untouched.
- **Shelves shown twice on desktop (sidebar and Filters panel)**: they do
  different jobs (one-tap shelf vs. combinable filter); left.

## Questions only you can answer
1. Which device routes do you each use? The basket (≈2,450 lines) and the
   Kindle PIN page (≈680) do the same job.
2. Do you use On Reader, Need to find, or Want to read vs. Unread? (They now
   hide when empty, but still exist.) Should sending to the Kindle put a book
   On Reader by itself?
3. Reading in the browser now moves a book to Reading and saves its
   percentage (forward only, with Undo). Keep it?
4. Is the library assistant (What next, Draft description) on for either of
   you? If not, it is ~1,070 lines to retire.
5. Will the 285-tag Unsorted review happen, or should Unsorted be hidden?
6. Should Heather see Library maintenance at all, or should it be yours only?
