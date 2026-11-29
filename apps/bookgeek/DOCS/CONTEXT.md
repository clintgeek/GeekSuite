# BookGeek - Project Context

## System Overview

BookGeek is the **authoritative library manager** — replacing both CalibreWeb and Goodreads.

- **BookGeek owns** the database, metadata, files, reading history, and recommendations
- **Calibre CLI** is a headless processor (format conversion, metadata extraction)
- **aiGeek** (basegeek's AI service) drafts the What-next reasons and book
  metadata; nothing in BookGeek names a model or provider (see "AI" below)


### Per-reader shelves (2026-10-13)
The catalog is shared; **shelf, rating, review, dateStarted/Finished, readCount,
readingProgress and myTags are per reader**, in `bookreadings` — see
`DOCS/PER_READER_SHELVES_PLAN.md`. Never write them onto `Book`: read through
`readerOverlay(userId)` and write with `upsertReading` / `mergeReadings`
(`packages/schemas/bookgeek/bookReading.js`). The legacy copies still on `Book`
are Chef's pre-migration values, kept for rollback, read by nothing.

---

## Data Sources (One-Time Import)

| Source | Location | Records | Purpose |
|--------|----------|---------|---------|
| Calibre Library | `/Volumes/Media/Docker/calibreWeb/books/` | 510 books | Import existing ebooks + metadata |
| Goodreads Export | *(removed from the repo 2026-09-26; export again from Goodreads when needed)* | 223 books | Import reading history, ratings, reviews |

After import, BookGeek is the sole source of truth.

### Calibre Schema (for import reference)
- `books` - id, title, timestamp, pubdate, series_index
- `authors` + `books_authors_link`
- `series` + `books_series_link`
- `tags` + `books_tags_link`
- `identifiers` - type (isbn, goodreads, asin, google), val, book
- `publishers` + `books_publishers_link`
- `comments` - book, text (description)
- `data` - book, format, name, uncompressed_size

### Goodreads CSV Columns
```
Book Id, Title, Author, Author l-f, Additional Authors,
ISBN, ISBN13, My Rating, Average Rating, Publisher, Binding,
Number of Pages, Year Published, Original Publication Year,
Date Read, Date Added, Bookshelves, Bookshelves with positions,
Exclusive Shelf, My Review, Spoiler, Private Notes, Read Count, Owned Copies
```

---

## Tech Stack

- **Runtime:** node:20-alpine (build stage) / node:20-slim (production stage) — see Dockerfile
- **Language:** JavaScript (not TypeScript)
- **Backend:** Node + Express 4 (`apps/bookgeek/api`, ESM, mongoose 7, zod,
  multer, better-sqlite3 for the Calibre `metadata.db`); tests are `node:test`
  (`npm test`)
- **Frontend:** Vite 5 + React 18 + MUI 5 (`apps/bookgeek/web`, Emotion,
  Apollo Client 3 against basegeek's gateway, `@geeksuite/ui` shell); tests are
  vitest (`npx vitest run`)
- **Shared schemas:** `Book` and `Profile` come from
  `packages/schemas/bookgeek/` — see "Phase A cleanup (2026-09-25)" below
- **Database:** MongoDB via baseGeek
- **Caching:** Redis via baseGeek
- **Auth:** User management via baseGeek
- **AI:** aiGeek, in-process at the gateway (`graphql/bookgeek/library.js` →
  `services/aiFeatureRunner.js` as `{ app: 'bookgeek', feature: 'library' }`).
  No `need:` is sent and no model is pinned: the model is whatever that
  routing row resolves to, under one per-user daily cap. Off by default
  (`appPreferences.bookgeek`); off, both features answer deterministically.
- **Ebook Processing:** Calibre CLI (ebook-meta, ebook-convert, fetch-ebook-metadata)
- **External APIs:** OpenLibrary (free), Google Books (optional)
- **Deployment:** Docker, one container on port 1800 (`docker-compose.yml`); 1801 is only the Vite dev-server port
- **UI:** Dark mode default, Inter/Geist fonts

### Visual identity — "Used Bookstore" (2026-09-30; replaced "Midnight Reader")

Chef: "too 'library' and not enough 'half price books'." The books stay exactly
as Midnight Reader drew them — square boards with a spine crease, cloth boards
when there's no art, the bookmark ribbon, DM Serif Display titles (weight 400
only — never bold it). What changed is the store around them:

- **Signboard:** the top bar is painted bookstore green (`palette.sign`) with
  cream serif lettering; the one action on it ("Add book") and the avatar are
  sticker yellow with dark ink.
- **Shelves:** every book in the grid stands on a `ShelfPlank`. The grid's
  column gap (12px) is exactly twice the plank's bleed, so a row of cards is one
  continuous shelf — keep them in step if either changes. No card box.
- **Price stickers** (`PriceSticker`): a MIX of real shop stickers (Chef,
  2026-10-09, from a photo of a used-bookstore cover — "the stickers are not
  the same"): a round **dot**, a printed **label** (shelf-colour header band
  over a barcode, peeled corner), a hand-priced **tag** (shelf-colour edge and
  band, the shelf word in Caveat marker, curled corner) and a solid **block**
  with a paper window. One colour
  per shelf (theme `STICKER`) — Reading (yellow), On reader (mint), Read
  (blue), Want to read (lavender), Gave up (coral; the `abandoned` shelf, labelled "Gave up" everywhere since 2026-11-29). **Tilt rule (Chef, 2026-10-08): no tilted buttons or UI
  elements in BookGeek — but stickers on books tilt, for realism.** Each
  sticker's shape, corner (top-left or top-right — always left when the book
  shows a bookmark ribbon), tilt (≤ 12°) and offset (4–30px down, 4–18px in)
  are seeded from the book's id (`stickerPlacement`, FNV-1a + a murmur
  finalizer), never Math.random, so a sticker never jumps on a re-render and
  matches
  between grid and detail. Unread
  wears none: it's most of the library (371 of 554), so no sticker is the
  default. The label is drawn with `content: attr(data-label)`, so it adds no
  DOM text (the caption carries the shelf). Sticker yellow for the signboard's
  action, avatar and current aisle sign is `SIGN_YELLOW`.
- **Unread is a real shelf value now:** on 2026-09-30 the 325 books with no
  shelf (none finished) were set to `shelf: 'unread'`. Their ids are in
  `~/geeksuite-migrations/bookgeek-unshelved-ids-2026-09-30.json` for a rollback
  (`$unset: { shelf: 1 }` on those ids).
- **Shelf talker** (`ShelfTalker`): the only handwriting in the app (Caveat), on
  an index card — "42% in — no spoilers!" or "Staff pick!" for five stars.
- **Aisle signs:** the phone shelf strip and the sidebar's section captions are
  small green boards; the shelf you're on is the yellow one.
- **Bargain bin** (`BargainBin`): the empty states are a crate with a sign.
- **Dark mode is "after hours":** the same store under one lamp.
- Body text is DM Sans (the old `"Inter"` was never loaded — it had been the
  system font all along).
- **Neighbours:** ThingGeek owns kraft and tape, StoryGeek candlelit
  parchment, GameGeek tilted neon stickers — so wood and warm white paper, and
  one round matte sticker.
- Contrast for the sign, sticker and talker pairs:
  `web/src/__tests__/theme/usedBookstoreContrast.test.js`.

---

## Storage Paths

| Path | Purpose |
|------|---------|
| `/data/library/` | Book files (organized by author/title) |
| `/data/covers/` | Cover images |
| `/data/temp/` | Temporary upload storage |
| `/data/library/_tankarr/` | Tankarr's comics folder, **read-only** (see "The comics folder") |

---

## Commands

```bash
# Project root
cd /Users/ccrocker/projects/bookgeek

# Start services
docker compose up --build

# Calibre CLI (inside container)
ebook-meta /path/to/book.epub
fetch-ebook-metadata -t "Book Title" -a "Author Name"
ebook-convert input.mobi output.epub
```

---

## Key Architectural Decisions

1. **BookGeek owns everything** — database, files, metadata, reading history
2. **Calibre is CLI-only** — never touches the database, just processes files
3. **One-time import** — Calibre library and Goodreads are imported once, then retired
4. **AI for recommendations** — on-demand, via aiGeek's routing (no provider named)
5. **ISBN is primary key** — best identifier for matching and deduplication

---

## Comics and manga (2026-11-15)

**Formats live in one file**, `api/src/formats.js` (mirrored for the web in
`web/src/utils/comic.js`):

| Kind | Formats | Download behaviour |
|---|---|---|
| Convertible | `epub`, `azw3`, `mobi` | a missing one is made by `ebook-convert` |
| As-is | `cbz`, `cbr`, `cb7`, `cbt`, `pdf` | the stored file, or a 404 — never converted to |

Add a format there, never in a route or a schema. `ensureFormat` refuses to
convert TO an as-is format, and refuses to convert FROM a comic archive (409
"Comic files are not converted") — so a comic in a Kindle basket shows that
message instead of tying the converter up (`test/comicFormats.test.js`). A PDF or
an EPUB tagged Manga is still an ordinary source.

- **Download:** as-is formats are a plain link the browser downloads
  (`useBookDetail.handleDownload`); ebooks keep the fetch-then-blob path so a
  failed conversion can show a toast. A manga volume is too big to hold in memory.
- **Upload limits:** multer 1 GB; **nginx 120 MB** (`clintgeek.com_bookGeek.conf`).
  nginx is the one that bites.
- **What makes a book a comic** (`comicKind`): a comic-archive file, or a
  `comics` / `comic book` / `graphic novel` tag → "Comic"; any tag saying manga,
  manhwa or manhua → "Manga", whatever the file is. A bare "comic" tag does not
  count ("Comic fantasy").
- **Add book asks "Manga or comic?"** (two toggles beside the file chooser). The
  choice writes the shared tag `Manga` or `Comics` with an `updateBook` straight
  after `createBook` (which takes no tags). This is how an EPUB or PDF becomes a
  comic: Chef's manga are EPUBs, and the file says nothing. Reading the EPUB's own
  metadata to detect it was proposed and stopped by Chef the same day.
- **The grid card** wears one caption above the title: "MANGA · VOL. 3" (the volume
  is `series.index`).
- **The book page** of a comic swaps Read and Send for one **Download** button that
  hands over the stored file directly, with no conversion (`comicDownloadFormat`:
  comic archive, else PDF, else EPUB, else whatever is there). Other formats stay
  under ⋯ → Download / Convert, where as-is files are listed first and the ebook
  rows are hidden when the book has no ebook file.
- **The book sheet is a route — it must keep `backToClose={false}`.** `GeekSheet`
  takes its own history entry so Android Back closes it (packages/ui, 2026-11-15).
  This sheet closes with `navigate(-1)`, which then only popped that entry: for a
  few hours a book could not be closed at all. Harness scene `03e-detail-closes`
  closes it by the X, Escape and Back in real browser history (the unit tests use a
  memory router and cannot see this).
