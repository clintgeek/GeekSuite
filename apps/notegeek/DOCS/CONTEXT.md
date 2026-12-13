# NoteGeek — Architecture & Technical Context

NoteGeek is GeekSuite's note-taking application, supporting Markdown notes and handwriting/sketches (the client creates and edits only these two types; see §24).

---

## 1. System Architecture & Components

```mermaid
graph TD
    Browser["Client (Browser / PWA)"] --> Nginx["NGINX Edge (:80 / :443)<br/>notegeek.clintgeek.com"]
    Nginx -->|"/" & "/api/*"| Backend["NoteGeek Backend (:9988)<br/>Node + Express + Static Shell"]
    Nginx -->|"/graphql"| Gateway["Apollo GraphQL Gateway (:8987)<br/>(BaseGeek)"]
    Backend --> BaseGeekAuth["BaseGeek Auth Authority (:8987)<br/>Token Validation & User Profile"]
    Gateway --> Mongo[("Shared MongoDB (:27018)<br/>notegeek database")]
```

### 1.1 Containers and Networking
- **Public Domain**: `notegeek.clintgeek.com` (also responds to `notes.clintgeek.com`).
- **Container Name**: `notegeek`.
- **Image**: `ghcr.io/clintgeek/notegeek:latest`.
- **Port Mapping**: `9988 -> 9988` (host -> container).
- **Network**: `datageek_network` (external bridge shared by all suite services).
- **Healthcheck**: `wget --spider http://localhost:9988/`.

---

## 2. Authentication & SSO Integration

NoteGeek adheres to the GeekSuite SSO standard:
- **Central Authority**: `basegeek.clintgeek.com`.
- **Cookie Mechanics**: Uses shared `.clintgeek.com` cookies (`geek_token`, `geek_refresh_token`, `geek_csrf`).
- **Backend Session Validation**: Authenticated routes use `attachUser()` from `@geeksuite/user/server`.
- **Auth Proxies**: NoteGeek backend exposes `POST /api/auth/refresh` and `POST /api/auth/logout`, forwarding requests to BaseGeek using `authProxyHeaders()` from `@geeksuite/user` (forwarding `Cookie`, `Authorization`, and `X-CSRF-Token`).
- **Frontend Bootstrap**: `@geeksuite/auth`'s `AuthProvider` wraps the frontend tree, polling `/api/users/me` and rotating tokens every 50 minutes.

---

## 3. Data Architecture (Gateway-Owned)

NoteGeek's note storage, searching, and mutations are **100% gateway-owned** by BaseGeek's Apollo GraphQL server:
- **Gateway Location**: `apps/basegeek/packages/api/src/graphql/notegeek/`.
- **Mongoose Model**: `Note` collection in the shared MongoDB instance (`noteGeek` db), plus
  `noteChunks` (embedded passages, §11) and `noteversions`.
- **Deleting a note is a soft delete since 2026-11-15** (§17): Recently deleted for 30 days, then purged.
- **Zod Validation**: every mutation's arguments are validated with Zod (`notegeek/validation.js`).

### GraphQL Surface
Source of truth: `apps/basegeek/packages/api/src/graphql/notegeek/typeDefs.js`. (Corrected
2026-09-29: this list once named folders, locking, `recentNotes` and batch deletes, none of
which exist.)
- **Queries**:
  - `notes(tag, prefix, under, type, limit, sort)`: the list. `tag` is an exact tag; `prefix` matches
    tags that start with the raw string (`dev/` → `dev/frontend`); `under` is the nested-tag view — the
    tag itself **or** anything beneath it (`house` → `house`, `house/garage`; never `houseboat`),
    normalized like a stored tag. Any combination narrows by all of them. Pinned notes always sort
    first, then `sort`. `tag`/`prefix` stay for old cached bundles; the UI sends `under`.
  - `note(id)`: single note, scoped to the requesting user.
  - `noteVersions(noteId)`, `noteVersion(id)`: edit history.
  - `noteTags`: the user's distinct tags.
  - `noteTagUsage(tag)` → `{ notes, subTags }`: notes carrying the tag or any descendant, and how
    many distinct sub-tags sit beneath it. The delete dialog reads it before asking.
  - `searchNotes(q, under, hybrid)`: search, returning snippets; `under` optionally narrows to a
    tag subtree. `hybrid: true` (added 2026-09-30) also matches by meaning with the LOCAL embeddings
    and fuses both lists (§11); each row then carries `matchedBy` (`keyword` / `meaning` / `both`) and,
    for a meaning hit, `why` (the passage that matched). Omitted = the old keyword search, so cached
    bundles keep working.
  - `relatedNotes(noteId, limit)` → `[SimilarNote]` `{ id title type updatedAt score snippet }`:
    the owner's notes nearest in meaning (§11). Empty until the note is indexed.
  - `noteIndexStatus` → `{ total indexed stale failed skipped chunks model serviceAvailable lastError
    lastOkAt }`: how much of the caller's library is searchable by meaning.
  - `backlinks(noteId)` → `[Backlink]` `{ id title type updatedAt snippet }`: the owner's notes that link
    to this one (`[[its title]]` or an in-app `/notes/<id>` link), newest first, max 50, never itself;
    `snippet` is ~70 characters either side of the link (§12).
  - `noteTitles(q, limit)` → `[NoteTitle]` `{ id title type updatedAt }`: titles containing `q`
    (case-insensitive, regex-escaped), prefix matches first, then most recent; default 20, max 50.
    The `[[` picker's source — no bodies.
  - `Note.links` → `[NoteLink]` `{ key title noteId }`: the note's outgoing links (§12).
  - `suggestForNote` is gone (removed from the gateway 2026-11-25, §25); the client stopped calling it earlier that day (§24).
- **Mutations**:
  - `createNote(title, content, type, tags)`
  - `updateNote(id, title, content, type, tags, changeReason)`: each update writes a
    history entry.
  - `restoreNoteVersion(versionId)`
  - `composeNote(content)`: AI compose; returns a draft and writes nothing.
  - `foldInPreview(noteId, input)` → `FoldInProposal { operations summary unplaced stats baseUpdatedAt provenance }`:
    Fold-in (§13) — anchored edits that put new information into an existing Markdown note. Writes nothing.
  - `foldInApply(noteId, baseUpdatedAt, operations)` → `FoldInResult { note versionId applied }`: re-validates,
    snapshots a version (`reason: fold_in`) first, applies all or nothing; `CONFLICT` when the note changed and an
    anchor broke. Undo = `restoreNoteVersion(versionId)`.
  - `setNotePinned(id, pinned)`: owner-scoped. It writes no history entry and leaves
    `updatedAt` untouched.
  - `deleteNote(id)` — moves the note to Recently deleted (§17). `restoreNote(id)`, `purgeNote(id)`,
    query `deletedNotes(limit)`.
  - `renameTag(oldTag, newTag)` → `Boolean!` (true when any note changed): renames or **moves** the
    whole subtree — `house` → `home` turns `house/garage` into `home/garage`; `garage` →
    `house/garage` moves it and its children. Merges into an existing tag with no duplicates (one copy,
    at the first position). Refuses a move into its own descendant (`house` → `house/garage`) and a
    rename that would push a child past 100 characters, both as `BAD_USER_INPUT`. One aggregation-
    pipeline `updateMany`, owner-scoped. A normalized no-op (`work` → `work `) returns false.
  - `deleteTag(tag)`: removes the tag **and every tag beneath it** from the owner's notes. Notes are
    never deleted.
- **Tags are `/` paths, normalized on write** (`notegeek/tags.js`, copied in the frontend as
  `src/utils/tagPath.js` — change both): trim, split on `/`, trim each segment, drop empty
  segments, rejoin (`" house // garage/ "` → `house/garage`); empties dropped; exact-string dedupe
  keeping order. Case is kept — `Work` and `work` are different tags. Applied to createNote/updateNote
  `tags` and the renameTag/deleteTag inputs. Nothing about the tree is stored; it is read off the
  strings.
  - `transcribeSketch(image, mediaType, source)`: reads a sketch's exported PNG, or (`source: 'photo'`) a photographed notebook page as JPEG with a prompt that ignores ruled lines and printed text, with the vision model (`need: vision+prose:balanced`, 40/day, every page counts). It writes nothing; the client saves new notes that link back. See `HANDWRITING.md` §2 and §3 ("Photo of a page", route `/notes/photo`). It needs `client_max_body_size 12m` on the vhost's `/graphql` location, or images over 1 MB get a 413.
  - `diagramSketch(image, mediaType, source, previous, problem)`: the same page image as a Mermaid flowchart (§27). Writes nothing.

### HTML & Markdown Security
The gateway sanitizes markdown/HTML on write (`apps/basegeek/packages/api/src/graphql/notegeek/sanitize.js`). The frontend no longer renders stored HTML: the rich-text viewer and `sanitizeNoteHtml.js` were removed (§24). A leftover `text` note is shown as a Markdown note, so its HTML appears as text. Neither Markdown renderer loads `rehype-raw`; adding it would make stored HTML reach the DOM again and bring the need for a sanitizer back. The earlier account is in `DOCS/ARCHIVE/CURSOR-CONTEXT.md` (Q63).

---

## 4. Frontend Editor Engines