- **Deliberately ignored (Chef, 2026-11-15):** comics in the in-app reader, in Send
  to Kindle and in device baskets. Don't build or propose them.
- Not built: cover or metadata extraction from an archive.

---

## The comics folder — Tankarr's library, indexed in place (2026-11-16)

Tankarr (a manga downloader, its own container) writes
`/mnt/Media/Comics/<Title (Author, Author)>/<Title - v019 [en].cbz>`, with a
`<same name>.jpg` beside some volumes and a `cover.jpg` per series. **Tankarr
owns that folder** — it renames and upgrades files. BookGeek shows those
volumes in the library and **never copies, moves, renames or deletes anything
there, and never opens an archive**.

**Mount and env** (`docker-compose.yml`):

| | |
|---|---|
| volume | `/mnt/Media/Comics:/data/library/_tankarr:ro` |
| `COMICS_PATH` | `/data/library/_tankarr`. Unset, missing, or not under `LIBRARY_PATH` → the feature is off (one log line, no error) |
| `COMICS_SCAN_MINUTES` | default 15; `0` = no timer (the boot scan and the button still work) |
| `COMICS_TAG` | default `Manga`; the tag a volume gets when Tankarr's API does not say what it is |
| `TANKARR_URL` | optional, `http://192.168.1.17:8787`. Unset → filenames only |
| `TANKARR_API_KEY` | optional, in `.env.production` if ever needed. Sent as `X-Api-Key` — **an assumption**: Tankarr's `openapi.json` declared no security scheme on 2026-11-16 |

It is mounted **inside the library root** on purpose: every file route resolves
`Book.files[].path` against `LIBRARY_PATH` through `api/src/libraryPaths.js` and
refuses anything outside. A stored path is `_tankarr/<series folder>/<file>`, so
download and cover routes work unchanged. `libraryPaths.js` was not touched.
Docker creates an empty `_tankarr` directory in `/mnt/extra_space/books` as the
mount point; leave it.

**Code:** `api/src/comicsPaths.js` (the one answer to "is this path Tankarr's?"),
`api/src/services/comicsFolder.js` (parsing, the walk, the scan, the timer),
`api/src/services/tankarrApi.js` (the optional API). Tests:
`api/test/comicsFolder.test.js`, `api/test/comicsRoutes.test.js`.

**Scan rules**

- **Names only.** Folder `Title (Author, Author)` → series name + authors (the
  last parenthesised group; none → no authors). File `Title - v019 [en].<ext>` →
  volume 19, language `en` (`v`, `vol.`, `volume`; bracketed or parenthesised
  notes may follow the number). Formats: `cbz cbr cb7 cbt pdf epub`.
- **One volume, one Book:** `title` = the **series name** (the card already says
  "MANGA · VOL. 19" above it), `series {name, index}`, `authors`, `language`,
  `files [{format, path, size, addedAt}]`, `owned: true`, `source: 'tankarr'`,
  `dateAdded` = the file's mtime, `tags: [Manga]` with the derived tag fields
  (`withDerivedTags`, the same derivation the Add-book Manga toggle goes
  through; "Manga" lands in `unsortedTags`, which `comicKind` reads).
- **No volume number** (a chapter file, an odd name): still indexed, the file's
  base name as the title, the series name without an index.
- **Ignored:** dotfiles, images, symlinks, anything deeper than three folders.
  Unknown extensions are counted (`skippedUnsupported`) and logged, never rows.
- **A file modified in the last 2 minutes is skipped** (still being written).
- **Identity is the stored path.** A second scan writes nothing. A new file for a
  series + volume that already has a `tankarr` row (a rename, an upgrade, a
  second format) is attached to **that** row; its dead entry is dropped.
- **A vanished file keeps its book** — every reader's shelf, rating and history
  hang off the row. Only the dead file entry goes; `owned` turns false until a
  file comes back.
- **An empty comics folder strips nothing** (`missingHeld`): that is what an
  unmounted `/mnt/Media` looks like.
- **Covers:** the volume's own image, else the folder's `cover.*`, stored as a
  `coverPath` pointing into `_tankarr/` (no copy — covers are library-relative
  paths; `COVERS_PATH` is not read by any code). Only set where there is no
  cover or the cover is the scan's own; a cover a person picks is written to
  `covers/` (never beside Tankarr's file) and is never replaced.
- **Triggers:** ~20 s after boot, then every `COMICS_SCAN_MINUTES`, never
  overlapping itself; and `POST /api/import/comics/scan` (auth) → `{ added,
  updated, unchanged, missing, skipped, … }`. `GET /api/import/comics/status`
  (auth) → `{ enabled, reason }`; Settings → Library maintenance shows **Scan
  comics folder** only when `enabled`.

**Tankarr's API (optional, never required)** — `GET {TANKARR_URL}/api/manga`,
once per scan, 5 s timeout, GET only. A folder is matched to a series by
normalized title (case, accents and punctuation ignored; a title two series
share matches neither). A match gives authors, description, year
(`publishedDate` = 1 January of it, the *series'* year) and the tag
(`metadata.content_kind`: `manga` → `Manga`, a comic kind → `Comics`, anything
else → `COMICS_TAG`). **Fallback rule: any failure — down, slow, not JSON, not a
list — is logged once and the scan carries on from filenames; the result is
exactly the filename-only one.** Every field is type-checked and length-capped;
no API string is ever used in a filesystem path. Artwork is fetched only for a
series whose folder has no image at all, from Tankarr's own
`/api/metadata/artwork/…` route only, and saved as `covers/tankarr-<hash>.<ext>`
(one file per series, shared by its volumes).
**What a later scan may change on an existing row:** blanks are filled
(description, year); `authors` are replaced only while they are still exactly
what the folder name gave; `tags` only while they are still exactly
`[COMICS_TAG]`. Anything else was typed by a person and stays. The Tankarr
series id is not stored (no schema field fits; none was added).

**Trash rule.** The scan looks rows up with `includingDeleted(...)`, so a volume
in Recently deleted is not created again. The purge (`services/bookTrash.js` —
the only purge; the gateway only computes `purgeAt`) **never unlinks a file
under `COMICS_PATH`** nor the shared `covers/tankarr-*` artwork, whatever
"Also delete its files" said, and **does not purge a `tankarr` row whose file
still exists** (the next scan would bring the book back with everyone's history
gone): "Delete forever" answers 409 with the reason, the 30-day sweep skips it,
and it stays hidden in the trash until Tankarr removes the file. The same holds
while the folder is configured but unreadable.

**Everything else that writes or deletes beside a book's file**

| Code | What it does for a file in the comics folder |
|---|---|
| `bookTrash.unlinkBookFiles` (purge) | skipped (`mayUnlinkBookFile`) |
| `DELETE /api/books/:id/cover` | the cover is un-set, the image is not unlinked |
| cover upload / OpenLibrary / Google cover (`resolveCoverRelativePathForBook`) | written to `covers/`, not beside the file |
| `ensureFormat` (download-as, device baskets) | 409 "Files in the comics folder are not converted"; the stored file still downloads as it is |
| `POST /api/books/:id/upload` | always wrote to `uploads/<id>/`; unchanged |
| enrich's Calibre cover extraction | always wrote to `covers/`; unchanged |
| merge, Goodreads dedupe | delete rows, never files; unchanged |
| Calibre rescan | reads `metadata.db` rows only, never walks the root; its title + author match now skips `source: 'tankarr'` |

**Known gaps**

- Recently deleted still shows "gone for good <date>" for a held Tankarr
  volume; the truth arrives only when Delete forever answers 409.
- Removing a Tankarr volume's cover in BookGeek does not stick: the next scan
  sets it again (there is no "a person removed it" marker).
- A person who retypes the authors back to exactly the folder's spelling has
  them replaced by Tankarr's on the next scan.
- Two files of one volume in different languages become one book with two
  files; the row's `language` is the first one's.
- A no-volume file that Tankarr renames becomes a second book; the first stays,
  fileless.
- "Enrich" on a Tankarr volume still runs Calibre's `ebook-meta` against the
  file (read-only) — that is the enrich button's own behaviour, not the scan's.
- The gateway's catalog indexer embeds the new books like any others.
- Not verified against the real mount or in the container (2026-11-16): only
  against a temp-directory fixture and a stubbed Tankarr.

---

## Recently deleted, and the review fixes (2026-11-15)

From `DOCS/SUITE_REVIEW_2026-11.md` (BookGeek findings 1, 2, 4, 6, 8; decisions
S-D3 and S-D5).

### Recently deleted (S-D5)

- **A delete marks, it does not remove.** Both the gateway's `deleteBook` and
  `DELETE /api/books/:id` set `deletedAt`, `deletedBy` and
  `deleteFilesOnPurge` (the dialog's "Also delete its files…") on the `Book`.
  The row, **every reader's `bookreadings`** and the files stay. The fields are
  in `packages/schemas/bookgeek/book.js` (additive).
- **A deleted book is invisible to every ordinary read — by middleware, not by
  each caller.** `hideDeletedBooks` in the shared schema adds
  `deletedAt: null` to every `find`/`findOne`/`countDocuments`/`distinct`/
  update query and prepends a `$match` to every `Book.aggregate`, on both
  mongooses. So lists, search, facets, shelf counts, the detail sheet, edits,
  downloads, Kindle pages, device baskets, the What-next shelf and the
  startgeek glance all skip it without knowing. A query that names
  `deletedAt` (the trash list, restore, purge) is left alone; to reach a
  deleted book anywhere else use `includingDeleted(filter)` (only
  `GET /api/books/:id/cover` does, so the trash list has covers). **Deletes are
  never narrowed.** **`BookReading` aggregates are not covered** — join to the
  book with `deletedAt: null` yourself (the custom-shelf counts in `shelves`
  do; see finding 4).
- **Gateway:** `deletedBooks(limit)` (newest first, household-shared),
  `restoreBook(id)`, and `Book.deletedAt` / `purgeAt` / `deleteFilesOnPurge`.
- **The purge is bookgeek's API** (`api/src/services/bookTrash.js`), because only
  it can reach the library folder: the row, every reader's readings, and the
  files + cover if `deleteFilesOnPurge` (else they stay, as a delete always
  left them). It runs lazily like NoteGeek's: on every `DELETE /api/books/:id`,
  when the web opens Recently deleted (`POST /api/books/trash/purge-expired`),
  and once at API boot (every deploy). "Delete forever" is
  `DELETE /api/books/:id/forever`, which refuses a book that is not in the trash.
  **30 days is in two places** — `BOOK_TRASH_RETENTION_MS` in the gateway
  resolvers and in `bookTrash.js`; keep them in step.
- **Web:** Settings → Recently deleted (`views/settings/RecentlyDeleted.jsx`,
  `hooks/useRecentlyDeleted.js`) with Restore and Delete forever (confirmed). A
  delete from the book sheet toasts "moved to Recently deleted" with **Undo**
  (`views/detail/movedToTrashToast.jsx`). The confirm says it can be restored
  for 30 days.
- **Known gaps:** a Calibre rescan or Goodreads import that matches a book in
  the trash does not see it and creates a new one. The gateway's catalog
  indexer (`graphql/catalog/catalogIndexer.js`, `Item.find({})`) is hidden from
  a trashed book too, so it drops its `bookvectors` on the next scan and
  re-embeds it after a restore.

### The other fixes

- **Add book never creates twice** (finding 1, `hooks/useAddBook.js`). Once
  `createBook` answers, the id is kept; a failed Manga/Comic tag or upload is
  retried on the same book, and the dialog says the book is in the library,
  locks the catalog fields, and offers **Retry** and **Open book**.
- **A pending progress save is flushed, never dropped** (finding 2,
  `hooks/useBookDetail.js`). The field resets only on the book id and its saved
  progress; closing the sheet runs the waiting save at once.
- **Orphan readings** (finding 4): the purge removes every reader's readings,
  and the gateway's custom-shelf counts join to a live book. Old orphans:
  `api/scripts/sweep-orphan-readings.mjs` (dry by default, `--apply` deletes;
  counts only, never ids or env). It has NOT been run against production.
- **Edit sends only what changed** (finding 6, `hooks/useBookEdit.js`
  `changedInput`), diffed against the draft as the dialog opened; nothing
  changed means no write.
- **Reader (S-D3):** no position sync (decided against). The splash no longer
  promises "Sync Progress"; the reader's font size and theme are remembered on
  the device (`utils/readerPrefs.js`, localStorage in try/catch).
- **Dead merge selection removed** (finding 8): the two-book merge behind
  `showMergeUi = false` in `useLibrary`/`LibraryActions`/`LibraryView`.
  `POST /api/books/merge` stayed in the API with no caller (the UI was off
  since the February import) until 2026-11-28, when it was deleted with its
  `validation/schemas/enrichMerge.js`. Settings' "Merge duplicates" is
  `/api/import/goodreads/dedupe`.
- Not done: finding 7 (`$unset` of the legacy reader fields on `Book`) — a
  hard-to-undo data change, Chef's call.

---

## Shelves (2026-09-03)

Each reader has one `shelf` string per book, in their own `BookReading`
(since 2026-10-13, "Per-reader shelves" above; the old `Book.shelf` is read by
nothing). Built-in ids: `reading`, `on-reader`, `unread`, `read`,
`want-to-read`, `abandoned`, `need-to-find` (`unread` also matches a
missing/empty shelf that is not finished). `on-reader` means "loaded on the
e-reader"; its sidebar icon is a tablet. The server-rendered Kindle page keeps
its own copy of the list and the `unread` rule (`api/src/kindleShelves.js`,
tested against the web's `BUILT_IN_SHELVES` and the gateway's `SHELF_NAMES`);
it shows the shelves of the Kindle owner (`KINDLE_UI_USER_ID`, else Chef).

**Custom shelves** are per-user definitions stored on the bookgeek `Profile`
as `customShelves: [{ id, label }]`, `id = "custom-<slug of label>"`. Since
2026-09-05 they are **GraphQL on basegeek's gateway**, not bookgeek REST:
`addBookShelf(label)` and `removeBookShelf(id)` (the `POST/DELETE
/api/profile/shelves` routes are deleted). Removing a shelf `$unset`s `shelf`
on the caller's own readings that sit on it (never another reader's, who may
have a shelf with the same slug) and returns `clearedBooks`. A custom shelf is
private to its reader, like every other shelf: the definition is on their
Profile and the shelf id is on their `BookReading`. Limits: 20 shelves,
40-char labels.

**Where the list lives.** The live GraphQL for bookgeek is basegeek's
`graphql/bookgeek/` module. (The unmounted dead copy that used to live under
`api/src/graphql/` was deleted 2026-09-05 — see `DOCS/SUITE_TODO.md`.)
Its `shelves` query counts the built-ins and then aggregates every other
non-empty `shelf` value on the caller's readings (joined to a live book), so
custom shelves get badge counts without basegeek knowing about profiles. The web app composes `BUILT_IN_SHELVES` plus
`profile.customShelves` into one `shelves` list (App.jsx) that every picker,
pill, and filter reads; custom shelves fall back to the closed-book icon in
`Sidebar.jsx`.

---

## Which calls go where (2026-09-05, consolidation step 3)

Two backends, one rule: **pure data is GraphQL on basegeek's gateway; bookgeek's
own REST API is for bytes and long jobs.** Before this pass the split was
accidental — library CRUD went through Apollo while profiles and AI status went
through `authFetch` — and `SUITE_TODO.md`'s "Apollo → basegeek" audit called it
out. Step 3 finished the split.

### basegeek gateway (`/graphql`, Apollo, `@geeksuite/api-client`)

Schema and resolvers live in `apps/basegeek/packages/api/src/graphql/bookgeek/`;
the web app's documents are in `apps/bookgeek/web/src/graphql/{queries,mutations}.js`
and App.jsx drives them imperatively with `apolloClient.query`/`.mutate`
(`fetchPolicy: "no-cache"` on the reads, matching the REST semantics they replaced).

| Operation | Replaces |
|---|---|
| `books`, `book`, `shelves` | (already GraphQL) |
| `createBook`, `updateBook`, `deleteBook` | (already GraphQL) |
| `bookProfile` | `GET /api/profile/me` |
| `saveBookProfile(input)` | `PUT /api/profile/me` |
| `libraryFilters` | `GET /api/profile/library-filters` |
| `saveLibraryFilter(input)` | `POST /api/profile/library-filters` |
| `deleteLibraryFilter(id)` | `DELETE /api/profile/library-filters/:id` |
| `addBookShelf(label)` | `POST /api/profile/shelves` |
| `removeBookShelf(id)` | `DELETE /api/profile/shelves/:id` |
| `bookAiStatus` | `GET /api/ai/status` |

**Ownership.** `books`/`shelves` stay deliberately *shared* — bookgeek is a
household library and `Book` has no owner field, so the boundary is
"authenticated household member". The Profile resolvers are the opposite: every
read and write is scoped to `userId`. Both use the same `requireUser()` guard.
Covered by `__tests__/bookgeekOwnership.test.js` (shared) and
`__tests__/bookgeekProfile.test.js` (per-user).

**Schema-drift tripwire.** `Profile` (and `Book`) are modelled on both sides
against the same collections — `apps/bookgeek/api/src/models/` and
`apps/basegeek/packages/api/src/graphql/bookgeek/models/`. Mongoose strict mode
silently *drops* unknown fields on write rather than erroring (this is how
fitnessgeek lost keto config in April 2026). Since 2026-09-25 both sides build
from one definition in `packages/schemas/bookgeek/{book,profile}.js`: **add a
field there, never in either model.** `bookgeekSchemaParity.test.js` (gateway)
and `test/sharedSchema.test.js` (api) fail if either side stops doing so.

**`bookAiStatus` is not a literal port.** The old REST route reported on
bookgeek's own `AIGEEK_API_KEY` env var — the key it used to call basegeek. At
the gateway the same question is "does basegeek have a usable AI provider", so
the resolver counts `AIConfig` rows and returns the same
`{ enabled, apiKeyConfigured, baseGeekUrl, model }` shape plus `providers`.
No key is read, decrypted, or returned. **`AIGEEK_API_KEY` is therefore dead in
bookgeek** — nothing reads it any more.

### bookgeek's own API (`/api/*`, `authFetch` in App.jsx)

Everything that moves bytes or runs long: `GET /api/health`, book file
upload/download/convert, covers (`GET|POST|DELETE /api/books/:id/cover`,
`/cover/upload`, `/search-covers`), `POST /api/books/:id/enrich`,
`/api/import/*` (Goodreads, dedupe, Calibre rescan),
`/api/device-baskets`, `POST /api/books/:id/send-to-kindle`, and the
server-rendered `/kindle*` and `/download-basket` pages. `authFetch` sends
`credentials: "include"` and 401s log the user out.

The `Profile` **model** stays in the bookgeek API even though its routes are
gone: `send-to-kindle` reads `kindleEmail` and `deviceBasket.js` resolves
`deviceWord`, both server-side.

### The API origin

`apps/bookgeek/web/src/utils/bookDisplay.js`:

```js
export const API_BASE = import.meta.env?.VITE_API_URL || "/api";
```

That is the suite convention (notegeek, storygeek). `vite.config.js` defines
`VITE_API_URL` as `/api` in production and `http://localhost:1800/api` in dev,
and its dev server proxies `/api` → 1800 and `/graphql` → 3002. In production
the bookgeek container serves the built SPA *and* the API from one origin
(`bookgeek.clintgeek.com`, port 1800), so the relative `/api` resolves
correctly behind nginx. **No host is hardcoded anywhere** — the old
`http://localhost:1800/api` literal (which lived in `App.jsx` until this week's
rewrite moved it into `bookDisplay.js`) is gone, and `bookDisplay.test.js`
asserts `API_BASE` never starts with a scheme.

Note the gateway origin is separate and unrelated: `bootstrapUser.js` uses
`VITE_BASEGEEK_URL` (`https://basegeek.clintgeek.com`), and Apollo goes through
`GeekSuiteApolloProvider` from `@geeksuite/api-client`.

---

## Backend — zod input validation (2026-09-05)

TODO_ORDER #22 (input validation), bookgeek slice. Every mutating route in the
binary/long-job REST that stayed after `01d35d4` (see "Which calls go where"
above) now runs a zod schema first: `src/validation/validate.js` (mirrors
`apps/fitnessgeek/backend/src/validation/validate.js` and
`apps/storygeek/backend/src/validation/validate.js` exactly — same 400
envelope, `{ success: false, error: { message, code: 'VALIDATION_ERROR',
details: [{ path, message }] } }`) plus one schema file per route family under
`src/validation/schemas/`. Book ids in params are checked as non-empty bounded
strings (`common.js`'s `idParam`/`bookIdParamsSchema`), **not** Mongo
ObjectIds — same call as storygeek's and todogeek's zod passes, so a malformed
id still falls through to the route's own existing "not found" or
Mongoose-CastError handling instead of validation reinterpreting it.

**Route families and what they enforce:**
- `books.js` — thin re-export of `bookIdParamsSchema` for every plain
  `/api/books/:id/*` route that reads nothing else: `POST .../cover/upload`,
  `DELETE .../cover`, `POST .../upload`, `GET .../cover`.
- `covers.js` — `GET /api/books/:id/search-covers` (`q` query, bounded, not
  `.strict()` — see below) and `POST /api/books/:id/cover` (the JSON
  "pick a cover found by search" route: `provider` enum, `coverId` as
  string-or-number, `coverUrl` bounded). The *other* two cover/file routes are
  raw multipart uploads with no other body fields — nothing to validate there
  beyond the id param and multer's own handling (file count 1 via
  `.single()`, size per the existing `uploadToTemp`/`upload` configs — both
  already sane, nothing added).
- `enrichMerge.js` *(deleted 2026-11-28 with the merge route)* — `POST /api/books/:id/enrich` reads only the id param
  (no body at all); `POST /api/books/merge` took exactly two ids
  (`primaryId`/`secondaryId`), not an array — the general "id arrays <= 200"
  TODO_ORDER guidance for this family doesn't map onto the route as actually
  written, so bounded single ids is what's enforced. The handler's own
  "must be different ids" / "must be exactly one Goodreads-import book"
  business-logic checks are untouched.
- `kindle.js` — `GET /api/books/:id/download/:format` (format enum
  `epub`/`azw3`/`mobi`, mirroring the handler's own hand-check exactly) and
  `POST /api/books/:id/send-to-kindle` (id param only — the "recipient" is
  `Profile.kindleEmail`, resolved server-side and never taken from the
  request, and the route only ever looks for an EPUB, so there's no
  request-supplied format here either).
- `importJobs.js` — `POST /api/import/calibre/rescan`'s `limit` query param
  (positive integer, bounded; params only, no body, per the route as
  written). `POST /api/import/goodreads` (multipart CSV) and
  `POST /api/import/goodreads/dedupe` read no other fields today — no
  "Goodreads options" or "dedupe flags" exist in the code to validate without
  inventing one; both keep their existing hand-checks (no file / empty file /
  CSV-parse failure) unchanged.
- `deviceBaskets.js` — `POST /api/device-baskets`, shape only per the task:
  `device` as a bounded string, `bookIds` as an array of bounded strings
  (1–50, mirroring the handler's own `MAX_BOOKS_PER_BASKET`). The handler's
  own per-item `mongoose.isValidObjectId()` check and its Book-existence
  lookup (which reports exactly which ids are missing) stay exactly as they
  were. Device *word* normalisation (`normalizeDeviceWord`/`isValidDeviceWord`
  in `deviceBasket.js`) belongs to the public, unauthenticated
  `POST /download-basket` word lookup — a different route that deliberately
  never 400s on bad input (always the same neutral "no active basket" page,
  so a scanner can't distinguish a bad word from a wrong one) — left
  untouched.

**Query schemas are deliberately not `.strict()`** (`searchCoversQuerySchema`,
`calibreRescanQuerySchema`): an unrecognized query key is silently dropped
rather than rejected, unlike every body/params schema. Body and route params
come from a known, closed set (the client's own JSON, or Express's own route
pattern); a query string is more likely to carry an incidental extra key
(a cache-buster, a tracking param) that would otherwise 400 a caller with no
malicious or malformed intent.

**Behavior a real client could notice:** a handful of routes had hand-rolled
400s that zod now catches first, so the response *body* shape changes (same
400 status) — `GET .../download/:format` on an unsupported format, `POST
.../cover` on an unsupported provider, `POST /api/device-baskets` on a
missing/oversized `bookIds`. `POST /api/import/calibre/rescan?limit=` with a
non-positive or non-numeric value now 400s instead of silently falling back
to the default of 1000 rows. Nothing else — 200-path behavior is unchanged.

zod pinned at `3.25.76` (same version fitnessgeek, basegeek, and storygeek
pin). Installed via the pnpm workspace (`pnpm install` at the repo root;
bookgeek's api has no own lockfile). 45 new node:test tests (78 → 123);
per-schema unit tests in `test/validationSchemas.test.js`, one route-level
suite proving the 400 envelope through a real app in
`test/validationRoute.test.js`. Full route inventory and the reasoning behind
each bound: see the TODO #22 report.

**Left alone, deliberately** *(superseded 2026-09-25 — the CRUD handlers
below are deleted except `DELETE /api/books/:id`; see "Phase A cleanup")*: the plain book-CRUD REST handlers
(`GET/POST /api/books`, `GET/PATCH/DELETE /api/books/:id`, `GET
/api/shelves`) still physically exist in `server.js` even though "Which calls
go where" above documents them as replaced by basegeek's gateway
(`createBook`/`updateBook`/`deleteBook`/`books`/`book`/`shelves`) — the web
app calls the gateway, not these. They're out of this pass's scope (the task
enumerated exactly the binary/long-job routes above) and weren't touched;
whether they're genuinely dead and safe to delete, versus still relied on by
something outside the web app, is worth a look but is a separate cleanup, not
a validation gap. Likewise `POST /api/import/calibre` (the *original*,
unauthenticated one-time Calibre import, distinct from `/calibre/rescan`)
wasn't touched — it's not in the "Which calls go where" list of surviving
routes either, and looks like one-time-use legacy left from before the
Calibre import ran.

---

## a11y pass (2026-09-05, TODO_ORDER Q51)

The mobile harness' axe run had bookgeek at **4 findings — 0 now**, and
**both fixes were in `packages/ui`, not in this app**: the drawer's shelf list
and the avatar menu are `GeekSidebar` and `GeekTopBar`. `GeekSidebar` now
wraps every row's `ListItemButton` in a `<ListItem disablePadding>` (a bare
`ListItemButton` renders `div[role=button]` — or an `<a>` for a router link —
straight into the `<ul>`, which is an axe `list` violation), and
`GeekTopBar`'s account identity block moved into the menu list's `subheader`
slot, because MUI's `MenuList` clones `tabIndex: 0` onto the first non-disabled
child and a focusable `div` inside `role="menu"` is `aria-required-children`
(critical). Nothing in `apps/bookgeek/web/src` changed. If a future finding
points at the drawer or the avatar menu, look upstream first.

---

## Feedback primitives (2026-09-05, TODO_ORDER #15 fan-out)

`GeekToastProvider` is mounted in `App.jsx`, inside `GeekShell` and outside
`GeekAppFrame` — the suite's standard placement (see
`THE_UI_UNIFICATION_PLAN.md` §3a). Because `App.jsx` is one large component
that renders its own shell, the provider had to wrap `GeekAppFrame` from
*inside* App's own return rather than from an ancestor; this means `App.jsx`
itself cannot call `useToast()` (it isn't a descendant of the provider it
renders). The pattern used instead: `App.jsx`'s ~30 handler functions are
untouched, still setting the same `useState` pairs they always did, and the
descendant view components (`SettingsView`, `LibraryView`, `BookDetailModal`,
`MoreSheet`) call `useToast()` themselves and fire `notify()` from a
`useEffect` keyed on the prop transitioning to a non-null value. This works
because every one of these handlers resets its error/message state to `null`
before starting a new attempt, so a fresh value is always a real transition.
Keep following this shape for any new async action's terminal notice — do
not thread `notify` down through `App.jsx`'s props.

`LibraryView` and `SettingsView` already carried `GeekEmptyState`/
`GeekErrorState` from the Pocket Pass rewrite (this week, before the fan-out)
for the library grid's empty/error states and the signed-out empty state —
that part needed no conversion. Converted to toast: `SettingsView`'s
Send-to-device save, default-shelf save, custom-shelf add/remove, and the
three Goodreads-import / Goodreads-dedupe / Calibre-rescan jobs' terminal
summaries and errors (each `SpinnerButton`'s loading state stays inline —
only the terminal notice is a toast, and the multi-metric summaries get an
8s duration instead of the 4s default so they stay readable);
`BookDetailModal`'s metadata-enrich terminal notice and its More sheet's
book-file-attach outcome; `LibraryView`'s selection-bar basket/merge
validation captions. `SettingsView`'s AI-status check converts its error to
a compact `GeekErrorState` with `onRetry={handleCheckAiStatus}` in place of
the persistent status line, rather than a toast — same shape as flockgeek's
health-check precedent, because the success case is a standing readout, not
a transient one.

Left alone, deliberately: every error inside an open dialog the user must
resolve right there to proceed (`AddBookDialog`, `EditMetadataDialog`, the
delete-confirm `GeekDialog`, `CoverTools`' cover search, `ProgressRow`'s
reading-progress slider) — moving those to a toast would answer off-surface
while the dialog stays open; `BookDetailModal`'s sticky-bar `statusLines`
ticker for `sendToKindleError`/`sendToKindleStatus` and the "No EPUB yet"
reminder (a reasonable next toast candidate, left with its ticker sibling
rather than fragmenting the array for one entry); `ReaderModal`'s
`readerError` (a persistent inline status in the reader's own bespoke
non-theme-token page/ink chrome, not a transient notice); `Sidebar` and
`FilterSheet`'s duplicated `savedFiltersError` (a background saved-filters
list-load failure already rendered in both places); `SettingsView`'s
`authError` `Alert` inside its `!user` branch, which is dead code in the
real app — `App.jsx` gates on `!user` earlier via the shared `LoginSplash`,
which owns this error through its own `error` prop.

No local `EmptyState`/`ErrorState`/toast component existed to delete. No
`isDark ? lighten(…) : darken(…)` hand-rolled tone helper exists anywhere in
`apps/bookgeek/web/src` — `theme/theme.js`'s own `isDark ? darkColors :
lightColors` is base-palette construction, a different thing from the
domain-color pattern `toneForMode` replaces — and no local `MuiTooltip`
override either, so TODO_ORDER #19 has nothing to convert here.

## Service worker — SW reinstalls on deploy (2026-09-05, Q54)

`web/public/sw.js` had the same landmine as flockgeek (115fb03): a constant
`CACHE_NAME` and a static three-URL precache, so a new deploy never
reinstalled the SW and the `"/"` cached on a user's first visit was served
forever. Fixed the same way: `BUILD_ID`/`PRECACHE_ASSETS` placeholders in
`public/sw.js`, stamped into `dist/sw.js` by `swPrecache()` in
`vite.config.js` from the built `assets/*.js`/`*.css` list; `CACHE_NAME` is
now `bookgeek-cache-${BUILD_ID}`. Dev (`vite dev`) still serves the source
file untouched — no build step there. See DOCS/PWA_STANDARD.md §1a.

---

## Going-over 2026-09-05 — the full read of `api/` and `web/`

A senior-inheritance read of every route, view, component and test in both
halves. Counts: api `npm test` 132 → 171 (169 pass, 2 skipped — see the
better-sqlite3 note below); web `npx vitest run` 104 → 122; web `npx eslint
src` 18 warnings → 18; `npm run build` green; mobile harness
(`--app bookgeek --enforce-a11y --viewports phone`) 12 scenes, 0/0/0.

### Fixed — API

- **P0 `POST /api/import/calibre` was unauthenticated** and its first act is
  `Book.deleteMany({ source: "calibre-import" })`. Anyone who could reach the
  host could wipe every Calibre-imported book with one curl. Now behind
  `authenticateToken`. (This is the route the "Left alone, deliberately"
  section above described as one-time legacy — it was still mounted and still
  destructive, so it is now gated rather than deleted. Whether to delete it is
  Chef's call.)
- **P0 `db.query(...)` is Bun:sqlite's API, not better-sqlite3's** — twelve
  call sites in `routes/importRoutes.js`, all inside the per-book loop, so
  `POST /api/import/calibre/rescan` threw `TypeError: db.query is not a
  function` on the first row of any real library. The Calibre rescan button in
  Settings had never worked on Node. All twelve are `db.prepare` now.
- **P0 the rescan's success payload referenced an undeclared `failed`**
  (`ReferenceError` under ESM strict mode → a 500 on every otherwise-successful
  run) and omitted `rows` and `skippedNoFiles`, the two counters
  `SettingsView.jsx:162` renders. It now returns exactly
  `{ rows, attachedExisting, createdNew, skippedNoFiles }`.
- **P1 path traversal on the cover write.** `POST /api/books/:id/cover`'s
  `coverId` reached `downloadOpenLibraryCover()` and went straight into the
  output filename, so `coverId: "../../../../tmp/x"` walked the write out of
  `LIBRARY_PATH` once `path.join` normalised it — and `Book.coverPath` then
  pointed outside the root for `GET .../cover` to serve back. New
  `src/libraryPaths.js` (`resolveInLibrary` / `safePathSegment`) is now the
  only way this app turns a stored or supplied relative path into an absolute
  one; every file route in `server.js` goes through it, and `coverId` must be
  digits.
- **P1 SSRF + unbounded download on the same route.** The `googlebooks`
  branch fetched an arbitrary `coverUrl` behind nothing but an `^https?://`
  test — a lever into the Docker network (Mongo on 27018, Redis, the other
  apps' internal ports) for any signed-in household member — with no timeout
  and no size cap. New `src/coverFetch.js`: a host allow-list, a 15s deadline,
  an 8MB ceiling. `fetchJson` got the same deadline.
- **P1 `/kindle-test`, `/kindle-test/download`, `/kindle-test/epub` were
  unauthenticated** and streamed a real library file to anyone. Now behind
  `requireKindleAuth`, the same PIN the rest of `/kindle` uses. They are still
  marked "throwaway, delete after Phase 0" — deleting them is Chef's call.
  *(Deleted 2026-09-25, Phase A cleanup.)*
- **P1 `app.set("trust proxy", 1)` was missing.** Behind the suite's nginx
  `req.ip` was the proxy for every caller, which collapsed `deviceBasket.js`'s
  per-IP secret-word rate limit into one global bucket (ten wrong guesses from
  anyone locked out everyone), and `req.secure` was always false so the Kindle
  PIN cookie never got its `Secure` attribute.
- **P1 send-to-kindle claimed success when nothing was sent.** `SMTP_*` is not
  in bookgeek's documented env set, so `sendMail` no-ops and returns
  `{ sent: false, reason: 'smtp_not_configured' }` — and the route answered
  `success: true`. Both the JSON route and the server-rendered `/kindle` page
  now report the failure. **`SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`,
  `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM_EMAIL` belong in the RUNBOOK's bookgeek
  env list** (they are read by `services/emailService.js` and are missing from
  it). The same route also `console.log`ged the user's Kindle address; it uses
  the redacting `@geeksuite/logger` now.
- **P1 `GET /api/auth/me` mapped every upstream failure to 500**, including a
  401 — so an expired session got "something went wrong" instead of the
  re-auth the client's 401 path exists for. 401/403 are forwarded.
- **P1 regex injection / ReDoS.** `/api/books?q=&author=` and the `/kindle`
  listing put the raw search string into a Mongo `$regex`. `(a+)+$` pins the
  server. Escaped (`escapeRegex` in `libraryPaths.js`); `importRoutes.js`
  already had the helper, which is what made the omission visible.
- **P2** `better-sqlite3` now opens `metadata.db` with `fileMustExist: true`
  instead of silently creating an empty database in `LIBRARY_PATH` and then
  failing on "no such table"; the rescan's copy-pasted "Readarr addMe import
  failed" error message says Calibre rescan; a dead destructure in
  `/api/auth/refresh` is gone.
- **`routes/authRoutes.js`'s basegeek proxies had no axios timeout** — axios
  defaults to `0`, so a *hung* basegeek parked the handler and the browser
  until the socket died. Now bounded by `BASEGEEK_TIMEOUT_MS` (default 8000),
  the same knob `packages/user`'s `validateToken` uses; a timeout carries no
  `.response` and now 502s explicitly rather than falling into each handler's
  generic 500, and never a 401.

### Fixed — web

- **P0 `publishedDate` rendered a day early west of UTC.** It is a calendar
  day stored at UTC midnight (`historicalDateField` → `toUtcMidnight`) and was
  formatted with a local `toLocaleDateString()` / `getFullYear()`: *Dune*'s
  `1965-01-01` showed as "12/31/1964" in Details and "1964" in the hero. New
  `formatCalendarDate` in `views/detail/bookFacts.js` + `getUTCFullYear` in
  `publishedYear`. `dateAdded`/`dateFinished` are genuine instants
  (`instantField`) and correctly stay local — the split is the point.
- **P1 per-book state leaked between books.** `closeBookModal` reset the
  enrich trio but not `sendToKindleStatus`/`sendToKindleError`/`uploadFile`/
  `uploadMessage`/`uploadError`, so opening book B showed book A's "Sending
  to <address>", toasted A's "File attached to this book" from `MoreSheet`'s
  mount-time effect, and would attach A's picked-but-unsent file to B.
- **P1 a failed download blanked the library.** `handleDownload` wrote into
  the library-load `error`, which `LibraryView` renders as a full-page
  `GeekErrorState` over the whole grid. It has its own `downloadError` now
  (toasted from the detail sheet). Same split for a failed "load more", which
  additionally used to set `hasMore = false` permanently, killing infinite
  scroll for the session on one transient failure.
- **P1 a failed shelf move was `console.error` and nothing else** — the sheet
  closed, the shelf did not move, the user was told nothing. New `shelfError`,
  toasted like `enrichError`.
- **P1 a cancelled "Add book" file was still attached to the next book.**
  `addBookFile` was cleared only on a successful create while the dialog's own
  `fileName` reset on mount, so the UI showed no file and App still held one.
  Cleared by an effect keyed on the dialog closing, which covers Cancel,
  backdrop and Escape.
- **P2** blanking the Title field sent `title: null`, which the gateway's
  deliberately-non-nullable `optionalTitleSchema` rejects — losing every other
  edit in the same save behind "Invalid input"; the infinite-scroll
  `IntersectionObserver` read `loadingMore` from a stale closure and could
  append the same page twice (duplicate cards under duplicate React keys), now
  a ref; `App.jsx` and `CoverTools` computed the cover-candidate key
  differently (`coverCandidateKey`, one helper, in `bookFacts.js`);
  `ReaderModal`'s 4s give-up left its 250ms poll running for the life of the
  reader; the device-basket create rendered the zod envelope's `error` object
  as `[object Object]`; deleting a custom shelf that was the saved default
  reset it in memory but never persisted it, so the next reload landed on a
  shelf that no longer exists; the first-ever SW install fired
  `controllerchange` and reloaded a page the visitor was already reading
  (`index.html`, shared verbatim with storygeek — both fixed).

### Left in place, with reasons

- ~~Four of the eight library sorts do nothing.~~ **Fixed** in `f7ccbfec`: the
  gateway's `books` resolver now handles all eight sorts in
  `components/librarySort.js` (`title, author, dateAdded, rating,
  dateFinished, pageCount, publishedDate, owned`), covered by
  `apps/basegeek/packages/api/src/__tests__/bookgeekLibrarySorts.test.js`.
- **`POST /api/import/calibre` and `/kindle-test*` are gated, not deleted.**
  Both look like one-time/throwaway legacy; deleting a feature is Chef's call.
  *(2026-09-25: `/kindle-test*` deleted in the Phase A cleanup;
  `POST /api/import/calibre` is still mounted and gated.)*
  *(2026-09-26: `POST /api/import/calibre` removed. The rescan covers every import,
  including an empty library; see `DOCS/TAGS.md`.)*
- **`bookify`-adjacent notes from BURN_REVIEW (o), (p), (x)** re-verified as
  still accurate and still deliberate — no change.
- **The Calibre paths cannot be exercised on this box.** `better-sqlite3` is a
  native addon and the workspace has no built binary for the local Node, so
  `new Database()` throws here (the module still imports fine — the binding
  resolves at call time, which is exactly why `db.query` survived a year with
  green CI). `test/importRoutes.test.js` builds a real Calibre-shaped
  `metadata.db` and walks the rescan for real; on a box that cannot load the
  binding those two cases announce themselves as skipped. CI (node 20, where
  `pnpm install` fetches the prebuild) runs them.
- **`GET /api/books`, `POST /api/books`, `PATCH/DELETE /api/books/:id`,
  `GET /api/shelves` are still live REST** with no zod schemas, duplicating
  the gateway. Unchanged from the note above; still worth a deletion pass.
  *(2026-09-25: deleted in the Phase A cleanup, except `DELETE
  /api/books/:id` — see that entry.)*

---

## Three rules, from BURN_REVIEW_2 (2026-09-05, after the going-over)

The going-over's hardening was right and did not reach the whole surface —
the review's characteristic failure mode. Three findings in this app were that
shape (#7 `ebookFormats.js`, #8 the Calibre walk, #9 the cover fetcher). The
fixes are in; these are the rules that keep them fixed. API tests 172 → 199
(196 pass, 3 skip locally — the fixture-backed Calibre tests, see the
better-sqlite3 note above; they run on CI).

**1. `libraryPaths.js` is the only way to turn a relative path into an
absolute one — in every module, not just `server.js`.** The going-over routed
each of `server.js`'s file routes through `resolveInLibrary` and left
`ebookFormats.js` joining `path.join(root, relPath)` for the download source
and `path.join(root, book.coverPath)` for the `--cover` it hands the
`ebook-convert` spawn. `ebookFormats.js` is reachable from
`GET /download-basket/:slug/item/:index`, which is secret-word gated and
**otherwise unauthenticated**, so a `Book.files[].path` of
`../secret/private.epub` made `res.download` stream a file from outside
`LIBRARY_PATH`. Both joins, the converted output's path, and the relative path
written back into `Book.files[]` now go through the helper.

Paths that came *out of the database* use `resolveStoredInLibrary()` — same
answer as `resolveInLibrary`, plus a log line, because a stored escape is a
bad row rather than a bad request. Null is 404 (a read) or 400 (a write).
Never "close enough": an escaping row is dropped from the source candidates
rather than converted from, and `convertEbookFile()` refuses an input, output
or cover outside the root whoever calls it.

**2. Anything that ingests paths from outside confines them *before* it stores
them, and counts what it refuses.** The Calibre walk in
`routes/importRoutes.js` (both `POST /api/import/calibre` and
`/calibre/rescan`) joined `metadata.db`'s `books.path` and `data.name` onto
the library root unchecked and wrote the result into `Book.files[].path` /
`Book.coverPath` — the ingestion point that gives rule 1 its payload. A row
whose directory escapes is skipped whole; a file or cover whose derived path
escapes is skipped individually; both are logged and counted. The rescan
summary now carries a fifth counter, `skippedUnsafePaths`, alongside `rows`,
`attachedExisting`, `createdNew` and `skippedNoFiles`, and the one-time import
returns it too. **A non-zero `skippedUnsafePaths` means the Calibre library
holds rows pointing outside `LIBRARY_PATH` — worth looking at, not routine.**

**3. Outbound fetches follow redirects manually, re-validate every hop, and
stop at three.** `coverFetch.js` checked the host allow-list once, on the URL
the client supplied, and then let `redirect: "follow"` chase up to twenty hops
unchecked — so an open redirector on an allowed host reached the Docker
network the allow-list existed to close off, and the bytes on the far side
were written into the library and served back by `GET /api/books/:id/cover`.
Redirects are `manual` now; each `Location` is resolved, re-checked for scheme
and host, and the chain is capped at `MAX_COVER_REDIRECTS = 3`. The list is
exact hosts, not suffixes, and only the ones the callers actually produce:

| Host | Who produces it |
|---|---|
| `covers.openlibrary.org` | `search-covers`' OpenLibrary candidates; `downloadOpenLibraryCover()` |
| `books.google.com` | the Google Books `imageLinks.thumbnail` the `googlebooks` branch is handed |
| `books.googleusercontent.com` | where a `books.google.com/books/content` request redirects to |

Bare `google.com` and bare `googleusercontent.com` are **gone** — the first
carries well-known open redirectors, the second serves arbitrary user-uploaded
bytes, and both were matched as suffixes. There is no Goodreads image CDN on
the list because nothing in this API fetches one: the Goodreads import is a
CSV of metadata, and the only cover providers `POST /api/books/:id/cover`
accepts are `openlibrary` and `googlebooks`. A new provider gets its host
added here in the same commit.

---

## Night 2 — 2026-09-06: the library assistant (AI idea #4, stream R117)

Two AI-assisted helpers, both drafts, both behind one switch. Everything below
is opt-in, off by default, and nothing on either path writes to a book.

### What was built

- **Gateway `graphql/bookgeek/library.js`** (new) — `whatNext()` and
  `draftBookMetadata()`, both through `services/aiFeatureRunner.js` as
  `{ app: 'bookgeek', feature: 'library' }`: one routing row, one shared per-user
  cap of **20 calls a day across both queries**, one provenance shape.
- **`typeDefs.js`** — `WhatNextPick` / `WhatNextResult` / `BookMetadataDraft`,
  the queries `whatNext(limit: Int = 5)` and `draftBookMetadata(bookId: ID!)`,
  a local `type AIProvenance`, and **`description` on `UpdateBookInput`** (it
  was missing: the edit dialog could not save a description at all before this).
- **`validation.js`** — `whatNextArgsSchema`, `draftBookMetadataArgsSchema`,
  `descriptionSchema` on the update input.
- **`resolvers.js`** — the two `Query` resolvers; `requireUser` first, zod second,
  same as the rest of the module.
- **Web**: `components/WhatNextSheet.jsx` (was `WhatNextShelf.jsx`; see below), `utils/libraryAssistant.js` (tag merge
  + the provenance wording), the `GET_WHAT_NEXT` / `DRAFT_BOOK_METADATA`
  documents, a **Library assistant** switch in Settings → Library assistant (was "AI"), a "Draft
  description & tags" button plus a real **Description** field in
  `EditMetadataDialog`, and the App state/handlers behind all of it.
- **Tests**: `bookgeekLibraryAI.test.js` (18, gateway), `WhatNextSheet.test.jsx`
  (10), `hooks/useWhatNext.test.jsx` (3), `libraryAssistant.test.js` (7), `EditMetadataDialog.test.jsx` (7), plus 3
  in `SettingsView.test.jsx`.

### The decisions, and why

- **The candidate set is computed, never asked.** `candidateBooks()` is "in the
  library (owned **or** on a non-empty shelf) AND not finished", newest-added
  first, capped at 60. "Not finished" is bookgeek's own four signals — the same
  ones `shelfMatch('unread')` excludes — so `abandoned`, `read`, `readCount > 0`
  and a set `dateFinished` all drop out. **Abandoned counts as finished-with**: a
  book you put down should not be handed back to you as a suggestion. The model
  only ranks and explains, and `validatePicks()` refuses any id it was not
  given — a hallucinated ObjectId settles on the fallback instead of reaching
  the client.
- **`WhatNextPick.book` is a deliberate superset of the drafted contract.** The
  spec asked for `{ bookId, why }`. The resolver already holds the candidate
  document, and `BookCard` needs a book — so the pick carries it, and the shelf
  is one round trip instead of `bookId` plus five `book(id:)` lookups. `bookId`
  is still the identity to key on.
- **On demand, in a sheet (2026-10-03).** The original rail of `BookCard`s
  above the grid loaded on every visit and pushed the library down. Now a ✨
  button in the library header (`LibraryHeader` `actions`, beside the ⋯ menu)
  opens `WhatNextSheet`, a `GeekSheet` of compact rows, and the query is
  skipped until that first open (`useWhatNext`'s `asked` latch). Root spec:
  `DOCS/WHAT_NEXT_SPEC.md` §8.
- **The opt-in lives where `defaultShelfFilter` already lives** —
  `appPreferences.bookgeek.libraryAssistant`, via `useAppPreferences("bookgeek")`
  → `PATCH /api/users/preferences/bookgeek`. It is checked **server-side too**:
  `libraryAssistantEnabled()` reads it through basegeek's `lib/appPreferences.js`,
  and with it off both queries still answer — with the deterministic fallback and
  `provenance.reason = 'disabled'`, no model call. Anything but an explicit
  `true` is off.
- **The User model is imported lazily** inside `libraryAssistantEnabled()`.
  `models/user.js` opens its own userGeek connection at import time, and the
  bookgeek gateway module is loaded on every boot and by four test suites that
  close only the bookgeek and aiGeek connections.
- **General knowledge is forbidden in `whatNext` and required in
  `draftBookMetadata`.** Ranking must come from Chef's own data or it is a book
  blog; filling a gap a Calibre/Goodreads import left is by definition a question
  about the world. The metadata prompt bounds it the way a library cares about:
  back-cover level only, premise and setup, **no twist, no ending, no spoiler**,
  and "return an empty description rather than inventing one".
- **Tags stay the library's own.** The model gets the library's existing tag
  names (top 200 by use) and may coin **at most 2** new ones, 8 total; a third
  coined tag fails validation and the whole draft falls back. The fallback is
  "tags this author's other books already carry", which is honest and often
  right.
- **A drafted description never overwrites prose.** If the Description field
  already has text, the draft leaves it alone and only merges tags — the feature
  fills gaps, it does not rewrite.
- **The shelf is fetched once per session per switch-on**, not per filter change:
  refetching on every shelf tap would spend the daily cap on a strip nobody asked
  to change. "Start reading" goes through the ordinary `updateBook` shelf
  mutation (`handleUpdateShelf(book, "reading")`) and then drops the card.
- **Metrics** are server-side logger lines with a stable `metric` field:
  `bookgeek.library.whatnext_shown` and `bookgeek.library.metadata_drafted`, each
  carrying the provenance source so "how often did the model actually answer"
  is answerable from the logs.

### What leaves the box

`whatNext`: per candidate — title, authors, tags, page count, shelf, date added;
plus the last 20 finished titles with their ratings. `draftBookMetadata`: one
book's title, authors, publisher and year, plus the library's tag *names*. Not
sent, on either path: reviews, reading progress, file paths, covers, or anything
from the per-user Profile (Kindle address, device word, saved filters).

### Left undone, with reasons

- **`UpdateBookInput.description` is new, so the REST twin never had it either.**
  `apps/bookgeek/api/src/server.js`'s surviving `PATCH /api/books/:id` is a
  different (and per `SUITE_TODO` probably dead) path; it was not touched.
  *(It was dead; deleted 2026-09-25, Phase A cleanup.)*
- **The mobile harness fixtures do not stub `GetWhatNext`.** They do not need
  to — the switch is off in the harness session, so the query is never sent and
  the shelf never renders. A future harness scene for the shelf means adding the
  stub in `tools/mobile-harness/apps/bookgeek/fixtures.mjs`, which is outside
  this stream's tree.
- **The shelf is shown whatever the active filter is.** Hiding it when a shelf
  or search is narrowed was considered and rejected as a rule that would be
  invisible and surprising; the Settings switch is the documented way to hide it.

### Verification

Gateway `npm test` 1449 → 1641 passing (67 → 77 suites; the 18 new ones are
`bookgeekLibraryAI.test.js`, the rest of the growth is other night-2 streams).
`node tools/syntax-check.mjs` clean over 837 files; `node tools/gql-arg-audit.mjs`
clean (182 documents, 179 operations). Web `npx vitest run` 121 → 145 passing,
`npx eslint src` 18 → 18 warnings / 0 errors, `pnpm build` green, mobile harness
`--app bookgeek --enforce-a11y --viewports phone` 12 scenes, **0/0/0**.

---

## Phase A cleanup (2026-09-25) — rot removed, one schema

Phase A of `DOCS/BOOKGEEK_CLEANUP_PLAN.md`. No behaviour change.

### Deleted

- **Dead REST CRUD in `api/src/server.js`:** `GET /api/books`,
  `POST /api/books`, `GET /api/books/:id`, `PATCH /api/books/:id`,
  `GET /api/shelves`, plus the three `/kindle-test*` routes and their helpers
  (2,902 → 2,447 lines). Before deleting, a repo-wide grep found zero callers.
  The web app does all plain data through the gateway, `startgeek` only loads
  `/api/books/:id/cover`, the harness stubs only `/cover`, and
  `test/csrfGuard.test.js`'s `/api/books` routes are its own stubs. A boot
  probe of old vs new `server.js` shows those eight now 404 and every other
  route answers exactly as before.
- **Dead models `IngestionJob` and `Recommendation`**, on both sides
  (`api/src/models/` and the gateway's `graphql/bookgeek/models/`). Nothing
  imported any of the four files.

### Kept, deliberately: `DELETE /api/books/:id`

Nothing calls it, but it is the **only code that deletes a book's files from
disk**. The detail sheet's "Also delete files" checkbox sends `deleteFiles` to
the gateway's `deleteBook`, which ignores it ("Simplification: only deleting the
book record"). So today the
checkbox does nothing, and files of deleted books stay in the library. The fix
is to route `deleteFiles: true` to this REST route. Until then, deleting the
route would throw away the fix. Chef's call.

### One `Book` / `Profile` definition

`packages/schemas/bookgeek/book.js` and `profile.js` (factories taking the
caller's mongoose, the gamegeek/fitnessgeek pattern) reproduce the two
hand-kept copies exactly. Diffed first, the two copies were identical: same
fields, defaults, bounds, `_id: false` on `files[]`/`series`, `timestamps`,
no indexes or virtuals on `Book`, and `userId` unique plus `deviceWord`
unique+sparse on `Profile`. Both writers build from the factories and keep
their own connection: the gateway on `getAppConnection('bookgeek')` (mongoose 8)
and the api on its default connection (mongoose 7).

- **The api imports the factory by relative path**
  (`../../../../../packages/schemas/bookgeek/book.js`), not
  `@geeksuite/schemas/...`. The api does not declare the package yet, and
  adding it needs a `pnpm-lock.yaml` update (the Docker build is
  `--frozen-lockfile`). The path resolves the same in the Docker image, which
  copies `packages/` beside `apps/bookgeek/api`. To switch, add the dependency,
  run `pnpm install`, and change the two import lines.
- **Checked against production, read-only:** all 554 books and the one
  profile cast through the new schemas with 0 dropped, 0 altered and 0 invalid
  paths. A control run with two fields removed reported 176 and 16 drops, so
  the check can fail. The live indexes match the declared ones exactly (`books`:
  `_id_` only; `profiles`: `_id_`, `userId_1` unique, `deviceWord_1`
  unique+sparse), so a deploy builds no new index.
- **Tripwires:** `apps/basegeek/packages/api/src/__tests__/bookgeekSchemaParity.test.js`
  (paths including nested, indexes, options, collection, a source check, and a
  real mongoose-7 ⇄ mongoose-8 write-through on one in-memory Mongo) and
  `apps/bookgeek/api/test/sharedSchema.test.js` (hermetic). Both went red when a
  writer was pointed back at a local copy, and green again when restored.


---

## Phase B cleanup (2026-09-25): structure, and "Also delete files" fixed

Phase B of `DOCS/BOOKGEEK_CLEANUP_PLAN.md`. The structure changed; the
behaviour is the same, with the exceptions listed at the end.

### API: `server.js` is now `app.js` plus route modules

`api/src/server.js` went from 2,447 to 66 lines. All it does now is run
dotenv, connect to Mongo, listen, and shut down cleanly. `createApp()` is in
`api/src/app.js`. It does not listen or connect, so tests and
`tools/boot-smoke.mjs` import the whole API rather than three routers.

The routes are split across these modules:
- `routes/kindleRoutes.js`: `/kindle*`. Its PIN cookie and page helpers are in
  `kindleUi.js`.
- `routes/healthRoutes.js`: `/api/health` and `/api/me`.
- `routes/bookFileRoutes.js`: cover, upload, download, search-covers, enrich,
  send-to-kindle, the trash routes, and `DELETE /api/books/:id`. (The merge
  route was deleted 2026-11-28.)
- `services/enrichment.js` and `services/coverFiles.js`: the helpers those
  routes use.
- `config.js`: reads env when a value is asked for, not at import time.
  `dbConnected()` is the 503 check.
- `authRoutes`, `importRoutes` and `deviceBasket.js` are unchanged.

The middleware and routes are registered in the same order as before:
1. trust proxy
2. csrfGuard, before cors
3. cors
4. the body parsers
5. the http logger
6. auth and import
7. kindle
8. health
9. book files
10. device baskets
11. static
12. the SPA fallback, last, with its extension-404 guard

**Proof.** HEAD's `server.js` and the new one were booted side by side
without Mongo and sent the same 85 probes, once with `KINDLE_UI_PIN` set and
once without. All 170 answers were identical in status, Set-Cookie flags,
CORS headers, cache-control, content-type and body. The probes covered every
`/api/books/*` route, the kindle PIN flow, `/download-basket`, CSRF, the
OPTIONS preflight, and the SPA fallback plus its 404s.

Two quirks behave the same on HEAD and now, and were left alone:
- `POST /api/import/goodreads/dedupe` hangs when there is no database. It has
  no 503 check.
- `/kindle-test` falls through to the SPA.

### Web: real routes, and the book list in the Apollo cache

`web/src/App.jsx` went from 2,730 to 281 lines. It now holds only the session
gate, the shell and the route table, in the same shape as GameGeek's.

| Route | View | State |
|---|---|---|
| `/` | `views/LibraryRoute.jsx` | `hooks/useLibrary.js` (the list), `hooks/useWhatNext.js` |
| `/book/:id` | `views/BookDetailRoute.jsx`, a child route over the library | `hooks/useBookDetail.js`, which uses `useCoverTools`, `useBookEdit` and `useReader` |
| `/settings` | `views/SettingsRoute.jsx` | `hooks/useSettings.js` |

- **Filters are in the URL:** `/?q=&shelf=&author=&tag=&sort=&dir=`, with
  default values left out (`hooks/useLibraryParams.jsx` and
  `utils/libraryParams.js`). All the setters called in one tick go into a
  single navigation. Without that, "Clear filters", which is four setter
  calls, would lose three of them to react-router's stale closure. The
  saved default shelf applies once per session, and only when the URL names
  no shelf.
- **Session state** that more than one route reads is in
  `hooks/useBookGeek.jsx`: the profile and shelves, saved filters,
  preferences, the device basket and select mode, the Add-book dialog, and
  `rateBook`. The provider unmounts on sign-out, and sign-out also clears the
  Apollo store.
- **The list lives in the Apollo cache** (`graphql/cachePolicies.js`).
  `Query.books` has one list per filter and sort (keyArgs leave out
  `page`/`limit`):
  - Page 1 refreshes the head of the list and keeps everything loaded after
    it. Later pages append.
  - Edits never refetch the list. Mutations update `Book:<id>` in place, and
    REST replies go through `writeRestBook`.
  - A shelf move takes the book out of any cached list whose shelf filter it
    no longer matches. `matchesShelfFilter` is the gateway's `shelfMatch()`.
  - A delete evicts the book.
  - A create refreshes page 1 in place.
  - `refetch()` is never used after an edit. It overwrites the list, and
    three loaded pages collapse to one, which was GameGeek's bug.
- **Not `GeekAppFrame`.** The frame keys its transition on the top-level path
  segment, so `/` → `/book/:id` would unmount the library under the sheet.
  `components/AppMain.jsx` keeps the frame's scroll box and fade but keys on
  the view instead. This is the same call GameGeek made.
- **Per-book state can no longer leak.** The detail route mounts
  `useBookDetail` once per book id. Before, `closeBookModal` had to reset
  every piece of state by hand.
- **The search box** is local state that mirrors `?q=`, so the controlled
  input never waits a microtask for the URL (the caret-jump problem).
- `authFetch` moved to `utils/authFetch.js`. A 401 still signs the user out.
- The view components (`LibraryView`, `BookDetailModal`, `SettingsView`,
  `Sidebar`, `TopBar`) keep their props. The hooks return values under the
  old prop names. The "Feedback primitives" note above no longer holds:
  route components can call `useToast()`. The views still fire toasts from
  effects, as before.
- The harness fixtures (`tools/mobile-harness/apps/bookgeek/fixtures.mjs`)
  now carry `__typename`s, because a normalized cache needs them, and stub
  `GetBook` for deep links.

### Bug fix: "Also delete files"

The checkbox did nothing, because the gateway's `deleteBook` ignores
`deleteFiles`. When it is checked, the sheet now calls
`DELETE /api/books/:id?deleteFiles=true` (`hooks/useBookActions.js` →
`deleteBookRecord`). That route:
- deletes the record as well as the files;
- requires `authenticateToken` (any signed-in member, the same shared-library
  rule as the gateway), and csrfGuard covers it;
- passes every path through `resolveInLibrary`, so nothing outside
  `LIBRARY_PATH` is touched. Anything that isn't a regular file is skipped,
  and a symlink is unlinked, not its target.

When the box is unchecked, the gateway path is used as before. Tests:
`web/src/__tests__/views/deleteFiles.test.jsx`, red/green verified.

### Behaviour that changed, deliberately

- A shelf move no longer reloads page 1 (which collapsed the list). The row
  updates in place, and it leaves a list it no longer matches.
- Opening a book from a card uses the row the list already holds, with no
  request. A deep link fetches `book(id)`.
- A failed "Start reading" on the What-next shelf is now a toast. Before, it
  was silent unless the sheet happened to be open.
- A deleted book is also dropped from the device basket, and a delete
  refreshes the shelf counts.
- Revisiting a filter shows its cached rows at once and refreshes the head
  behind them. Before, it showed a skeleton each time.

### Left for Phase C2

- `useSavedFilters` stays as it is (the profile's `savedFilters`) until the
  `@geeksuite/collection` saved views replace it.
- The filter sheet, sort menu and URL codec are still BookGeek's own.
- There is no scroll memory across `/settings` round trips. The library
  unmounts there, as GameGeek's does. The cache keeps every loaded page, but
  the scroll offset is not kept.

### Verification

- **api:** `npm test` passes 212, fails 0, skips 3 (215 tests, up from 207).
  The new `test/createApp.test.js` was red/green checked.
- **web:** `npx vitest run` passes 256 (up from 224). Also run:
  - the no-collapse test, red/green: it goes red (150 → 50 rows) when edits
    refetch the list;
  - the delete-files test, red/green;
  - eslint: 0 errors;
  - `vite build`: green.
- **Harness:** `--app bookgeek --enforce-a11y --desktop` ran 34 scenes with
  0 violations and 0 a11y findings. No scene was changed. The fixtures gained
  `__typename` and `GetBook`.
- **Repo tools:** boot-smoke is OK and now covers `app.js`. syntax-check is
  clean, and gql-arg-audit is clean.

## Phase C2 (2026-09-26): the library runs on `@geeksuite/collection`

BookGeek browses the way GameGeek does, with the same code. That means the
facet panel at md+, the Filters sheet on a phone, live counts that exclude
their own facet, active chips, the sort menu, saved views in the sidebar, URL
state, the paged list that never collapses, and scroll memory. All of it
comes from `packages/collection`. What stays in BookGeek is configuration.
The spec is `DOCS/BOOKGEEK_CLEANUP_PLAN.md` Phase C.

### Where things are

| Piece | File |
|---|---|
| Codec schema, sorts, GetBooks variables, saved-view mapping | `web/src/utils/libraryFilter.js` |
| Sections, labels, chips | `web/src/utils/facets.js` |
| The noun "book", DM Serif Display at weight 400 | `web/src/utils/collectionConfig.js` (`CollectionProvider` in `App.jsx` `SignedIn` and in the test render helper) |
| URL state for the shell and the routes | `web/src/hooks/useLibraryParams.jsx`, wrapping `useCollectionFilter`, plus the top bar's search draft, `showShelf` and `setActiveView` |
| The list and the counts | `web/src/hooks/useLibrary.js` (`usePagedList`, and `useFacetQuery` as `useBookFacets`) |
| Saved views | `web/src/hooks/useSavedViews.js` (the Apollo cache), `components/SaveLibraryView.jsx`, and the `SavedViews` rows in `components/Sidebar.jsx` |
| The ⋯ menu (export CSV, select books, the phone's covers/list switch) | `web/src/components/LibraryActions.jsx` |
| Gateway filter and facets | `apps/basegeek/packages/api/src/graphql/bookgeek/filters.js` |

### Facets and sorts

- **Shelf** lists the built-in shelves in sidebar order, then the reader's
  custom shelves. It uses the resolver's `unread` rule: the shelf is
  `unread` or empty, and the book is not finished. The counts use the same
  rule as an aggregation expression. A custom shelf that belongs to another
  household member reads from its id ("custom-beach-reads" → "Beach reads").
- **Author**, **Series** and **Tags** are each one searchable list. Tags have
  Any/All. *(Superseded 2026-09-26: Tags are now grouped by a curated
  vocabulary, with My tags first and Unsorted folded last. See
  `DOCS/TAGS.md`.)*
- **Format** comes from `files[].format`, lowercased. Calibre writes "EPUB",
  so the match is case-insensitive.
- **Language** shows only when the library has more than one language.
- The **Copy** section has two switches, "Books I own" and "Has a file".
- **Year read** is a histogram and range over `dateFinished`. **My rating**
  covers 1–5 stars. A half star counts under its floor, so 3.5 is a 3.
- **Sorts:** every earlier sort is still there, plus a seeded Shuffle. New
  sorts start in their natural direction: dates and ratings newest or
  highest first, page count shortest first. Before C2, every sort opened
  ascending. So a Phase B link like `?sort=dateAdded` with no `dir` now opens
  newest first. Saved views always stored `sortDir`, so they are unaffected.

### Gateway (additive; nothing was removed)

- `books` gained `filter: BookFilterInput` and `seed`. `bookFacets(filter)` is
  new. The flat args (`q`, `author`, `tag`, `shelf`, `owned`) keep their exact
  old semantics for old tabs. When a call sends both the flat args and
  `filter`, both apply. *(2026-11-28: the web's `GetBooks` no longer declares
  the flat args. The gateway still accepts them, because a bundle cached
  before that deploy still declares them; they, `legacyConditions` in
  `filters.js` and their tests can go two weeks after it ships.)*
- `BookSavedFilter.filter: JSON` and `SaveLibraryFilterInput.filter` were
  added. The field is in `@geeksuite/schemas/bookgeek/profile` as `Mixed`.
- `filter` and `seed` are checked with zod (`validation.js`
  `bookFilterInput`), and the saved view's JSON goes through the same schema.
  The flat args stay as permissive as they were.
- The library is still household-shared. `requireUser` is the only gate, and
  no user narrowing was added.

### Saved views: the legacy mapping

A view saved before C2 has only `searchQuery/authorFilter/tagFilter/
shelfFilter/sortBy/sortDir`. `savedViewSearch` opens it as the same list the
old "apply" showed:
- `authorFilter` maps to `authorText`, a "contains" search (`?by=`). It does
  not map to the exact-name author facet, because the old filter was a
  contains match. The chip reads "Author contains".
- `ownedFilter`/`ownedOnly` are not mapped. The old library stored them but
  never applied them, so honouring them now would open a different list
  under the same name.

New views save the whole filter plus the sort. Until 2026-11-28 they also
wrote the legacy fields (the first shelf, the first tag and the search) for
tabs still on the pre-C2 bundle; that dual write is gone, because nothing
reads the legacy fields of a view that has `filter` (the web's
`savedViewSearch` and the gateway's `viewTags` both prefer `filter`). The
reading side stays: `legacyViewFilter`, the `authorText` codec field (`?by=`)
and its "Author contains" chip open the views stored in the old shape, and
stored views are not migrated.

### Deleted

These are replaced by the package:
- `components/FilterSheet.jsx`, `components/LibraryToolbar.jsx` and
  `components/librarySort.js`
- `utils/libraryParams.js` (the old codec) and `hooks/useSavedFilters.js`
  (local-state saved filters and `window.prompt`)
- `mergeBooksPage` and `refreshLibraryHead` in `graphql/cachePolicies.js`.
  They are now `pagedListPolicy`, `refreshPagedList` (`refreshLibraryList`)
  and `removeFromPagedLists`.
- The sidebar's "Clear all filters" button. Clear all now lives in the panel,
  the sheet and the chips.
- The hand-rolled IntersectionObserver in `useLibrary`. It is now
  `useInfiniteSentinel`, rooted in `AppMain`'s scroll box (`useScrollRoot`).
- The tests for all of the above.

### Kept on purpose

- **ShelfStrip, phone only:** the shelf is how BookGeek is read ("what am I
  reading", "what's on the Kindle"). On a phone the strip is one tap, while
  the sheet and the drawer are two. GameGeek kept its strip for the same
  reason. A single shelf picked in the strip gets no duplicate chip.
- **Sidebar shelf rows** still set the shelf and keep the other filters, as
  they always did. Saved-view rows replace the whole filter.

### Theme

- `palette.border` was added. The package draws unchecked boxes, pills and
  chips in it, and BookGeek had no such token, so unchecked facet checkboxes
  had no outline. The value is about 3:1 on the page in both modes.
- `displayWeight: 400` is set, because DM Serif Display has one weight and
  the package's 600/700 would fake a bold.

### Layout

Each route now lays out its own page. The library's filter panel sits flush
against the sidebar, and Settings keeps its centred 1200px column in
`SettingsRoute`.

### Verification (2026-09-26)

- **web:** vitest passes 263 tests in 25 files. eslint has 0 errors, and
  `vite build` is green.
  - Red/green: the legacy view round trip (`utils/libraryFilter.test.js`
    and `views/savedViews.test.jsx`) goes red when `authorFilter` maps to
    the exact author facet.
  - The test link now answers on a macrotask, like a network. When it
    answered in microtasks, React batched `loadingMore` true→false into one
    render, and the package's sentinel never saw it drop.
- **gateway:** `bookgeekFilters.test.js` (18 tests) covers every facet count
  with exclude-own, every filter field, the old args, random stable per seed,
  escaping, validation and saved-view JSON.
  - Exclude-own is red/green: it goes red when the authors facet stops
    excluding its own filter.
  - The legacy round trip is red/green: it goes red when `authorText` is
    exact.
  - The full basegeek suite is green.
- **harness:** 58 scenes, 0 violations, 0 a11y findings.
  - New scenes `06b`–`06j` cover the panel (top and lower), the sheet,
    chips, the sort menu, saved views (desktop and drawer), Save view and
    scroll restore.
  - `06j` is red/green: without `useScrollMemory` it errors
    `600 → 0`.
  - `01b` now finds the list switch in the ⋯ menu on a phone.

---

## Overnight pass (2026-11-29)

See `DOCS/OVERNIGHT_2026-11-29.md`. In short: reading in the app moves an
unstarted book to Reading and saves how far in you are (forward only, with
Undo; `utils/readingSession.js`); the progress slider shows only on books
being read or part-read; empty built-in shelves are left off the phone strip
and the sidebar (`navConfig.visibleShelves`); the Shelf sheet has no "No
shelf" row (Unread is the same list); `abandoned` is labelled "Gave up";
Settings folds Library maintenance (imports, rescans, AI check) behind one
tap and saves the default shelf when picked; the filter panel opens three
sections, not seven; cards lost the Owned ✓; Edit metadata puts "Just for
you" fields before the shared ones.

## "Last read" (2026-10-08)

Chef: "BookGeek needs a way to set/show a 'last read' date."

- **"Last read" IS `dateFinished`**, relabelled and made editable. No new
  field; a re-read moves it forward. Everything that already followed
  `dateFinished` still does: the sort (now "Last read"), the `read=` year
  filter ("Year last read", chip "Last read: …"), the read/unread rule in
  `graphql/cachePolicies.js` and the gateway's `filters.js`/`library.js`, and
  What-next. Internal names and URL keys are unchanged. The CSV export keeps
  the Goodreads header **"Date Finished"**. `readCount` is not touched.
- **The date rule** (`web/src/utils/lastRead.js`, tested): a day the reader
  picks is stored as **UTC midnight of that calendar day**
  (`2026-10-08` → `2026-10-08T00:00:00.000Z`), so `formatReadingDate` shows it
  on that day in every timezone, like the 90 imported dates. "Today" is the
  viewer's **local** calendar date stored the same way — 9 PM Central on
  Oct 8 is Oct 8, not Oct 9. An unchanged day is never re-sent, so an idle
  Save never rounds a real instant off.
- **Where it's set:** the detail page's "Last read" row (always shown; "Set
  date" when empty) opens a native date input with Save / Clear / Cancel, all
  44px (`views/detail/LastReadRow.jsx`); and Edit metadata has a "Last read"
  date field (blank clears). Both go through `updateBook`. Clearing sends
  `dateFinished: null`, which the gateway already accepts (`instantField` is
  nullable; the resolver `$set`s null; the read rule is `$ne: null`).
- **Moving a book to Read** (`useBookActions.updateShelf` → `shelfMoveInput`):
  with no date, today goes in the **same mutation** and the toast says
  "Moved to Read · Last read set to today" with **Undo** (shelf and date both
  back — to empty) and **Change date** (opens the row's editor). With a date
  already, only the shelf moves and the toast asks: "Moved to Read · Last read
  Mar 2024" with **Set to today** and **Undo** (`views/detail/movedToReadToast.jsx`).
  Three paths reach Read: the detail page's Shelf sheet, and (since
  2026-11-29) the "Mark as read" / "Move to Read" actions on the toasts after
  closing the reader at the end or dragging progress to 100%
  (`views/detail/readingSessionToast.jsx`). All go through `updateShelf`, so
  all get the date; the toast is the caller's job.
- **Known gap:** the toast renders outside the detail sheet's modal, so while
  the sheet is open MUI marks it aria-hidden and the focus trap keeps the
  keyboard out of it. The sheet carries the equivalents (the Last read row;
  the Shelf sheet to move back). True of every toast fired over a sheet.
- Tests: `__tests__/utils/lastRead.test.js`, `__tests__/views/lastRead.test.jsx`;
  harness scene `03c-detail-last-read`.