NoteGeek provides multiple view and editor modes in `apps/notegeek/frontend/src/components/`:
- **Markdown**: a textarea editor with a Markdown toolbar and a preview (`MarkdownEditor.jsx`). Two views,
  Edit and Preview; Split was removed 2026-11-29. `autoFocus` (a new typed note) puts the caret in the body;
  `initialCaret` (from the viewer's `location.state.caret`) puts it at a character and scrolls it into view.
- **The read-only viewer** (`NoteViewer.jsx`, a saved typed note at `/notes/:id`): a tap on the rendered text
  opens the editor with the caret at that spot (`utils/tapToWrite.js`: a rehype plugin writes each block's
  source range as `data-src-start`/`data-src-end`; links, tags, task boxes, tables, code and a text selection
  keep their own taps). Its head is Back (to where the note was opened from, else `/notes`), a labelled Edit,
  and the editor's ⋯ menu (`NoteActions`). See `OVERNIGHT_2026-11-29.md`.
- **Handwritten / Canvas**: Mobile-optimized touch sketch canvas (`HandwrittenEditor.jsx` with viewport-fit handling).
  Its lasso ("Circle to make a task") is §28.

The rich-text (TipTap), code and mind map (React Flow) editors were removed on 2026-11-25 (§24).

**Editor font size** (Settings, app preference `editorFontSize`; `utils/editorFontSize.js`): 16–24 px, default 16,
for the Markdown editor's text box only (not its preview, not the read-only viewer). 16 is a floor: iOS zooms
the page when a field under 16 px takes focus. Until 2026-11-28 the slider ran 10–24 (default 14) and the editor
clamped to 16, so most of the range did nothing; a value stored below 16 now reads as 16.

---

## 5. Environment Configuration

Defined in `apps/notegeek/docker-compose.yml` and `.env.production`:

| Variable | Description | Default / Example |
|---|---|---|
| `PORT` | Local server port | `9988` |
| `NODE_ENV` | Environment mode | `production` |
| `LOG_LEVEL` | Pino logging level (`@geeksuite/logger`) | `info` |
| `MONGODB_URI` / `DB_URI` | Connection URI to shared MongoDB | `mongodb://...@192.168.1.17:27018/notegeek` |
| `JWT_SECRET` | Secret for JWT validation fallback | Shared suite secret |
| `BASEGEEK_URL` | Upstream auth and user authority | `https://basegeek.clintgeek.com` |
| `USERGEEK_API_URL` | UserGeek API URL | `https://basegeek.clintgeek.com/api` |

---

## 6. Testing & Quality Gates

- **Backend Unit Tests**: Jest suites in `apps/notegeek/backend/__tests__/` (auth isolation, proxy headers, rate limiting).
- **Frontend Unit Tests**: Vitest suites in `apps/notegeek/frontend/src/__tests__/` (components, stores, utils).
- **Mobile UI Harness**: Tested and verified across 139 mobile scenes via `tools/mobile-harness` ensuring 44px touch targets and full dark/light theme contrast.

---

## 7. Visual identity — Graphite

Replaced the Lab Notebook on 2026-09-29 (Chef-approved). TodoGeek became paper + black ink + red, and NoteGeek's cream + oxblood made it a sibling; and the Lab Notebook's chrome (uppercase mono stamps, six coloured type chips per row, a red "Saved" stamp in the header's best spot) was louder than the notes.

**Pencil on pale grey-green engineering paper.** Palette in `frontend/src/theme/graphite.js`, every text/ground pair measured in `src/__tests__/theme/graphiteContrast.test.js` (both modes).

- **Ink is graphite**, a warm dark grey (`#2F2E2B`), never black; at night light graphite (`#E6E3DC`) on slate (`#15181A` desk, `#1B1F22` chrome, `#212629` sheet). By day: desk `#E9EEE7`, chrome `#F1F4EF`, sheet `#F8FAF6`.
- **One accent: a highlighter** (`#F5DF4D` / night `#E2C94A`), only ever a **fill behind ink**: `::selection`, search-hit `<mark>`s, the active nav row / tag / filter / tab, the primary action (contained primary buttons, New note). Never yellow text on paper (it is ~1.2:1). MUI's `primary` is the graphite pencil, because the suite reads `primary.main` as link text and focus rings.
- **Loud only when it matters.** The one other colour is the error ink, used by the save alert and nothing decorative.
- **Type:** Spline Sans (titles, body, labels) + Spline Sans Mono (small metadata only: dates, counts, code), both self-hosted variable fonts (`@fontsource-variable/spline-sans`, `…/spline-sans-mono`, imported in `src/main.jsx`). Nothing is uppercased or letterspaced; section labels are sentence-case sans. Spline Sans sets a tight word space, so the theme adds `word-spacing: 0.06em` to body and form controls.
- **The grid:** a faint 16px engineering grid (`gridBackground` in `theme/tokens.js`) on the desk from `md` up and behind Home's capture box. Copy that needs contrast sits on a solid sheet.
- **Quiet rows** (`components/notes/NoteRow.jsx`): title (a note with none is named by its first words,
  `utils/noteTitle.js`, 2026-11-29), preview, then a meta line of the type as a small graphite glyph with an accessible name (`TypeIcon.jsx`, e.g. "Handwritten note"), plain tags ("work · planning"), and lowercase mono time. The notes list filters by type with one row of quiet chips (icon + short plural label; the active one highlighted), and sorts from one button naming the order ("Recent ▾") with a menu (three buttons until 2026-11-29).
- **Save status** (`components/notes/SaveStatus.jsx`, states in `utils/saveStamp.js`): QUIET `SaveStatus` — small lowercase mono in the meta line under the title ("saved · 3m ago", "editing", "saving…"), always the page's one `role="status"`; LOUD `SaveAlert` — error ink on its tint with a Retry, in the head row beside ⋯, only when a save failed or you are offline with unsaved edits. On a phone the docked toolbar repeats the alert (via `store/editorChromeStore.js`). A repeated failure toasts once.
- **One New.** A new note is a Typed (Markdown) note: `/notes/new` opens straight into it (no type picker). Phone: the tab bar's New opens `components/new/NewNoteSheet.jsx` (type a note, photo of a page, write by hand); Home's capture box saves a Typed note (§24). Desktop: a split button in the top bar (`NewNoteMenu.jsx`). Any other `?type=` opens a plain new Markdown note (§24).
- **Home is capture, then a short list** — four start tiles (Write, 1:1, Meeting, Photo), the typing box, and six notes under "Pick up where you left off" (§24); no greeting, no "Continue" cards.
- **Icons:** a graphite pencil drawing a line across a pass of highlighter, on the grid paper (`public/icons/*.svg`, rendered by `node tools/pwa-icons.mjs --app notegeek`). Manifest `theme_color` `#F1F4EF`, `background_color` `#E9EEE7`.

Layout facts this pass depends on:

- `Layout.jsx` passes `GeekAppFrame fill` on single-note routes (`/notes/new`, `/notes/:id`, `/notes/:id/edit`), so the page owns its scroller; `NotePage` wraps the read-only viewer in its own. Those routes also pass no `bottomNav` (MobileBottomNav hides there anyway, but its inset used to leave a 56px strip). On a phone they pass no `topBar` either while `editorChromeStore.writing` is true (NoteShell sets it while the caret is in a title, body or tags field), so the suite bar tucks away while you write.
- **Phone, tablet, desktop — not `md` (tablet wave, 2026-11-16).** Layout follows the suite's `useFormFactor` (pointer AND size; `hooks/useNoteFormFactor.js` wraps it): **phone** (under 600 px, or a finger with a short side under 600 — a phone held sideways stays a phone), **tablet** (any touch tablet, portrait 800×1280 and landscape 1280×800 alike, plus a 600–1199 px mouse window), **desktop** (1200+ with a mouse). Before this, `md` (900 px) made Chef's portrait tablet a stretched phone and a 1280 px touch tablet a mouse desktop with 24 px targets. CSS that means "phone" uses `PHONE_MEDIA` (the negation of `geekMedia.tabletUp`).
- **Navigation is one items array** (`components/PrimaryNav.jsx`, `useGeekNavSlots`): phone → the bottom bar (Home, Search, New, Notes — unchanged, hidden on a single note); tablet → the `GeekNavRail` with the same four, then **1:1** (the person picker) and **Meeting** (a handwritten page on the Meeting sheet) — one tap each, rail only (2026-11-24, Chef) — then **Tags**, which opens `TagsPanel` (tag filter, All notes, Archived, Recently deleted, the tree) in a `GeekSheet`, so nothing in the desktop sidebar is out of reach; desktop → `Sidebar`. While the rail shows, GeekShell draws no drawer, hamburger or bottom bar, and `Header` drops its search box, New split button and sidebar toggle (the rail has Search and New). The rail stays on a single note. New on the bar and the rail opens the same `NewNoteSheet`.
- The phone has no drawer: `Header` passes `leading={null}` (no hamburger) and no search slot. The tag tree is `TagsPanel` (exported from `Sidebar.jsx`), which the Notes page opens in a `GeekSheet` from its Tags button (phone only; a tablet uses the rail's Tags).
- **Two panes from 1024 px** (`twoPane`: landscape tablet, desktop; plan P2a/P2b). On `/notes`, `/tags/:tag` and every single-note route (not `/notes/photo`) `Layout` renders `GeekTwoPane`: the list (the last list looked at — all notes, or a tag's, via `TagNotesList tag=`) | the note, or "Pick a note". The list element keeps its place in the tree, so its scroll, type filter and sort survive opening notes; the two-pane page has its own `<main>` because `GeekAppFrame` keys its fade on the first path segment (`/tags` → `/notes` would remount the list). The open note's row carries `aria-current="page"` (`CurrentNoteContext`). Below 1024 px (Chef's portrait 800) it is one pane with the routes as before. `NotePage` keys its editor by note id, so switching notes always unmounts the old editor and runs its flush (save + device draft) — it used to re-seed the same editor in place.
- **List width:** every list page sits in `components/notes/ListColumn.jsx` (`GeekContentColumn`, or `useListWidth()`): 600 px centred on a tablet, 720 on a desktop, full width on a phone.
- **Targets are sized by the pointer.** The suite theme floors every `IconButton` at 44px on all widths. Compact controls (the toolbar, tag-tree chevrons and ⋯, tag rows, filter chips, menu items) are compact only under `(pointer: fine)` — `geekTarget()` from `@geeksuite/ui`, or `TOUCH_TARGET_MEDIA` (the old under-`md` rules plus any coarse pointer) as a drop-in. `ThemeModeProvider`'s "compact inputs" override is `(min-width: 600px) and (pointer: fine)`: on a touch tablet the title and tags fields keep their 44 px. `MuiMenuItem` is 44 px on a coarse pointer (theme).
- The page-type formatting strip is `components/editors/EditorToolbar.jsx`: inline and sticky under the title on a tablet and a desktop; on a phone it is portalled to `<body>` and docked `bottom: keyboardInset` (`hooks/useKeyboardInset.js`, a copy of TodoGeek's visualViewport hook — apps do not import each other). It swallows `mousedown` on its buttons so a tap does not blur the text. `NoteShell` pads the page by the bar's height on phones only. The sketch editor's own `DrawingToolbar` modes were not touched by the tablet wave.
- Sidebar tag counts come from `GetNoteTagCounts` (`notes { id tags }`) — `noteTags` is a bare string list. It is a `notes` root field, so every note write evicts and refetches it with the tag index. The gateway loads whole documents for it; fine at today's size, worth a dedicated `noteTagCounts` resolver if the library grows large.
- List thumbnails (`components/notes/NotePreview.jsx`, geometry in `utils/thumbnails.js`) parse handwritten-note JSON only once a row nears the viewport, in an idle callback, memoised per note version. Measured 2026-09-26 in Chromium: 200 rows with 60 × 1MB sketches scroll with zero long tasks.
- List grouping (`utils/recency.js`) uses the writer's LOCAL calendar day — Today, Yesterday, This week, then months — and applies to the Recent and Created sorts only.

---

## 8. Print / Save as PDF

Added 2026-09-30. The browser's own print path, no PDF library: `window.print()` plus a print stylesheet. Android Chrome and the installed PWA offer **Save as PDF** in that dialog; so does desktop.

- **Where:** "Print or save as PDF" in the editor's ⋯ menu (every type), the same item in the read-only viewer's ⋯ menu (`NoteViewer.jsx`, which uses the editor's `NoteActions` since 2026-11-29), and **Ctrl/Cmd+P** while a note is open (`hooks/useNotePrint.js` takes the shortcut so it runs the same path).
- **The paper copy** is `components/notes/NotePrintView.jsx`, portalled to `<body>` and `display: none` on screen. In print, `notePrint.css` hides every other child of `<body>` (the app, MUI menus/dialogs/backdrops, toasts) and releases the frame's fixed-height layout, so a long note flows onto more pages. Black on white, `@page` margins 18/16/20mm, Spline Sans 11pt, 20pt title, a mono meta line (updated date, code language, tags). Because it is mounted whenever a note is open, even the browser menu's Print gets the note, not the chrome.
- **Per type:** markdown renders with GFM (real tables, borders, header row repeats, rows don't split; code blocks wrap instead of clipping; links print their URL after them in 8pt; task boxes as ☑/☐); any non-sketch type prints as Markdown (§24); a **sketch** is exported by tldraw right before the dialog (`exportSketchForPrint` in `utils/sketchExport.js`: light ink on white, up to 3000px, no size cap) and printed scaled to the page; a **photo sketch** prints one page per photographed page, each with the ink that overlaps it.
- **Filename:** `document.title` becomes the note's title while printing (so "Save as PDF" suggests it) and is restored on `afterprint` — not after `print()` returns, because on Android it returns at once.
- **Limit:** printing from the browser's own menu (not NoteGeek's ⋯ or Ctrl+P) cannot wait for a sketch export, so it prints the last export or a line saying where to print from. A very tall single sketch is scaled to fit one page.
- **Checks:** unit tests in `__tests__/utils/printNote.test.js`, `components/notes/NotePrintView.test.jsx`, `pages/noteEditorPrint.test.jsx`; harness scenes `14a-print-markdown`, `14v-print-viewer`, `14b-print-sketch` (title swap, table and link URL in the paper copy, the sketch image loaded before the dialog, print media shows only the paper copy).

---

**Running header and footer (2026-09-30).** notePrint.css defines `@page { @bottom-right }` with "Page N of M", and while printing `printNote.js` injects a style (`#ng-print-page-header`) with the note title in `@top-left` for pages 2 onward (page 1 opens with the title already). Defining ANY margin box also switches off Chrome's default headers and footers (the date, "NoteGeek", the URL); this was verified in Chromium 145. So keep at least one margin box even if the wording changes. Text in the PDF stays real, selectable and searchable text; only sketches are images.

## 9. Import a Markdown file

Added 2026-09-30. Each `.md` / `.markdown` / `.txt` file becomes one new **Typed** (Markdown) note through the ordinary `createNote` (title, body and type in one call; no backend change). A `.txt` becomes a Typed note too: the Typed editor shows a plain file exactly as written (the old rich-text type, where line breaks and any `<` would be read as markup, is gone, §24).

- **Desktop — drop:** drag files onto home, the notes list, a tag's list or search, or onto a brand-new note that is still empty (`NoteEditorPage` sets `editorDropOk` in `store/importStore.js`; any title or body, a saved draft, or a non-Markdown type withdraws it — a sketch's tldraw takes its own drops, and `/notes/photo` has its own image drop). A drop zone (desk-tinted scrim, dashed ink card, highlighter badge) covers the page while files are over it. Anywhere else a drop is left to the page.
- **Phone — pick:** "Import a Markdown file" at the bottom of the New sheet (and "Import Markdown files" in desktop's New menu) opens a hidden `<input type="file" multiple accept=".md,.markdown,.txt,text/markdown,text/plain">`. Selection is by extension first: Android hands a `.md` over as `application/octet-stream`.
- **One importer:** `components/new/NoteImporter.jsx`, mounted once in `Layout` inside `GeekToastProvider`. Header and the tab bar (where the New surfaces live) render outside that provider, so their toasts would be dropped; they call `openImportPicker()` instead, which clicks the importer's input synchronously inside the tap (a file picker needs the user's gesture).
- **Title and body** (`utils/importMarkdown.js#noteFromMarkdown`): the document's opening `# heading` (ATX or setext, after any YAML front matter, which is kept) is the title and is removed from the body so it isn't said twice; otherwise the filename without its extension. A file that is only a heading keeps it as the body (the gateway refuses an empty `content`). Titles cap at 500 characters (the gateway's). CRLF → LF; decoded as UTF-8 with the BOM dropped.
- **Limits:** a file over 1 MB is refused before it is read; a body over the gateway's 100 000 characters (`saveGuards.js`) is refused before it is sent; empty files are refused. Anything that isn't Markdown or text is skipped with a warning toast; failures toast with the file's name.
- **After:** one file dropped or picked opens its note; several stay put with "Imported N notes."
- **Checks:** `__tests__/utils/importMarkdown.test.js`, `components/new/NoteImporter.test.jsx`, `components/new/newSurfacesImport.test.jsx`, `pages/noteEditorImportDrop.test.jsx`; harness scenes `15a-import-picker` (the real file chooser), `15b-import-dropzone`, `15c-import-drop`.

## 10. Nested tags (Bear-style)

**Amended 2026-10-01 — the suite tag standard.** Tags are lowercase kebab-case segments (`work/geek-suite`),
from `@geeksuite/tags` (`DOCS/TAG_STANDARD.md`), the one package the gateway and this UI both use —
`utils/tagPath.js` and `utils/inlineTags.js` now import it (the duplicated normalizer, the inline-tag reader and
`utils/tagTree.js` were deleted). `#GeekSuite`, `geek suite`, `geek_suite` are all `geek-suite`; case folds, so a
case-only rename is a no-op. Chips normalize on commit (Enter/pick), not while typing; option matching ignores
hyphens (`geeks` finds `geek-suite`). The gateway reads legacy spellings tolerantly until the migration runs.
Where this section says "case-insensitively" or lists `_` as kept, read it through that rule.

Added 2026-09-30. A tag is a `/` path: `house/garage` is a tag of its own **and** sits under `house`, the way a Bear notebook holds notebooks. Nothing about the tree is stored; it is read off the strings, so the spelling rule (§3, `src/utils/tagPath.js` — a copy of the gateway's `tags.js`) is applied everywhere a tag is written. The gateway commit must be live before this UI: the list sends `notes(under:)` and the delete dialog reads `noteTagUsage`.

- **A tag's page** (`/tags/:tag`, `components/TagNotesList.jsx`) lists `notes(under: tag)` — the tag and everything beneath it (`house` shows `house`, `house/garage`, `house/kitchen`; never `houseboat`). Each row's meta line names the sub-tag the note sits in, relative to the page (`garage`, `garage/door`), first; the page's own tag is dropped from the row since the heading says it (`rowTagLabels`). Above the list: a breadcrumb (`All notes › house › garage`, 44px targets on a phone, the current tag an `h1`) and a row of the direct sub-tags as links with the tree's descendant-inclusive counts (same `GetNoteTagCounts` cache entry as the sidebar, so the numbers agree).
- **The tree** (`Sidebar.jsx` TagsPanel, the phone's Tags sheet): the row's name is the link to the tag's page — a parent opens its page, the chevron alone expands. The ⋯ button is always visible on a phone (`down('md')` and `(hover: none)`), since it is the only way to rename or delete there.
- **Rename or move** (`TagContextMenu.jsx`): one field, "Tag path"; helper text says sub-tags and notes come along and that `/` moves it. The button reads "Move" when the parent changes. A move into its own descendant (`house` → `house/garage`) is refused in the dialog before anything is sent (`renameProblem`), and a server refusal (e.g. a child would pass 100 characters) stays in the dialog. Renaming the tag being viewed (or an ancestor) moves the URL with it.
- **Delete** is a `GeekDialog mode="window"` (no `window.confirm`): "Removes #house and its 2 sub-tags from 7 notes. The notes stay.", counted by `noteTagUsage` when it opens. Deleting the tag being viewed goes back to `/notes`.
- **tagStore** mirrors the gateway: subtree rename (`swapPrefix`, merged, sorted), subtree delete, and the same into-own-descendant refusal.
- **Chips** (`TagSelector.jsx`): whatever is typed is normalized (`house / garage` → `house/garage`); options are full paths; `house/` lists `house/garage`, `house/kitchen` (prefix matches first; `filterTagOptions`).
- **Inline `#tags`** (`utils/inlineTags.js`), `markdown` notes only. On save the body's tags are MERGED into the chips — additive; deleting the text does not remove a tag, the chip does. Rule: `#` at the start or after whitespace or `(`, then a letter, then letters/digits/`_`/`-`/`/` (Unicode letters and marks); stops at anything else; trailing `/` dropped; normalized like a stored tag. Ignored: `# Heading` (hash + space), fenced and inline code, URLs and link targets (`https://x.com/#s`, `[a](#anchor)`, `<a href="#x">`, `[ref]: url`), a hash glued to a word (`C#`, `a#b`, `\#x`, `&#35;`), anything starting with a digit (`#1`, `#2nd`), hex colours (exactly 3/4/6/8 hex chars — so an all-hex word like `#cafe` or `#beef` is read as a colour; add it as a chip), tags over 100 characters, and anything past the 50-tag cap. Compared case-insensitively with the chips (`#work` does not add a second `Work`). Two session-only memories: a tag a save added from the body that has since grown into a longer one (`#hou` autosaved mid-word, now `#house`) is taken back off; and a chip removed by hand is not re-added from the body until the note is reopened. Known edge: `#Heading` with no space is a tag, since in CommonMark it is not a heading.
- **Rendered Markdown** (viewer and editor preview; not print or Compose) turns inline `#tags` into links to their page (`utils/remarkInlineTags.js`, the same token rule; router links, secondary ink, `a.ng-inline-tag`).
- **Checks:** `__tests__/utils/tagPath.test.js`, `utils/inlineTags.test.js`, `components/markdownInlineTags.test.jsx`, `components/TagNotesList.test.jsx`, `components/TagContextMenu.test.jsx`, `components/TagSelector.test.jsx`, `pages/noteEditorInlineTags.test.jsx`, `store/tagStore.test.js`; gateway `notegeekNestedTags.test.js`; harness scenes `16a-tag-parent-view`, `16b-tag-rename-dialog`, `16c-tag-delete-dialog` (fixture tags `house`, `house/garage`, `house/kitchen`).

## 11. Meaning-based search and Related notes (local embeddings)

Added 2026-09-30. **Privacy guarantee: note text goes only to the local embeddings container on this box
— never to aiGeek, OpenRouter or any cloud provider, not even as a fallback.** When the local service is
down, search is keyword-only and Related is empty; nothing else is asked.

- **The service:** since 2026-12-12 Ollama on Box at `http://192.168.1.81:11434`, set by `EMBEDDINGS_URL`
  in basegeek's `.env.production` (the default below is the old local container, now removed). Before that:
  `datageek_embeddings` (Ollama, `mxbai-embed-large`, 1024 dims, since 2026-10-01;
  `nomic-embed-text`, 768, before), on `datageek_network` at `http://datageek_embeddings:11434`, no
  host port (RUNBOOK §3). Knobs, both optional — the defaults are production's, since Watchtower
  deploys never pick up new env vars: `EMBEDDINGS_URL`, `EMBEDDINGS_MODEL`; `NOTEGEEK_INDEXER=off`
  stops the worker. Each model's width, task prefixes and score scale are one row of
  `EMBEDDING_MODELS` in `embeddings.js`: mxbai prefixes a query with `Represent this sentence for
  searching relevant passages: ` and a passage with nothing; nomic uses `search_query: ` /
  `search_document: `. `embeddings.js` adds them. Why mxbai: nomic squashed every score into
  0.50–0.73, so junk and true hits overlapped; mxbai separates them ("what pills do I take every
  day" → the meds note 0.720, the next 0.439). Its window is 512 tokens — a 350-word passage is
  about that; Ollama truncates the rest and the 40-word overlap carries it into the next passage.
- **Where the code is** (gateway, `apps/basegeek/packages/api/src/graphql/notegeek/`): `embeddings.js`
  (the only network call — a POST to `${EMBEDDINGS_URL}/api/embed`; ≤ 8 000 chars per request,
  ≤ 4 000 per input), `chunking.js` (note → passages), `indexer.js` (background worker), `semantic.js`
  (vector cache, hybrid fusion, related, status), `models/NoteChunk.js`.
- **Enforced and tested** (`src/__tests__/notegeekSemantic.test.js`): those modules may not import the
  AI stack or any provider client (the test reads their sources), only `embeddings.js` calls `fetch`,
  and every embed call a full index + search cycle makes is asserted to target `EMBEDDINGS_URL`.
- **What is embedded:** title + body in passages of ~250–350 words with a 40-word overlap, cut at
  paragraphs and headings; the title opens the first passage. markdown as written (the client writes only
  `markdown` and `handwritten` now, §24; the indexer still reads the old types, which only recently deleted notes can
  hold); a handwritten or photo note its title only
  (an untitled one is `skipped`); a locked or encrypted note its title only. At most 60 passages.
- **Stored:** `noteChunks` `{ userId, noteId, chunk, text, textHash, vector[1024], model, updatedAt }`,
  not on the Note (keeps list reads light). Bookkeeping on the Note (never in GraphQL):
  `embeddingState` (`stale` / `indexed` / `skipped` / `failed`; absent = stale), `embeddingHash`,
  `embeddingAttempts`, `embeddingRetryAt`, `embeddingError`. Indexer writes use `timestamps: false`,
  so indexing never moves a note in the Recent list.
- **Indexing is background work, never on a save:** Note middleware flips `embeddingState` to `stale`
  on any create or title/content write (tags and pins don't). Every 10 s a single-flight loop takes
  the stale note edited longest ago, but only once it has been **still for 30 s** (autosave bumps
  `updatedAt` every ~2 s while typing, so a note is embedded once, after you stop). Same passages
  as last time (sha256 of model + passages) → marked indexed with no embed call. Passages go one
  request each (≤ 2 500 chars), so a search query never waits behind more than ~2 s of CPU. An edit
  that lands mid-embed leaves the note stale and it goes round again. A tick stops after 25 s.
- **Backfill:** notes from before this have no state and are simply the oldest in the queue. A sweep
  at start-up (20 s after boot) and hourly deletes chunks of deleted notes and re-queues "indexed"
  notes with no chunks **of the current model**. `deleteNote` deletes its chunks at once (and the sweep
  removes any a soft-deleted note still has); `restoreNote` re-queues the note.
- **Changing the model** is a background re-index, not a migration: search, Related and
  `noteIndexStatus.chunks` read only chunks whose `model` is the current one; the start-up sweep
  re-queues every indexed note that has none (the passage hash includes the model, so nothing is
  skipped as "unchanged"); re-embedding a note replaces its rows by (note, chunk), so its old-model
  rows go with it, and the sweep deletes strays. Meanwhile search is keyword + whatever is already
  re-embedded, never a mix of two models, never an error — and claims no best match while any
  old-model chunk is left. Chef's library (34 notes, 96 passages) at ~3.5 s a passage ≈ 6–7 min. (Until 2026-11-15
  NoteGeek had no trash — delete was delete. **Reversed 2026-11-15, Chef approved decision D1** of
  `DOCS/NOTEGEEK_TODOGEEK_REVIEW_2026-11.md`: a deleted note goes to Recently deleted for 30 days with its
  history, see §17. Its passages are still dropped at delete and rebuilt on restore.) Measured 2026-09-30 against the live service on a busy box: the 14 harness fixture notes
  (14 passages) took 12.9 s; an 1 873-word note was 8 passages, ~16 s.
- **Failure handling:** connection error, timeout or 5xx → the whole loop pauses with doubling
  backoff (30 s → 15 min, shared with search), the note is not charged. A 400 → the note is charged:
  retry in 5 min × attempts, `failed` after 5. Logged via the basegeek pino logger
  (`module: notegeek-indexer`) with note ids only, never text.
- **Hybrid search** (`searchNotes(hybrid: true)`, ranking in `semantic.js` `rankHybrid`):
  - **Keyword weak-hit cut:** Mongo `$text` hits (≤ 100) under 40% of the top textScore are dropped
    (`KEYWORD_MIN_RATIO`; the top hit always stays). "What auth credentials do I have for
    GameGeek?" scored 2.23 / 1.84 / 0.50 / 0.50 / 0.50 — the 0.50s were one common word each.
  - **Vector hits:** cosine of the query against every passage of the current model, best passage
    per note (a note's score is its single best passage — never a sum, so long notes get no extra
    weight), kept if ≥ the model's `floor` **and** within its `gap` of the best hit, at most 20.
    mxbai: floor 0.55, gap 0.08 (nomic kept 0.55 / 0.06).
  - **Fusion:** weighted Reciprocal Rank Fusion, score = Σ w / (60 + rank), keyword w = 1.0, vector
    w = 0.8, ties to the keyword hit. Meaning-only hits are re-read through the same owner + `under`
    scope.
  - **Best match** (`bestMatch: true` on at most one row, always moved first): the vector #1 when it
    clearly wins, judged by its lead over the vector #2 (the raw runner-up, before the cut) — a lead
    ≥ 0.08 and a score ≥ 0.60 on meaning alone, or a lead ≥ 0.04 when it is also the top keyword
    hit. Never with no vectors (embeddings down, nothing indexed) and never mid-backfill. Everything
    else keeps its RRF order. "What pills do I take every day": the meds note has none of those
    words; the old ranking put it 17th of 17 (16 notes share "take" / "every" / "day"), the keyword
    cut alone 6th of 6 — the best match puts it first.
  - **Known limit:** the keyword cut is relative to the top hit, so when the top keyword hit is
    itself junk ("change a keyboard key": 20 notes say "key"/"change", the top at 1.97) the cut
    keeps 12 junk rows and drops the true note (0.51) from the keyword list — the vector list still
    finds it and the best match puts it first, but "Also related" stays noisy. A vector veto on
    keyword-only rows is the next lever, not shipped: it would cost exact-serial searches.
  - **Calibration** (live, Chef's library, 2026-10-01, mxbai): true hits 0.57–0.76, junk 0.38–0.56
    (long notes the usual 0.52–0.56 — the best of 12 passages is a high-water mark of noise),
    nonsense ≤ 0.50. Clear wins led by 0.098–0.324, near-ties by 0.024–0.050. The full table is in
    the header of `semantic.js`.
  - The query embedding waits at most 5 s, is cached (200 queries, per model), and is skipped
    outright while the service is marked down.
- **Related notes** (`relatedNotes`): the centroid of the note's passages against every other note's
  best passage, ≥ the model's `relatedMin` (mxbai 0.70: same-topic pairs scored 0.70–0.90, unrelated
  ones up to 0.69; nomic 0.65), top 5 (max 20), excluding itself; survivors re-read from `Note` by owner,
  which drops deleted notes.
- **Scale ceiling:** brute-force cosine in Node over the user's passages, cached in memory per user
  as Float32Arrays (10 min TTL, 32 users, invalidated by every index write and delete). ~2 000 notes ×
  3 passages × 1024 floats ≈ 25 MB and ~5 ms a query. Past ~50 000 passages per user (≈150 MB, ~100 ms) move to a
  real ANN index (pgvector next door, or Mongo vector search).
- **Check it:** `noteIndexStatus` (owner-scoped counts + `serviceAvailable` / `lastError`). From the
  host: `docker exec basegeek node -e "fetch('http://datageek_embeddings:11434/api/embed',{method:'POST',body:JSON.stringify({model:'mxbai-embed-large',input:['hi']})}).then(r=>r.json()).then(j=>console.log(j.embeddings[0].length))"` → `1024`.
- **UI (2026-09-30; needs the gateway above live first — the bundle sends `hybrid` and selects
  `matchedBy` / `why` / `relatedNotes`, which an older gateway rejects):**
  - Search (`components/SearchResults.jsx`) always asks for `hybrid: true` (`services/api.js`).
    Results update as you type (300 ms debounce into `?q=`); while a newer search is in flight the
    previous results STAY on screen with a small spinner — skeletons only when there is nothing yet.
    The count line says how many are by meaning: "3 results · 2 similar".
  - **Best match (2026-10-01; needs the 2026-10-01 gateway first — the bundle selects `bestMatch`):**
    when a row has `bestMatch`, it is pulled out into its own region headed **"Best match"** (an h2
    on a pass of highlighter — `hl` fill, `onHl` ink), on the writing sheet with a 4px highlighter
    rule down its left edge, showing the passage that matched (`why`, even for a keyword/both hit,
    words still marked) at up to four lines in body ink (`NoteRow prominent`). The rest follow
    under a quieter h2 **"Also related"** (`data-search-best` / `data-search-also`). The count line
    still counts every row. No best match → the plain list, no headings, exactly as before.
  - A meaning-only row (`NoteRow`, `matchedBy === 'meaning'`) shows the passage that matched (`why`)
    instead of the note's opening, highlights nothing, and carries a quiet italic **"similar"** in its
    meta line (`data-match="meaning"`; its title says it may not contain your words). Keyword and
    both rows highlight each query word of 3+ letters (`utils/highlightTerms.js`, a few stop words
    skipped) — before this a multi-word query marked nothing, since only the whole phrase was sought.
  - **Related notes** (`components/notes/RelatedNotes.jsx`, mounted by `NoteFooter.jsx`, list markup
    in `NoteSection.jsx`) at the foot of the read-only viewer and of the editor (page types only — a
    canvas has nowhere to put it; `NoteShell`'s `footer` prop). Five rows: type glyph, title, one line
    of the closest passage; 44px rows; heading "Related notes" + "similar in meaning". Its own
    `cache-and-network` query: renders nothing while loading, on error, or when empty, so it never
    blocks or shifts the note. Not printed.
  - **Checks:** `__tests__/components/notes/hybridSearch.test.jsx`,
    `__tests__/components/notes/searchBestMatch.test.jsx`, `__tests__/services/api.test.js`;
    harness `14h-search-hybrid` (types "fix the garage"; every search asked for hybrid, two "similar"
    rows with no marks, the keyword row marked), `14i-search-best-match` (the block first, one note
    in it, two under "Also related", 44px row), `14j-search-near-tie` (no block, no headings),
    `17a-related-viewer`, `17b-related-editor`. Gateway: `src/__tests__/notegeekSemantic.test.js`
    (model table, mixed-model chunks ignored, re-embed on model change, mid-backfill, keyword cut,
    best match on a clear win and not on a near-tie, long notes not weighted).

## 12. [[Links]] and backlinks

Added 2026-09-30 (gateway: `apps/basegeek/packages/api/src/graphql/notegeek/links.js`).

- **Syntax:** `[[Note title]]` and `[[Note title|shown text]]` in Typed (**markdown**) notes.
  Matched case-insensitively (whitespace collapsed) against the owner's own titles. Fenced code, inline
  code and `<pre>`/`<code>` are skipped (`if [[ -f x ]]` in a script is not a link). An in-app link
  `[text](/notes/<id>)` / `<a href="/notes/<id>">` —
  counts too, already resolved by id. Max 200 links a note; titles cut at 500 characters.
- **Stored:** `Note.links: [{ key, title, noteId }]`, recomputed on every write of the body or type
  (createNote, updateNote, restoreNoteVersion). `key` = lowercased title, or `id:<hex>` for an id link;
  `noteId` = the target, or null while no note has that title. Indexed `{userId, links.noteId}` and
  `{userId, links.key}`. Notes written before this have no links until their next save.
- **Resolution choices:**
  - A link keeps the note it already pointed at (same key, note still exists); otherwise it resolves by
    title, the **oldest** note first if two share one; otherwise it is stored unresolved.
  - Creating a note, or retitling one, resolves every unresolved link to that title (one `updateMany`,
    `timestamps: false`, so linking notes don't jump in Recent).
  - **Renaming a target does not rewrite anyone's text.** `[[Old title]]` keeps pointing at the renamed
    note, by id, for as long as that text stays, and the UI renders it as a link to the note. Rewriting
    other notes' bodies would be a silent edit to notes you aren't looking at (history entries, new
    `updatedAt`, re-embeds) for a cosmetic gain. Retype it as `[[New title]]` whenever you like.
  - Deleting a note: id links to it are removed; `[[title]]` links go back to unresolved, then resolve
    to another note with that title if one exists.
  - An id link to a note that isn't yours (or doesn't exist) is dropped.
- **Cost:** nothing unless the body contains `[[` or `/notes/`; then one projected title lookup (with a
  case-insensitive collation), plus one `updateMany` when a title changes. A save without links makes
  no link queries (tested).
- **Checks:** `src/__tests__/notegeekLinks.test.js` (18 tests, all red-checked).
- **UI (2026-09-30; needs the gateway above live first — it selects `note.links`, `backlinks` and
  `noteTitles`):**
  - **Typing `[[`** in the Markdown editor (`MarkdownEditor.jsx`; the body is a plain MUI textarea)
    opens a title picker (`editors/WikiLinkPicker.jsx`, options from `hooks/useTitleOptions.js`):
    titles containing what you typed, prefix matches first, up to 6, plus a last "New note “…”" row
    when nothing is called exactly that. **Phone:** docked full-width just above the formatting
    toolbar (which is docked above the keyboard), 44px rows. **Desktop:** floats under the caret (above it when the caret is within 240px of the window bottom)
    (`utils/caretPosition.js`, a mirror-div measurement). **Keys:** ↑ ↓ move, Enter or Tab inserts,
    Esc closes it for that `[[` (it reopens at the next one); the caret never leaves the textarea,
    which carries `aria-autocomplete="list"`, `aria-controls` and `aria-activedescendant` on the
    `role="listbox"`. A tap chooses (rows swallow `mousedown`, so the keyboard stays up). Inserting
    replaces `[[query` with `[[Title]]`, swallowing a `]]` already typed after the caret; a title the
    syntax can't carry (`[`, `]`, `|`) is inserted as an id link `[Title](/notes/<id>)` instead.
    The rows are always narrowed client-side to what is typed right now, because the request lags the
    keyboard by a 120 ms debounce: Enter inside that window once chose from the previous query's list
    (harness 18b found it). A leftover rich-text note (only in recently deleted notes now) is opened as a Typed note,
    so it has the picker; the gateway still resolves its `[[…]]` as a backlink.
  - **Rendered `[[links]]`** (viewer and editor preview; `utils/remarkWikiLinks.js`, resolution map
    from the small `NoteLinks` query in `hooks/useNoteLinks.js`, handed down by `WikiLinkContext`; the
    editor refetches it after every save, since links resolve on save): resolved → an ink link with a
    1px underline to `/notes/<id>` (`a.ng-wikilink`), showing the alias if there is one; unresolved →
    quieter secondary ink with a dashed underline (`a.ng-wikilink-missing`), titled "Create …",
    leading to `/notes/new?title=…`, which opens a new Markdown note with the title filled in and
    saves nothing until you write. `/notes/…` links go through the router (no PWA reload). Code is
    never linkified. Print and Compose show `[[…]]` as typed.
  - **"Linked from"** (`components/notes/LinkedFrom.jsx`) sits in `NoteFooter` ABOVE "Related notes"
    (explicit links first): a link glyph before the heading, no hint, each row the linking note's title
    and the sentence around the link with the link text in bold. Hidden while loading, on error and
    when nothing links here.
  - **Checks:** `__tests__/components/wikiLinks.test.jsx` (18, red-checked); harness `18a-link-picker`,
    `18b-link-inserted`, `18c-links-viewer` (resolved/unresolved hrefs, alias text, Linked from above
    Related), `18d-link-create` (unresolved → `/notes/new?title=` with the title filled, nothing saved).

## 13. Fold in new info

Added 2026-10-01 (gateway: `apps/basegeek/packages/api/src/graphql/notegeek/foldin.js`; tests
`src/__tests__/notegeekFoldIn.test.js`). "I have a note about spiders and found a new kind of spider — put it in."

**The safety rule: the AI never writes the note.** It returns a short list of small ANCHORED operations; the
gateway checks each anchor against the note as it is now, drops (and reports) what does not match, and applies
the rest as deterministic character splices. Everything no operation touched is byte-identical afterwards.

**Why this is not Tidy.** Tidy (removed 2026-09-22) gave the model a whole note and wrote back what came out; on
2026-09-21 that truncated a long note to ~63% with nothing to restore from. Compose answered that by never
overwriting (it makes a NEW note). Fold-in has to change the existing note, so instead the model is never allowed
to produce the note's text: it can only name a place and what to add there.

- **The operations** (each with a one-line `why`):
  - `insert_after_heading { heading, markdown }` — right under the heading, before its text.
  - `insert_under_section_end { heading, markdown }` — at the end of the section's OWN text, before its first
    sub-heading (a new sub-section is `new_section`).
  - `append_to_list { anchor, items }` — after the anchor item's last sibling (and that sibling's children), in the
    anchor's style: same indent and bullet, ordered lists continue their numbering, checkbox lists get `[ ]`.
  - `add_table_row { tableHeaderRow, cells }` — after the table's last row; `|` in a cell is escaped, a short row is
    padded, more cells than columns drops the op.
  - `replace_text { find, replace, reason }` — **the only op that removes text.** `find` must occur EXACTLY ONCE,
    verbatim (never loosely matched), outside any code fence.
  - `new_section { afterHeading|null, heading, level, markdown }` — after the whole section of `afterHeading`
    (null = the end); refused if that heading already exists ("add under it instead").
- **Anchoring rule:** exact text (after stripping `## `, `- [ ] `, `1. ` from both sides) first — one match wins,
  two or more is ambiguous; otherwise case-folded, whitespace-collapsed, trailing `:`/`.` ignored — one match
  wins, two or more is ambiguous; otherwise not found. Never prefix or "closest". Setext headings are not anchors.
- **Never inside code:** no anchor is recognised in a fence, no insertion lands in one (or past an unclosed one),
  `replace_text` may not touch one, and inserted markdown with an unbalanced fence is dropped.
- **Overlap:** two removals may not intersect; an insertion may not land strictly inside a removal. Several
  insertions at one point apply in order. The later op of a clash is dropped.
- **Nothing silently lost:** every proposed op is either applied or listed in `stats.dropped` with a reason
  (`anchor_not_found`, `ambiguous_anchor`, `text_not_found`, `ambiguous_text`, `overlap`, `inside_code_fence`,
  `unbalanced_fence`, `duplicate_heading`, `too_many_cells`, `malformed`, `too_many` past 30, `empty`,
  `no_change`), and a dropped op's content is moved to `unplaced`, next to what the model itself could not place.
  A failed call (cap, unavailable, unparseable) is `stats.failed: true`, never an empty "nothing to add".
- **Which notes:** Markdown. A "plain text" note in NoteGeek is a Markdown note without headings (imports become
  Typed notes, §9) — it gets list/table/replace/new-section-at-end. **Only handwritten notes are refused** from the
  client's point of view (the client writes just Typed and Handwritten now, §24). The gateway still refuses an old
  rich-text note (it has no Markdown→HTML renderer, so an insert would be model-written HTML in a stored note) and
  code and mind map notes; only recently deleted notes can still be one of those. Locked/encrypted notes are never sent
  to a model.
- **Long notes:** up to 14 000 characters the note goes whole. Past that: an OUTLINE (every heading, each
  section's first line, table header rows, each list's first/last item; ≤ 6 000 chars) plus the full text of the
  sections sharing the most words with the new info (heading words ×3), ≤ 14 000 chars. Anchors are still checked
  against the full note. Not the local embeddings: §11's index is per passage, not per section, and keeping this
  module off the embeddings client keeps §11's no-cloud boundary trivially true. Logged: counts only (strategy,
  chars sent, sections sent/total, proposed/valid, drop reasons, model) — never text.
- **Model:** `need: 'prose+structured:deep'` (JSON that must parse, prose judgement, time to think); NoteGeek is
  paid-first, so OpenRouter `openai/gpt-4.1-mini` answers (live 2026-10-01: ~3 s, ~$0.0007 a preview). 60
  previews per user per UTC day, 30 s timeout, 3 000 output tokens. New info is refused past 12 000 characters
  ("use Compose"), never cut.
- **Apply:** the client sends back the ops it accepted (a subset is fine); the gateway re-plans them against the
  CURRENT note. All or nothing. If `updatedAt` moved since `baseUpdatedAt` and any anchor broke → `CONFLICT`
  ("Propose again"); if every anchor still holds it applies. It snapshots a version **before** writing and refuses
  if the snapshot fails (Undo is the promise), writes with the `updateNote` helpers (ceiling, sanitizer, links; the
  Note middleware queues re-indexing) conditional on `updatedAt`, and if that loses a race it deletes the
  snapshot and returns `CONFLICT`. Inline `#tags` are merged into chips by the client, as on any save.
- **Live smoke (2026-10-01, a 4-section spiders note + "found a brown widow… correction: the black widow's
  hourglass is red… zebra jumper on the mailbox, 5 mm"):** first run, the model "corrected" the zebra jumper's row
  with the new sighting — so the prompt now says a new sighting/measurement is an ADDITION and `replace_text` is
  only for explicit corrections; second run: list item for the brown widow, `replace_text` orange→red, a new table
  row for the sighting, 0 dropped. gpt-4.1-mini puts a replace's explanation in `reason`, so `why` falls back to it.
- **UI (2026-10-01; needs the gateway above live first — the bundle sends `foldInPreview` / `foldInApply`):**
  - **Entry points:** "Fold in new info" in the editor's ⋯ menu (a saved Typed note only — an unsaved draft or
    a handwritten note gets no item); the same item in the read-only viewer's ⋯ menu (Markdown, unlocked; a bare merge glyph until 2026-11-29);
    **Share → NoteGeek** (`pages/ShareTarget.jsx`) now lands on a choice — "Save as a new note" (one tap; it used
    to create the note on arrival, which made "add this to my spiders note" impossible without a duplicate) or
    "Add to an existing note"; and on Home, a "Fold into an existing note" button beside Save while a capture is
    typed.
  - **Picking the note** (`components/foldin/FoldTargetPicker.jsx`): the shared/captured text's first 300
    characters go through `searchNotes(hybrid: true)` (keyword + local embeddings, §11 — nothing leaves the box
    for this); the best Markdown, unlocked hit is offered as **"Looks like it belongs in: Spiders"**, up to three
    more below, then a "Find a note" title search (`noteTitles`). Handwritten notes are never offered.
  - **The sheet** (`components/foldin/FoldInSheet.jsx`, a `GeekSheet`: full height on a phone, a dialog from `md`):
    a "New info" box (prefilled from a share or capture; over 12 000 characters disables Propose and says to use
    Compose) → "Propose changes" (a status line with elapsed seconds; the editor first SAVES any pending edit, and
    refuses to propose if it can't, so the gateway proposes against what is on screen) → the proposal: the
    model's one-line summary; "N suggestions didn't match the note and were left out" when the gateway dropped
    any; one card per change in NOTE ORDER — where it lands ("List under \"## Widow spiders\""), what it does
    and the model's why, a checkbox (on by default, `Include: <where>`), and a preview: inserted Markdown
    rendered on a pass of highlighter (`hlSoft` fill, `hl` edge, ink on it — Graphite's rule), a table row under
    its header, a correction as the old text struck through above the new; a dashed "Couldn't find a place for:"
    card with a Copy button per item; the model's id in small mono. "Apply N changes" counts the ticked cards.
  - **"Preview the whole note"** (a switch above the cards): the note's source, monospaced, with every ticked
    change in place — additions highlighted (`<ins>`), removals struck (`<del>`). Offered only when a fresh read
    of the note still has the `updatedAt` the proposal was made against, since its offsets are the gateway's.
    Blank-line padding there is approximate; the gateway's apply is exact.
  - **After Apply:** the gateway's note goes on screen clean (editor) or into Apollo's cache (viewer, share →
    opens `/notes/<id>`); inline `#tags` in the result are merged into the chips with one tags-only
    `updateNote` (no version — tags are not a meaningful change); a 10 s toast "Folded in N changes." with
    **Undo** → `restoreNoteVersion(versionId)` (which itself snapshots, so Undo is undoable from History,
    where the entry reads "Fold-in"). A `CONFLICT` keeps the sheet open with "Propose again".
  - **Phone:** the sheet's bottom edge rides `useKeyboardInset()` (Chrome on Android shrinks only the visual
    viewport, so a `bottom: 0` sheet hid its own actions behind the keyboard); every control 44px.
  - **Checks:** `__tests__/components/foldin/foldInSheet.test.jsx`, `__tests__/utils/foldIn.test.js`,
    `__tests__/pages/noteEditorFoldIn.test.jsx`, `__tests__/pages/shareTarget.test.jsx` (all red-checked); harness
    `19a-foldin-input`, `19b-foldin-proposal`, `19c-foldin-whole`, `19d-share-existing`,
    `19e-share-foldin-applied` (fixtures: the live smoke's note and proposal, `NOTE_SPIDERS` / `FOLD_IN_PROPOSAL`).

## 14. Archive

Spec: `DOCS/COMPOSE_MANY_AND_ARCHIVE_SPEC.md` §3. Gateway facts:

- **Fields:** `Note.archived` (Boolean, default false) and `Note.archivedAt` (Date|null); index
  `{ userId: 1, archived: 1 }`. GraphQL: `Note.archived: Boolean!` (resolves `false` for a legacy doc with no
  field) and `Note.archivedAt: String` (ISO 8601).
- **The filter rule:** every read that lists, counts or finds notes spreads `active()` from `models/Note.js`
  = `{ archived: { $ne: true } }` — never `archived: false`, because existing notes have no field (no migration).
  A function, not a constant: mongoose casts filters in place. **A new read site must get it or say why not.**
- **Filtered:** `notes` (incl. tag/prefix/under), `noteTags`, `noteTagUsage` (count and sub-tags), `searchNotes`
  (keyword rows and the meaning-only re-read), `noteTitles`, `backlinks`, glance
  `recentNotes` + `glanceSearch`, `suiteTags` / `taggedAcross` (the notegeek scope), legacy REST
  `GET /api/notes` and `/api/notes/tags`. Meaning search (`vectorSearchRanked`) and `relatedNotes` drop archived
  ids **before ranking** (`semantic.js#archivedNoteIds`, read fresh per query) so they can't move the cut or the
  best-match margins; an archived note opened directly still gets its own Related list.
- **Deliberately not filtered:** direct-by-id reads (`note`, `updateNote`, `restoreNoteVersion`, fold-in,
  `composeNotes`), `renameTag` / `deleteTag` (spec A4 — a restore never brings back a renamed tag), the
  tag-spelling lookups inside `notes`/`searchNotes` (a superset of spellings narrows nothing wrongly), the
  indexer (keeps embedding archived notes, so restore is instant), `noteIndexStatus` (it reports the indexer's
  work, which includes them), and link maintenance.
- **Links:** a `[[link]]` to an archived note still resolves. When an archived and an active note share a title
  the active one wins — title lookups sort `{ archived: 1, createdAt: 1 }`, and a kept resolution pointing at an
  archived note gives way to an active note with that title on the next save.
- **Mutations:** `archiveNotes(ids)` / `restoreNotes(ids)` → `ArchiveResult { ids, count }` (the ids actually
  changed). 1–100 ids (zod); owner-scoped; malformed, foreign, missing or already-in-state ids are ignored, not
  errors. One `updateMany` with `timestamps: false`: no `updatedAt` change, no version, no re-embed, `pinned`
  untouched. Restore sets `archived: false, archivedAt: null`. Editing an archived note does not restore it.
- **Query:** `archivedNotes(limit, offset)` — newest `archivedAt` first; limit default 50, max 200.
- **Checks:** `src/__tests__/notegeekArchive.test.js` (one test per read site) and the `archived notes` block in
  `notegeekSemantic.test.js`; every filter revert-checked red.
- **2026-11-15:** `active()` also excludes soft-deleted notes (`deletedAt: null`), and the archived-only reads
  (`archivedNotes`, `noteTagUsage.archived`) spread `notDeleted()`. The legacy REST `/api/notes` route is gone.

## 15. Compose from several notes

Spec: `DOCS/COMPOSE_MANY_AND_ARCHIVE_SPEC.md` §4. Gateway facts:

- **Mutation:** `composeNotes(noteIds: [ID!]!): ComposedNotes!` — 2–20 ids (zod), writes nothing.
  `ComposedNotes` = `ComposedNote`'s `markdown`, `stats`, `provenance` + `sources { used: [ID!]!,
  skipped: [ComposeSourceSkip { id, title, reason }] }`.
- **Same pipeline:** `compose.js#composeNotes` assembles the pile and calls `composeNote` — same size refusal
  (`MAX_COMPOSE_CHARS`, `content_too_long`, total in `stats.inputChars`), map-reduce, degenerate check, feature
  `compose_note`, `COMPOSE_DAILY_CAP`, `need: 'prose:deep'`. The only addition is `framing`, appended to the
  single / map / reduce system prompts on this path (`composeManyFraming(n)`; the MAP step also gets
  `COMPOSE_MANY_MAP_EXTRA` so it keeps the `Written` dates its own rules call noise). Single-note
  `composeNote` passes none — its prompts are byte-identical.
- **Input shape:** per note `# <title or "Untitled">` + `Written <YYYY-MM-DD>` (the caller's
  `profile.timezone`, default America/Chicago) + blank line + body; joined by `\n\n---\n\n`. Oldest `createdAt`
  first. Duplicate ids count once.
- **Sources:** owner-scoped load by id (archived notes are composable). Bodies: `markdown` as-is; the gateway still
  unwraps an old `code` note's `{ code }` JSON form and strips an old `text` or legacy null-type note's HTML with jsdom's
  `DOMParser` (`htmlToPlainText`, paragraph breaks kept, a literal `<` survives), but only recently deleted notes
  can be those now (§24). **Skip reasons:** `locked` (locked or
  encrypted, never sent), `unsupported_type` (handwritten; an old mindmap), `empty` (nothing after stripping),
  `not_found` (missing, malformed or another user's — title null). Fewer than 2 usable →
  `provenance.reason: 'not_enough_sources'`, `stats.strategy: 'refused'`, no model call.
- **Logging:** one `[notegeek] compose-many` line of counts (requested/used/skipped/chars/chunks) — never text or
  titles.
- **Checks:** `src/__tests__/notegeekComposeNotes.test.js` (revert-checked red per rule); the single-note
  `notegeekComposeNote.test.js` is unchanged and green.

## 16. Select mode, Compose-many and Archive — UI

*Select mode is no longer on Home (2026-11-25, §24); it remains on Notes, a tag page, search and Archived.*

Spec: `DOCS/COMPOSE_MANY_AND_ARCHIVE_SPEC.md` §5 (U1–U9). Needs §14/§15's gateway live first — the bundle sends
`archiveNotes` / `restoreNotes` / `archivedNotes` / `composeNotes` and reads `Note.archived`.

- **Select mode** — one hook, `hooks/useNoteSelection.js`, used by All notes and a tag page
  (both `NoteList`), search (`SearchResults`) and Archived. It holds the selected NOTES (types, titles, `createdAt`),
  not just ids; `resetKey` drops it when the same component shows a different list (another tag, a new query); Esc
  exits unless a dialog took the key. Enter by **long-press** (`hooks/useLongPress.js`: 500 ms, a 10 px move cancels,
  the click that ends the press is swallowed so the row doesn't open, Android's link callout suppressed for touch) or
  the header's **Select** (`components/select/SelectControl.jsx`). Selecting: a sticky "N selected · Cancel" header
  (count is a polite live region). Rows (`NoteRow` `selectMode`) become `role="checkbox"` buttons with a 44 px box in
  front and a highlighter-soft wash when ticked (everything on it in ink — secondary ink is too faint on it at night).
  Landmine: a long press turns the row into a checkbox MID-gesture, so the hook stays attached in select mode to
  swallow the click that lands on the new element (and a hold in select mode toggles, like a tap).
- **The action bar** (`components/select/SelectionBar.jsx`): fixed, just above the tab bar (`useGeekShell().bottomInset`)
  on a phone, right of the sidebar on desktop; leaves a spacer under the list. **Archive** (≥ 1) and **Compose N notes**
  (≥ 2 selected AND ≥ 2 it can read, ≤ 20); "1 will be skipped" counts handwritten and locked/encrypted notes
  from the selection (`composeSkipReason`; the list query carries no `isLocked`, so only search/Archived rows can say
  locked — the gateway's `sources.skipped` is the final word). Archived view: **Restore** only. It mounts its Apollo
  hooks only while selecting (Home's tests render without a client). A failed archive/restore keeps the selection.
- **Compose-many** (`components/select/ComposeManyFlow.jsx` over the existing `ComposeDialog`): ids sent oldest first;
  the dialog's many-notes mode (`sourceCount`) shows "Composing 4 notes… 12s", the draft, the notes left out
  ("2 notes left out: Garden plan (locked), Handwritten 4 (handwritten)" — `utils/composeMany.js#skipSummary`), the
  chunksFailed / truncated warnings, and **Save as a new note** only. Refusals (`not_enough_sources`,
  `content_too_long` with the total, degenerate, empty) and errors say so with **Back to selection** — the selection
  survives. Save → one `createNote` (title = the draft's first `#` heading, kept in the body, else "Composed note";
  `tags: []`; markdown). Then, only after a successful save and only if `sources.used` is non-empty, the dialog becomes
  "Saved. Archive the N source notes?" — **Archive them** archives `sources.used` ONLY (never a skipped note) →
  toast "Archived N notes" with **Undo** (`restoreNotes`); **Keep them** archives nothing. Either opens the new note.
  Without `sourceCount`/`offer`/`skippedSummary`/`saving` the dialog is exactly the single-note one.
- **Archive anywhere:** `hooks/useArchiveNotes.jsx` owns both mutations, their cache update and toasts (Undo calls
  through a ref, so it works after the archiving component unmounts). Editor ⋯ menu: "Archive" / "Restore from
  archive" (saved notes); viewer: the same item in its ⋯ menu (an icon button until 2026-11-29). A note opened directly while archived
  shows `components/notes/ArchivedBanner.jsx` ("Archived Oct 8, 2026 · Restore"; in the editor's `belowMeta`, above
  the viewer's sheet). Archived state comes from its own small query `NOTE_ARCHIVE_STATE` (`hooks/useNoteArchiveState.js`)
  so `GET_NOTE_BY_ID` and its many mocks are untouched. Editing an archived note does not restore it.
- **Archived view:** `/archived` (`pages/ArchivedNotes.jsx`, `archivedNotes(limit: 200)`, rows dated by `archivedAt`),
  titled "Archived"; empty state explains archive. Reached from an "Archived" row under "All notes" in `TagsPanel`
  — the desktop sidebar, and on a phone the Notes page's Tags sheet; not a tab (the tab bar highlights Notes).
- **Cache (U8):** `onNotesArchived(archived)` in `graphql/cacheUpdates.js` writes `archived`/`archivedAt` onto each
  changed `Note:<id>` (the banner flips with no refetch) and evicts `notes` (lists + sidebar tag counts), `noteTags`,
  `noteTagUsage`, `searchNotes`, `archivedNotes`, `noteTitles`, `backlinks`, `relatedNotes`. Home and search read the
  zustand store, so `noteStore.dropNotes(ids)` removes archived rows at once and `refreshLists()` re-reads Home's list
  and the last search after a restore.
- **Tag rename / delete say what they reach (spec A8):** `NOTE_TAG_USAGE` selects `archived`; `utils/tagPath.js`
  `notesTouched` → "4 notes (and 2 archived)", parenthesis omitted at 0. The delete dialog reads "Removes #house
  and its 2 sub-tags from 4 notes (and 2 archived). The notes stay."; the rename dialog now loads the same count and
  reads "Changes #house and its 2 sub-tags on 4 notes (and 2 archived)." (`renameSummary`, shown once counted).
  Tests in `__tests__/components/TagContextMenu.test.jsx` (red-checked); harness 16b/16c assert the sentences
  (fixture `house` has one archived note).
- **Compose-many dialog a11y:** in many-notes mode the scrolling `DialogContent` is a focusable `region`
  ("Composed document") — axe `scrollable-region-focusable` on 20b. The single-note dialog was left byte-identical
  and has the same latent issue (no scene shows its draft).
- **Contract check:** the five documents in `graphql/archive.js` were validated against main's shared + notegeek
  typeDefs (graphql `validate`) on 2026-10-08.
- **Checks:** `__tests__/components/select/selectMode.test.jsx` (long-press, tap, scroll-cancel, Select/Cancel/Esc,
  bar enablement and skip count, archive + Undo, failed archive keeps the selection),
  `components/select/composeMany.test.jsx` (oldest-first, title, no tags, offer = `sources.used` only, Keep, failed
  save, chunksFailed/truncated/skipped wording, refusals keep the selection), `components/notes/archivedViewer.test.jsx`
  (banner + Restore, Archive → banner, real normalized cache), `pages/archivedNotes.test.jsx`,
  `pages/noteEditorArchive.test.jsx`, `graphql/archiveCache.test.js`, `utils/composeMany.test.js` — every behaviour
  revert-checked red; single-note Compose's tests unchanged and green. Harness `20a-select-mode`,
  `20b-compose-many-draft`, `20c-compose-many-offer`, `20d-compose-many-archived` (only the used ids archived, toast
  with Undo), `20e-archived-view` (reached via the Tags panel, Restore-only bar), `20f-archived-banner`.

## 17. Save safety, history, Recently deleted, lists and search (gateway, 2026-11-15)

From `DOCS/NOTEGEEK_TODOGEEK_REVIEW_2026-11.md` (Tier 1 + Tier 5, gateway half). Code in
`apps/basegeek/packages/api/src/graphql/notegeek/`. **Deploy the gateway first** (every change is additive),
confirm it live, then NoteGeek.

- **Write conflicts (C3):** `updateNote(..., baseUpdatedAt)` — the note's `updatedAt` the edit was made
  against. If it changed since, nothing is written and the error is `extensions.code: 'CONFLICT'` with
  `extensions.serverNote { id title content tags type updatedAt }` (HTTP 200, like other resolver errors). The
  write itself filters on `updatedAt`, so it is atomic, not read-then-write. Omitted = last write wins (old tabs).
- **Recently deleted (C4, D1 — reverses §11's "no trash"):** `deleteNote` sets `deletedAt` (`timestamps:
  false`, no version), drops the note's passages, detaches links to it; history is kept. Every list, count,
  search, link resolution, Related, `noteIndexStatus`, glance and suite-tags read excludes it (`active()`).
  `note(id)` still opens it (client shows `deletedAt`). `restoreNote(id)` clears it and re-queues indexing and
  links; `deletedNotes(limit)` lists newest first; `purgeNote(id)` hard-deletes one already-deleted note with
  versions and passages. Notes deleted over 30 days ago are purged lazily on `deletedNotes` and on `deleteNote`.
- **History (1.5, `versions.js`):** edits are coalesced — a version at a note's first edit, at the start of a
  session (the note was still for 10 min), then at most one per 10 min of continuous editing. Retention: all of
  the last 24 h, newest per UTC day for 30 days, newest per week after; capped at 100 versions and 50 MB of
  content per note. The snapshot before a large shrink (content to under half, notes ≥ 200 chars) is
  `keep: true` and never pruned (at most 20 per note). compose / restore / fold_in always snapshot.
- **Photo note text (C6):** `createNote(..., transcriptText)` (sketches only) stores the reviewed reading as the
  transcript's corrections in the same write. `updateNote(..., transcriptText)` does the same for the saved content.
- **Sent journal lines (C5):** `recordSketchTasksSent(noteId, keys, texts)` uses `$addToSet`; optional `texts`
  are kept as `SketchTranscriptState.sentTaskTexts` for loose "probably already sent" matching. Newest 500 each.
- **Transcription state:** a `processing` claim older than 2 min (a gateway restart mid-read) no longer throws
  away a Convert reading. Outages (`AI_UNAVAILABLE`) and `AI_CAP` days back off but never count toward the six
  attempts that mark a sketch `failed`. The content hash is remembered on the note (`sketchHash`, valid for the
  content's length + `updatedAt`) — computed once per saved drawing on first read, never on autosave (measured:
  ~0.4 s for a 6 MB snapshot each time it used to be recomputed; the hash function is also ~30–45% faster with
  identical output). The image of `autoTranscribeSketch` is validated only when the note will actually be read;
  the upload itself can only be avoided by the client: **check `sketchTranscript(noteId).status` first — `off`
  (photo/locked), `searchable`, `failed`, `retry` (before `retryAt`) and `transcribing` mean "don't export".**
- **Search text without stale words:** an autosave never re-derives a sketch's search text from a transcript it
  read earlier (that wrote old readings back). Erasing everything on a sketch clears its search text at once;
  corrections stop being searchable once a newer reading of different content lands. The indexer marks a note
  indexed only if its `embeddingTicket` (renewed whenever it is queued) is unchanged, so a transcript arriving
  mid-embed is never marked indexed against the old text.
- **Lists (5.1, 5.2, 5.6):** `Note.preview` — ~200 chars of the note's words, no markup (a sketch's from its
  transcript; null for locked/encrypted). List queries (`notes`, `notesPage`, `archivedNotes`, `deletedNotes`,
  `note`, and `updateNote`'s answer) read lean and leave `content` out unless it is selected. New query
  `notesPage(tag, prefix, under, type, sort, first, after) → { notes nextCursor hasMore }`: keyset paging on
  date sorts, offset under an opaque cursor for title sorts (case-insensitive); sorts `updatedAt_desc` (default),
  `updatedAt_asc`, `createdAt_desc`, `createdAt_asc`, `title_asc`, `title_desc`. Index
  `{ userId, pinned: -1, updatedAt: -1, _id: -1 }`. `notes` keeps its old arguments.
- **Word search (5.3–5.5, 5.10):** `wordText` holds words, not markup: Markdown without syntax, a handwritten note's transcript (the gateway still
  strips old rich text, code and mind-map notes the same way, but only recently deleted ones can be those, §24); encrypted notes none
  (`noteDerived.js`, `DERIVED_VERSION` 2; older notes are re-derived at start-up). Text index weights
  `{ title: 10, tags: 5, wordText: 1 }`. Hybrid search fuses a third list — titles with a word starting with the
  query ("gar" → Garage door) — at weight 0.9. Snippets are plain text around the first word that STARTS with a
  query term (never "Sun**day**"), sketches show their transcript, never JSON. Queries are cut to 500 chars.
- **Changing the text index (weights or fields) is a drop and recreate** — Mongo can't alter one in place, and
  allows one per collection. `wordIndex.js#ensureNoteWordIndex` does it at every start-up when the live index's
  keys or weights differ, and is a no-op otherwise. For the moment between drop and create, `searchNotes`
  returns no keyword hits instead of an error. Mongoose's autoIndex may log an IndexOptionsConflict once on the
  first boot with new weights; harmless.
- **Meaning search (5.8, 5.9):** index writes patch the cached vectors of one note instead of dropping the
  user's whole cache. A timeout trips the embeddings breaker only after 3 in a row (a refused connection or 5xx
  still trips it at once), so one slow query no longer pauses search and indexing for everyone. Passages are
  200–280 words and at most 1 800 characters (mxbai's 512-token window; the old 3 000 could overflow it) and are
  split, not cut. The first boot re-embeds the library once in the background.
- **Glance / suite-tags** show `preview`, never a sketch's JSON; glance search reads `wordText`.
- **Privacy:** `notegeekSemantic.test.js` walks the whole import graph of the search modules (incl.
  `models/Note.js`, `sketchText.js`, `noteDerived.js`) — none may reach the AI stack, only `embeddings.js` fetches.

## 18. Save safety, Recently deleted and lists (client, 2026-11-15)

Client half of §17 (local, not deployed; the gateway goes first). `frontend/src/`.

- **Saving (1.2, 1.3).** `pages/NoteEditorPage.jsx` saves at once on `visibilitychange` to hidden and on
  `pagehide`, and on unmount; `handleSave` reads the form through refs so a flush during unmount sees the latest
  text. The `online` event and return-to-visible re-run a save that is dirty (and not in a conflict). A device
  copy lives in IndexedDB (`utils/draftStore.js`, memory fallback, never throws), key `note:<id>` or `new:<history
  key>`: mirrored 500 ms after a change and at once on hide, unmount or a failed save; cleared when the server
  acknowledges a save the form still equals, and on discard or delete. On open, a draft that differs from the
  server copy shows `components/notes/RestoreDraftBanner.jsx` ("Restore unsaved changes" / "Discard"); a restored
  draft keeps its own `baseUpdatedAt`, so a note changed elsewhere still meets the conflict check.
- **Conflicts (1.4).** The editor sends `baseUpdatedAt` (ISO of the seeded or last-acknowledged `updatedAt`). On
  `graphQLErrors[].extensions.code === 'CONFLICT'`, `components/notes/ConflictDialog.jsx` opens (not
  dismissable, nothing autofocused, autosave paused): **Keep mine** (re-send with the server's `updatedAt` as
  the base), **Use theirs** (server copy shown, clean), **Keep both** (a new note "<title> (this device)" with my
  text, then theirs shown, with an Open toast). The editor seeds only from a network-fresh query (or the cache
  when offline); when clean it re-checks `note(id)` network-only on return to visible and puts a newer copy on
  screen.
- **Routing (1.20).** `pages/NoteEditorRoute.jsx` is the element for `/notes/new` and `/notes/:id/edit`; the
  editor key is `location.state.editorKey`, else `note:<id>` / `new:<location.key>`. After the first create the
  editor does `navigate('/notes/<id>/edit', { replace: true, state: { editorKey } })` with the same key, so there is
  no remount (a sketch's canvas does not reload). "New note" from an autosaved new note is a new history entry
  and a fresh editor. `NewNoteWrapper` is gone.
- **Recently deleted (1.19, D1).** `DeleteNoteDialog` autofocuses Cancel, says 30 days in Recently deleted, and
  after a delete toasts "Note deleted" with Undo (`restoreNote`). `pages/DeletedNotes.jsx` at `/deleted` lists
  `deletedNotes(limit: 200)` with Restore and Delete forever (its own confirm, Cancel focused); linked from the
  Tags panel beside Archived (phones reach it through the Notes page's Tags sheet), not from Settings. A deleted
  note opened by id shows `components/notes/DeletedBanner.jsx` in the viewer and editor (from
  `NoteArchiveState.deletedAt`).
- **Lists (5.1, 5.2, 3.5).** Lists select `preview`, never `content`. The Notes page uses `notesPage(first: 100,
  after: nextCursor, sort)` with "Show more notes" (the count reads `100+` while more exist); sort is server-side
  (`updatedAt_desc`, `createdAt_desc`, `title_asc`) and the client re-sort is gone. Handwritten row
  thumbnails fetch their own body when scrolled near (`NoteThumbContent`, cache-first). Home fetches `limit: 12`, shows a skeleton only with nothing on screen, shows list errors with Retry, and
  a store `deleteNote` drops the row instead of refetching every note.
- **Open a note from cache (3.1).** `NotePage` shows a spinner only when `loading && !data` and an error only
  when there is no cached note; the read-only viewer (`NoteViewer.jsx`, its own `cache-and-network` query) says
  "Loading note..." only with no note to show (fixed 2026-11-28: it flashed on every open of a cached note;
  `__tests__/components/notes/viewerCacheFirst.test.jsx`); `apolloClient.js` adds a `Query.note` to `Note:<id>` redirect (not in the shared
  api-client). The cache is memory-only: offline cold start still shows nothing.
- **Cache and write responses (5.7).** `UPDATE_NOTE` and `CREATE_NOTE` select `id title type tags createdAt
  updatedAt` (no `content`). `onNoteUpdated(cache, result, { variables, context })` writes the sent `content`
  onto `Note:<id>` and, when `context.tagsChanged === false`, evicts nothing; `notesPage` is among the evicted
  root fields.
- **Small ones (1.21).** `TagSelector` commits a typed tag on blur. Home capture is multi-line (Ctrl/Cmd+Enter
  saves), has a double-tap guard, and a failure toasts "Not saved - <why>. Your text is still in the box." An empty
  title is saved as empty (no "Untitled Note"; the server title is not written back into the field). Send tasks
  passes a stable `clientId` (see `BUJO_HANDWRITING.md`).
- **Photo notes** are created with `transcriptText` (`CreatePhotoNote`); the follow-up edit call is gone.
- **Landmines.** The client needs the gateway of §17: an old gateway fails validation on `baseUpdatedAt`,
  `transcriptText`, `preview`, `notesPage` and `deletedAt`. The Sidebar's tag counts still use `notes { id tags }`
  with no limit, fine while `notes` is unlimited by default. Whole-page tests need the 20 s `testTimeout` (raised
  in both NoteGeek and TodoGeek on 2026-11-15; they flaked at 5 s under load).

## 19. Templates (client only, 2026-11-20)

Spec: `DOCS/TEMPLATES_SPEC.md` (repo root). No gateway operation, schema or storage was added.

- **Typed note templates: removed 2026-11-24 (TEMPLATES_SPEC N6).** `utils/noteTemplates.js`,
  `components/new/TemplateList.jsx`, `templateIcons.js` and `?template=` seeding are gone; an old
  `?template=<id>` address opens a plain new note. The New surfaces (`NewNoteSheet`, `NewNoteMenu`) list
  `NEW_PAGES` from `components/notes/noteTypeMeta.js` instead: `one-on-one` (opens the person picker) and
  `meeting` (`MEETING_PATH`), both handwritten pages on a sheet.
- **Templates in a sketch (T1–T10; reworked 2026-11-21 on Chef's test).** A template is NOT paper. It is a
  white sheet printed into the drawing: ONE locked tldraw `image` shape, fixed id `shape:paper-template`,
  1000×1400 page units, `meta.paperTemplate = <id>`, with an inline SVG asset `asset:paper-template-<id>`
  (white ground, fixed dark print). All of it is `@geeksuite/ui` `paper/sheet.js` (`placePaperSheet`,
  `removePaperSheet`, `paperSheetOf`, `isPaperSheetShape`), shared with GeekDay. Layouts only: Schedule, Top
  three, Meeting, Cornell. Dot grid and Grid are paper (Lines).
- **Paper is untouched.** `PaperBackground` draws colour and lines only, exactly as before templates existed.
  `paperColor` / `paperPattern` in document meta and the device default work as they always did, around and
  under the sheet. `setPaper` never touches the sheet; `setPaperTemplate` never touches meta.
- **Menu.** Paper menu > Template (`Paper.jsx`): None + the four. `usePaper.js#setPaperTemplate` sets a history
  mark, then places / swaps (same spot) / removes: one Undo step each. New sheet at page (0,0) on a blank
  sketch, else at the viewport's top-left; the camera then shows it full width.
- **Locked for real.** tldraw's eraser, Delete and `deleteShapes` skip locked shapes, but its context menu can
  unlock one. `guardTemplateSheet` (a `beforeChange` side effect, registered in `handleMount`) refuses any
  unlock of the sheet that does not come from `setPaperTemplate`.
- **tldraw keeps assets out of undo history.** So the asset id is per template and an asset is never deleted
  or rewritten: Undo after Remove or after a swap must find the right picture. A sketch can carry a few kB of
  unused sheet assets.
- **Not ink.** `usePaper.js#hasInk` and `sketchApi.hasShapes()` ignore the sheet; `exportSketchPng` leaves it out
  by default (transcription) and includes it with `sheet: true` (Share as image); print includes it and does not
  treat it as a photographed page (`firstPhotoShape`, `exportSketchForPrint` check `isPaperSheetShape`).
- **Light scheme.** `resolvePaper(paper, mode, { sheet })`: a sketch with a sheet is in tldraw's light scheme
  even on "Match theme" at night, or black ink would be drawn near-white on the white sheet.
- **Old meta.** The 2026-11-20 build stored `paperTemplate` in document meta. It is ignored now: nothing is
  drawn for it, nothing converts it, the key is left in place.
- **a11y.** tldraw 2.4's `<img class="tl-image">` has no alt; the harness waiver for photo notes now also names
  scenes `23c` and `23d`.
- **Tests / harness.** `components/editors/paperTemplate.test.jsx`, plus cases in
  `HandwrittenEditor.test.jsx` and `sketchExport.test.js`. Harness scenes `23a-new-pages` (1:1 and Meeting on
  the New surfaces, no "From a template") and `23c`–`23e` (`23c` places, erases over, removes and undoes a
  sheet in the real editor).
- **Not done.** The list thumbnail shows a sheet as its outline only, not its print.

## 20. 1:1 notes (client only, 2026-11-22)

What: `DOCS/ONE_ON_ONE_SPEC.md`. No gateway change, no new stored field.

- **Model.** A person is a tag one level under the 1:1 tag (app preference `oneOnOneTag`,
  default `fd/1on1`; Settings → More settings → 1:1s since 2026-11-29). A 1:1 is a handwritten note with that tag. Helpers:
  `utils/oneOnOne.js` (pure). Hooks: `components/oneOnOne/useOneOnOne.js`.
- **New 1:1.** `/notes/new?type=handwritten&oneOnOne=<slug>` seeds title, tag and
  `startSheet` (NoteEditorPage). `HandwrittenEditor` places the sheet with
  `store.mergeRemoteChanges`, so it is neither a save nor an undo step; the first stroke
  saves note and sheet together. The picker (`OneOnOnePicker`, mounted in Layout, opened via
  `store/oneOnOneStore.js`) is reached from "New 1:1" on the tag pages, the sidebar, the tablet rail and the
  New surfaces' "1:1" row.
- **Tag pages.** `TagNotesList` shows `PeopleOverview` on the 1:1 tag (in place of the
  sub-tag pills) and `PersonHeader` on a person's tag. Other tags are untouched.
- **Open items.** `OpenItems` reads TodoGeek `tasks(status:"pending", tags:[personTag])` and
  completes with `updateTaskStatus`. This is NoteGeek's first READ of TodoGeek data.
  `taskInputFor(..., { tags })` adds the person's tag to tasks sent from a 1:1.
- **Search.** `/search?under=<tag>` limits a search to a tag's subtree (`searchNotes(under:)`
  already existed on the gateway).
- **Sheet.** `oneonone` in `packages/ui/src/paper/templates.js`; it also appears in GeekDay's
  Template list.
- **Harness.** Scenes `24a`–`24c`; fixtures `ONE_ON_ONE_NOTES` are kept out of `NOTES`/`TAGS`
  so no other scene changes.

## 21. Background reader (gateway + clients, 2026-11-22)

Full account: `AUTO_TRANSCRIBE_SPEC.md`, "Background reader". What to know before touching it:

- **A template sheet is not writing to the gateway** (`sketchText.js` `pageRecords`): not in the
  content hash, not a "photo page", and alone an empty page. Before this, every sketch on a
  template was `off` and never read.
- **`sketchesToTranscribe(limit)`** lists sketches that are `waiting` and unchanged for 90 s.
  **`autoTranscribeSketch(background: true)`** is the reader's read. It has no cap of its own (2026-11-24): the one limit is the gateway's daily spending ceiling, and a read it stops comes back `retry` with `errorCode: 'AI_BUDGET'`, which `reportReadLimit` (`@geeksuite/api-client`) turns into one toast a day in NoteGeek and GeekDay.
- **`components/BackgroundReader.jsx`** (mounted in `Layout` when signed in) mounts
  `HandwrittenEditor` off-screen, read-only, `autoFocus={false}`, inside an `inert` box, one
  sketch at a time. The schedule is `@geeksuite/api-client` `backgroundReader.js`, shared with
  GeekDay.
- **`NoteEditorPage`** calls `setOpenSketch(id)` while a sketch is open and `sketchClosed(id)`
  when it closes. The reader never reads the open sketch; `useAutoTranscribe` still does.
- **Landmines.** The harness stubs the gateway: a gateway rule (like the sheet one) is only
  proved by the gateway's own tests. The drawing is fetched `no-cache` on purpose. The reader's
  own mutation document is separate from `AUTO_TRANSCRIBE_SKETCH`, so the open sketch's read
  never depends on the gateway knowing `background`.

- **Templates lock on the first mark, and the form is read with the writing (2026-11-22,
  TEMPLATES_SPEC T4/T6).** `setPaperTemplate` does nothing once `hasInk`; `usePaper()` gives
  `templateLocked`. `exportPng()` includes the sheet when there is ink and returns `form: true`;
  Convert and Send tasks then send `source: 'form'`. The gateway picks the form prompt itself for
  `autoTranscribeSketch`. Transcripts of such pages carry "§ HEADING" lines: keep them out of
  anything that treats a line as the writer's.

## 22. Reference pane and the editor split (client only, 2026-11-24)

What: `DOCS/REFERENCE_PANE_SPEC.md`. No gateway change, no stored field.

- **Where the code is.** `components/reference/`: `ReferencePane.jsx` (pane, bar, divider),
  `SketchReference.jsx` (a handwritten note, read-only), `ReferencePicker.jsx`,
  `referenceSplit.js` (the divider's arithmetic, pure), `useReferenceNote.jsx` (page state and
  the head's button). `utils/recentNotes.js` keeps "opened on this device" in localStorage.
- **Layout.** `ReferencePane` wraps `NoteShell` in `NoteEditorPage` and renders a fragment:
  the pane, then its children. There is no wrapper element, so with the pane closed the page's
  DOM is what it was, and opening or closing never remounts the note (a remount would rebuild
  tldraw and lose undo). Keep `children` in the same position in that fragment.
- **Read-only by construction.** `SketchReference` is its own small `<Tldraw>`: instance state
  `isReadonly`, the hand tool, no document listener, no `noteId`, no `setOpenSketch`. Nothing
  in `components/reference/` calls a mutation. The pane's queries are `GetNoteById` and
  `SketchTranscript`.
- **Landmine: tldraw user preferences are shared by every `<Tldraw>` on the page.** The
  editor's `PaperSync` writes the colour scheme there. `SketchReference` passes its own `user`
  (`useTldrawUser`) so a reference on white paper cannot switch the ink colours of a dark page
  being written on. Do not mount `PaperSync` in it.
- **Landmine: `<Tldraw readOnly>` is not a prop in tldraw 2.4.** Read-only is
  `editor.updateInstanceState({ isReadonly: true })`. `HandwrittenEditor` now does this (§25); before
  2026-11-25 its `readOnly` prop was silently ignored.
- **Not on a phone** (`useNoteFormFactor().phone`): no button, and an open pane closes.
- **Harness.** `26a` (a 1:1 with an earlier 1:1 above it, both real canvases), `26b` (typed),
  `26c` (phone has no button).
- **Editor split.** `NoteEditorPage.jsx` keeps the form, the save core and the layout
  (about 1,290 lines, from 1,894). Compose, Convert, Send tasks, print preparation, the dialogs
  and the load states are in `pages/noteEditor/`. The refs the save core shares
  (`handleSaveRef`, `dirtyRef`, `contentRef` and the rest) are declared before those hooks and
  passed in; `handleSaveRef.current` is assigned after `handleSave` on every render.

## 23. Note kinds: the notes list, partitioned (gateway + client, 2026-11-24)

What: `DOCS/NOTE_KINDS_SPEC.md`. No stored field; a kind is read off tags.

- **Kinds.** `utils/noteKinds.js` (pure): daily = under `daily` (GeekDay's tag), meeting =
  under `meeting`, 1:1 = under the 1:1 tag (§20). `kindListQuery(kind, root)` is what a
  list asks for.
- **Gateway.** `notes` / `notesPage` take `notUnder: [String!]` (`listFilter` in
  `resolvers.js`): a `$nin` over the stored spellings of each subtree. Optional; other
  clients are unaffected. Test: `notegeekListsSearch.test.js`.
- **Lists.** `components/KindNotesList.jsx` wraps `NoteList` for `/notes` (sends
  `notUnder`), `/dailies`, `/meetings` and `/everything`. `NoteList` gained `notUnder`,
  `defaultSort`, `typeFilters`, `noun`, `emptyTitle`. 1:1s is the 1:1 tag page.
- **Navigation.** Rail: notes, dailies, one-on-ones, meetings are PLACES (they were
  actions until this date); `navValueFor` needs the 1:1 root to light 1:1s. Sidebar /
  Tags sheet rows carry `data-nav-kind`. Two-pane (`Layout.useListContext`) treats every
  kind list like `/notes`.
- **Deploy order.** The client sends `notUnder` only from `/notes`. A new client against
  an old gateway fails that one query (unknown argument), so the gateway must be live
  first; both ship from the same push and BaseGeek restarts independently.
- **Harness.** Scenes `27a`–`27b`; fixtures `KIND_NOTES` / `ALL_KINDS` are kept out of
  `NOTES`.

## 24. Two note types (client only, 2026-11-25)

Chef only uses `markdown` and `handwritten`, so the FRONTEND no longer creates or edits `text` (rich text),
`code` or `mindmap` notes. No gateway, GeekDay or `packages/*` change in that step (the gateway followed later the same day, §25), and on 2026-11-25 the five rich-text notes and one untyped note were converted to Markdown with
`apps/basegeek/packages/api/scripts/migrate-notes-to-markdown.js` (dry run by default; originals are in each
note's history), leaving only `markdown` and `handwritten` among live notes.

- **Removed.** The rich-text, code and mind map editors (`RichTextEditor`, `CodeEditor`, `MindMapEditor`,
  `MindMapNode`), the unused `NoteTypeSelector`, `utils/sanitizeNoteHtml.js` (nothing renders stored HTML now),
  the code and mind map branches in the viewer, print (`mindMapOutline`), list rows and thumbnails
  (`CodePreview`, `mindMapGeometry`, `tintCodeLine`), the reference pane and picker ("mind maps not offered"),
  compose, previews and the harness fixtures `NOTE_CODE` / `NOTE_MINDMAP`. The New sheet lost its "More" fold,
  the New menu its code and mind map items, the list its Code / Mind maps / Rich text filter chips. The
  dependencies `@tiptap/*`, `reactflow` and `dompurify` went with them.
- **The normalising helper.** `normalizeNoteType(type)` in `components/notes/noteTypeMeta.js`: `handwritten`
  stays, every other value (`text`, `code`, `mindmap`, null, unknown) is `markdown`. It is applied where a type
  is read from a loaded note or a URL (the editor page and its draft/history restore, `?type=`, the viewer, print,
  `TypeIcon`, list rows, the reference picker), so a removed type opens and renders as a Markdown note and
  `/notes/new?type=<anything but handwritten>` is a plain new Markdown note. A leftover `text` note shows its
  HTML as text, and saving it writes `type: 'markdown'`.
- **Suggestions strip removed.** `SuggestionStrip`, `utils/suggestions.js`, the `SuggestForNote` query and the
  "Suggest tags & links" setting are gone from the client. The `suggestOnSave` preference is no longer read or
  written; the gateway's `suggestForNote` was removed later that day (§25). Fold-in, compose, related notes, meaning search and
  handwriting-to-text are unchanged.
- **Harness.** Scenes `05-suggestions`, `08-editor-code` and `09-editor-mindmap` are gone; the fixture notes
  that were rich text, code or mind map are Markdown notes with the same ids, so row counts are unchanged.
- **Names (Chef, 2026-11-25).** A note is **Typed** or **Handwritten**; "Sketch" is gone from every label and
  message (code identifiers such as `useSketchConvert` and the `sketchTranscript` field keep their names). The
  New surfaces say "Type a note" and "Write by hand"; the New sheet leads with the pen off a phone
  (`NEW_FRONT_PEN`) and with typing on one.
- **Home is capture.** `pages/QuickCaptureHome.jsx`: four start tiles (Write, 1:1, Meeting, Photo;
  `data-home-start`), then the typing box; on a phone the box comes first. Below, one short list, "Pick up
  where you left off" (6 rows). No Pinned group and no select mode on Home: browsing is Notes and Everything.

## 25. 2026-11-25, later the same day (gateway + client, built 2026-11-25, not yet on a device)

- **Gateway.** `suggestForNote` and its types are gone. `createNote` / `updateNote` accept only `markdown` and
  `handwritten` (`NOTE_TYPES`, `validation.js`); list filters still accept the old stored types
  (`STORED_NOTE_TYPES`) and the model enum keeps all five, so an old recently-deleted note loads and restores.
  The default type is `markdown`. The HTML sanitizer stays, because a restored old rich-text note can still reach it.
- **List previews (`DERIVED_VERSION` 3).** `previewFor` in `noteDerived.js` drops a leading heading that repeats
  the title and joins any other heading to what follows with " — ". The rebuild runs at gateway boot
  (`ensureNoteWordIndex` calls `backfillDerived` in `wordIndex.js`), in batches, without touching `updatedAt`.
- **Mantine is gone.** `@mantine/*`, `postcss-preset-mantine`, `postcss-simple-vars` and `postcss.config.cjs`
  were removed from the client.
- **Read-only is real.** `HandwrittenEditor` sets `isReadonly` on mount, keys `<Tldraw>` on `readOnly`, and adds
  no store listener when read-only.
- **Unreadable handwritten notes.** A stored body that is not a tldraw snapshot (invalid JSON, truncated, `{}`)
  shows `components/notes/UnreadableSketch.jsx` ("This note can't be opened", "Try again") instead of a blank
  writable canvas. `handleSave` and `handleContentChange` in `NoteEditorPage` refuse, the editor's flush and
  export refuse, `SketchReference` says "This note could not be read.", and `BackgroundReader` rejects the job so
  nothing is transcribed or saved. There is no "start fresh" option: the gateway keeps a history version only some
  of the time (first edit, after 10 quiet minutes, once per 10 minutes, before a large shrink). A whitespace-only
  body counts as empty here (GeekDay treats it as unreadable).
- **Shared pen code.** `packages/ink` (`@geeksuite/ink`) now holds `finePen`, `penButton`, `penKey`,
  `twoFingerTap`, `palmTouch`, `lassoGeometry`, `sketchBody` and the core of `sketchExport`, with `createPenPrefs`.
  Local and unchanged in role: `utils/penPrefs.js` (a binding of the same storage keys),
  `utils/sketchExport.js` (a wrapper with the template sheet and print export), `utils/saveGuards.js`, and
  `HandwrittenEditor.jsx`. Palm handling at canvas level still differs from GeekDay (here tldraw pen mode).

## 26. A search hit shows where (gateway + client + packages, built 2026-11-26, not yet on a device)

Full account: `HANDWRITING.md` §5. What to know before touching it:

- **Nothing is stored.** Positions are worked out on open from the strokes (`@geeksuite/ink`
  `findInkLines`, `inkBoxesOf`) and the transcript (`utils/sketchFind.js`). The gateway only gained
  two read-only fields on `SketchTranscriptState`: `lastReading`, `lastEdit` (null when locked or
  encrypted; `lastEdit` only while word search still counts the corrections).
- **Link.** `NoteRow` adds `?find=<q>` for a keyword hit on an unlocked handwritten note (search
  results only: it is keyed on the `query` prop). `NoteEditorPage` reads `find` and passes
  `useSketchFind`'s result to `HandwrittenEditor` as `find`.
- **Landmine: the shared error link reloads on `GRAPHQL_VALIDATION_FAILED`** (a stale bundle). A
  query that asks for fields an older gateway lacks must carry context `{ newFields: true }`
  (`@geeksuite/api-client` `errorLink`) or a new client against an old gateway reloads the tab.
- **Landmine: the highlight is a tldraw component, not a shape.** `components.OnTheCanvas` (in the
  stable `HIDDEN_TLDRAW_COMPONENTS`) reads `FindHighlightContext`; making it a shape would save it,
  export it and send it to the model.
- **Camera.** A find jump replaces `applyFirstView` for that open; `findActiveRef` keeps the camera
  listener (and the unmount write) from remembering a find's camera.
- **Deploy order.** Either order works: a new client on an old gateway falls back to `text`, then to
  the quiet note.
- **Harness.** `31a` (tablet, desktop), `31b` (every viewport), `31c` (phone); fixtures `NOTE_FIND`
  (six generated lines, marker opacities on lines 3 and 6), `NOTE_FIND_DRAWING`.

## 27. Turn into a diagram, and Mermaid in Typed notes (gateway + client, 2026-11-26, not yet on a device)

The flow and its limits: `HANDWRITING.md` §4. Facts for whoever touches it next:

- **Gateway** (`graphql/notegeek/`): `diagramSketch(image, mediaType, source, previous, problem): SketchDiagram
  { mermaid provenance repaired }`. A new mutation, not a mode of `transcribeSketch`, because that one keeps its
  reading as the page's transcript. Writes nothing. `diagram.js` (feature `diagram`, `need: 'vision+code:balanced'`,
  temperature 0, 45 s, 2500 tokens, 400/day runaway bound; errors and the `AI_BUDGET` check reused from
  `transcribe.js`; `[no diagram]` → `AI_NOT_A_DIAGRAM`; still invalid → `AI_BAD_DIAGRAM`). `mermaidCheck.js` is a
  pure text check plus `mermaidLabels` (copied in the client as `utils/mermaidText.js`: change both). Validation:
  `diagramSketchArgsSchema` shares the page-image fields with `transcribeSketchArgsSchema`. Tests:
  `notegeekDiagramSketch.test.js`.
- **Search and previews:** `noteDerived.js#mermaidFencesAsWords` turns a ```mermaid fence into its labels joined by
  " · ". No `DERIVED_VERSION` bump (no stored note had such a fence).
- **Client:** menu item in `NoteActions.jsx` (`onDiagram`, passed exactly where `onTranscribe` is),
  `pages/noteEditor/useSketchDiagram.js`, `components/editors/DiagramDialog.jsx`, note built by
  `utils/sketchToText.js#diagramNoteTitle/diagramNoteContent`. An old gateway (validation error naming the
  mutation) shows "Diagrams aren't available yet. Try again in a minute."
- **Rendering:** `utils/mermaidLoader.js` (dynamic `import('mermaid')`, mermaid `^11.17.2`; `securityLevel: 'strict'`,
  `htmlLabels: false`, `suppressErrorRendering`, `useMaxWidth: false`, `base` theme with the Graphite palette per
  mode). Mermaid's settings are global, so renders are queued and each sets its mode first.
  `components/notes/MermaidBlock.jsx` is used by `ScrollingPre` in `markdownComponents.jsx` (viewer, editor preview,
  compose, fold-in, reference pane) and by `NotePrintView` (immediate, light, no toggle; `printNote.js#waitForDiagrams`
  waits on `[data-mermaid-pending]`, 8 s at most). The Markdown editor's textarea keeps the source as text.
- **Bundle and service worker:** `vite.config.js` `mermaidChunks()` writes every chunk reachable only through the
  mermaid package to `assets/mermaid/`; workbox `globIgnores` leaves them out of the precache and a `CacheFirst`
  rule (`notegeek-mermaid`, text/html refused) caches them on first use. `tools/pwa-audit.mjs` now accepts a
  hashed asset that is not precached when the SW names its folder in a CacheFirst/StaleWhileRevalidate route.
- **tldraw's own assets are served from this origin (2026-11-30, OFFLINE_PLAN §3.2).** Without an `assetUrls`
  prop `<Tldraw>` fetches icons, fonts and translations from `cdn.tldraw.com`, so the sketch editor could not
  open offline. `src/tldrawAssets.js` builds one stable `tldrawAssetUrls` with `getAssetUrlsByImport()` from
  `@tldraw/assets/imports.vite` (`@tldraw/assets` pinned to 2.4.6, tldraw's version; it is NOT a dependency of
  tldraw 2.4.6, so it is added to the frontend `package.json`), and `HandwrittenEditor` and `SketchReference`
  pass it. Vite emits the four editor fonts (`.woff2`) and the one icon sprite (`0_merged-*.svg`); the existing
  `globPatterns` already match both, so no config change: precache went 30 entries / 2,921,322 B to
  35 entries / 3,346,505 B (+5 entries, +425,183 B; 361,017 B of it the fonts and sprite, the rest the larger JS chunk). English needs no file (`en.json` is `{}`, inlined as a data URI;
  tldraw's text is built in). The 31 other locales (~494 KB of `.json`) and the embed icons are emitted but NOT
  precached: a non-English browser locale offline falls back to English text. The built JS still contains the
  string `https://cdn.tldraw.com`: it is only the default base for urls `assetUrls` overrides, plus the
  licence watermark image (fetched only when tldraw licensing shows it, never blocks the editor, falls back
  to an inline copy after 3 s). `__tests__/utils/tldrawAssets.test.js` guards both. A new `<Tldraw>` mount
  must pass `assetUrls={tldrawAssetUrls}`.
- **Landmines.** (1) A client on an old SW that opens its first diagram after a deploy asks for chunk names the
  server no longer has: the block shows its source and the error, and the next load fixes it. (2) `<` is refused
  by the gateway check only when it starts a tag (`<-->` is an arrow). (3) `click`/`href` are refused only outside
  quoted labels. (4) Mermaid's SVG text has no axe contrast check; harness `32a`/`32c` measure it themselves.
- **Harness:** `32a-diagram-review`, `32b-diagram-repair`, `32c-diagram-note`, `32d-diagram-error`,
  `32e-diagram-print`; `DiagramSketch` stubbed in `fixtures.mjs`, real Mermaid in Chromium.

## 28. Circle to make a task (client only, 2026-12-02, not yet on a device)

The lasso GeekDay's day page has, on a handwritten note: circle some writing (or tap one stroke),
confirm the reading, and it is one task in TodoGeek. No gateway change.

- **The tool.** `DrawingToolbar` gets `lasso = { active, onToggle }` from `HandwrittenEditor`, which
  offers it only when the page passes `onLasso` (so not in `BackgroundReader`, not read-only, not an
  unreadable note). Label "Circle to make a task", `data-testid="sketch-tool-lasso"`. Where it sits
  depends on room along the bar. On the full bar it is always on the bar, after the eraser; in a
  pane under 824px (the tablet in portrait is 800) the full bar goes **snug** (`fullBarIsSnug`: the
  short bar's chrome, no gaps, 768px, buttons still 44px) so that every tool stays. On the short
  bar it is on the bar when there is room for a ninth button (`lassoFitsShortBar`, about 432px: a
  tablet pane beside the list), otherwise in More. That means **on a phone it is in More**, and
  More is lit while the lasso is on. A prompt ("Circle some writing to make a task",
  `sketch-lasso-prompt`) shows on the edge away from the bar while it is on.
- **The layer.** `components/editors/LassoLayer.jsx`, a copy of the layer in GeekDay's
  `InkCanvas.jsx` (two copies; GeekDay's was not moved, to leave that app untouched). It sits above
  tldraw's canvas and takes the pointer while the lasso is on, so the loop is never a shape, never an
  undo step and never saved, and tldraw's own tool stays whatever it was. **The page does not pan
  while the lasso is on.** A finger draws the loop unless tldraw is in pen mode. Any tool picked from
  the bar, or Esc, puts the lasso down; a successful circle puts it down too.
- **What is circled.** `lassoSamples` + `@geeksuite/ink`'s `lassoSelection`, in page units with the
  camera as it is (the sketch pans and zooms freely here, unlike GeekDay's locked page). A stroke
  counts when half its points are inside the loop; anything else (a shape, typed text, a photographed
  page) by the centre of its box. **The template sheet is never circled**, tapped or sent. A loop
  round nothing says so and keeps the lasso.
- **The picture.** `exportSketchPng(editor, { ids, minShortEdge: LASSO_MIN_SHORT_EDGE })`: only the
  circled shapes, on white. The editor calls `onLasso({ shapeIds, image })` and keeps the circled
  writing marked until the page calls `sketchApiRef.current.clearLasso()`.
- **The reading.** `pages/noteEditor/useCircleTask.js` sends the crop to `transcribeSketch` **without
  a `noteId`** (with one the gateway would store the crop's reading as the whole page's transcript)
  and with `timeoutMs` 50 s. It counts against the same 40 readings a day as Convert and Send tasks.
- **One circle, one task.** `utils/circleTask.js` `circledReading`: every circled line joined into
  one line of words, a leading journal or list mark dropped, the mark's kind ignored (a circled
  "× call Bob" is an open task). Handwriting wraps; "Send tasks" is the way to send several lines.
- **The confirm step.** `components/editors/CircleTaskDialog.jsx`: the crop, the words (editable),
  and `summarize()` under them. On a touch screen the words are not focused when it opens (the
  keyboard would cover the dialog every time; a tap edits them); with a keyboard they are, and
  Enter adds. Nothing is created before "Add to TodoGeek". The task is built by
  `taskInputFor`, exactly as Send tasks builds one: TodoGeek's grammar, no date written means today,
  the "From handwritten note: …" line, and a 1:1's person tag. A new note is saved first so that
  line has an id.
- **Not made twice.** One random `clientId` per circled crop (`ng:circle:<uuid>`), reused on every
  retry of that crop. It is random on purpose: the same words circled again are a second task.
  (Send tasks' ids are derived from the line, so a line sent there and then circled makes two.)
- **Remembered on the sketch.** After the task is created, `recordSketchTasksSent` gets
  `circleSentKeys`: the words as sent (loose key) and, when the circle was exactly one journal line,
  that line's exact key. Send tasks then shows the line as "Already sent" or "Probably already
  sent", unticked. If recording fails the task still stands.
- **Tests:** `HandwrittenEditor.test.jsx` ("circle to make a task"), `CircleTaskDialog.test.jsx`,
  `useCircleTask.test.jsx`, `noteEditorCircleTask.test.jsx`, `utils/circleTask.test.js`; harness
  scenes `12e-sketch-lasso` and `12f-sketch-circle-task` (a real loop and a real tldraw export).

## 29. The meeting line on Home (client only, 2026-12-06, not yet on a device)

What: repo `DOCS/CALENDAR_PUSH_SPEC.md` §9. The calendar is pushed to basegeek by the Mac; NoteGeek only reads it.

- **Query.** `meetingsNow(limit: 4)` (basegeek `graphql/calendar/`), polled every 60 s by
  `components/meetingNow/useMeetingsNow.js`, `errorPolicy: 'ignore'`: no answer means no line.
- **Which note.** `utils/meetingNow.js` (pure): `rowsFrom` picks the lines, `planFor` decides 1:1 or
  meeting, `noteFor` finds today's note by tag. A named meeting page is
  `/notes/new?type=handwritten&meeting=1&for=<title>`; `buildMeeting` tags it `meeting/<slug>`
  (`utils/oneOnOne.js#meetingTag`), which is still under `meeting`, so the Meetings list has it.
- **No stored link.** The note and the meeting are tied by tag and day only. Two meetings with the
  same title share a tag. Follow-up in `DOCS/SUITE_TODO.md`.
- **Tests / harness.** `__tests__/utils/meetingNow.test.js`, `__tests__/components/meetingNow.test.jsx`;
  scenes `01m-home-meeting`, `01m2-home-meeting-start` (they route their own calendar; every other
  scene has none, so nothing else changed).

## The library kept on the device (2026-11-30, DOCS/OFFLINE_PLAN.md A5)

NoteGeek opens and reads when the server can't be reached. The device store is
`@geeksuite/offline`'s saved copy (IndexedDB, one database per app, owned by
the signed-in user; `src/offline/savedCopy.js`).

| Record | What |
|---|---|
| `library` | `{ rows, tags, kept, readAt }`: every active note's list row plus `isLocked`/`isEncrypted`, the `noteTags` answer, and `kept[id] = { updatedAt, chars }` for each body on the device |
| `note:<id>` | the note exactly as `GET_NOTE_BY_ID` selects it |
| `opened` | `{ [id]: ms }`, when a note was last opened here |

- **`offline/noteLibrary.js`** (pure, no React): `bodiesToKeep` (which bodies
  belong here), `localNotes` (the list the gateway would answer: tag, prefix,
  under, notUnder, type, sort, pinned first), `syncLibrary`, `rememberSaved`.
- **`offline/deviceLibrary.js`**: the library live in the page and the sync
  schedule. `authStore` opens it in the session keeper's `onUser`, pauses it
  when a session ends, and removes it on sign-out. `cacheUpdates.js` asks for
  a sync wherever it evicts the note lists.
- **`offline/useDeviceLibrary.js`**: `useDeviceLibrary()` for the list and
  the tags; `useDeviceNote(id)` writes a kept body into Apollo's cache with
  `writeQuery` (so `cache.gc()` cannot drop it) before `NotePage` runs its
  query.
- **Never on the device:** the body of a locked or encrypted note. Their
  bodies arrive from the gateway in plain text today; the flag is checked on
  the row and again on the body answer.
- **Tests:** the shared client's reachability reports are dropped in
  `__tests__/setup.js` (there is no gateway under test); a test about
  reachability calls `globalThis.reportReachability(false)`.
