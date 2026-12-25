# MailGeek inbox — parallel tasks (2026-12-25, Chef #3629)

Owner of the plan: Server. Reviewer of every slice: Gemmy (formal approve before any deploy).
Base for every task: `origin/main` at `cb16982a`. One branch per task, only the files listed.
Deliver a git bundle or patch file (range `cb16982a..<your-branch>`) the usual way; Server
reads the diff and merges. Nobody pushes to main. No secrets, no real mail content anywhere:
tests use fakes only.

Tests: `apps/mailgeek/inbox` uses `node --test` (Node 24; the image moves to `node:24-alpine` in
the mirror slice so `node:sqlite` exists). `apps/mailgeek/web` uses vitest. On Box without Node,
run them in a `node:24-alpine` container.

A test only counts if it fails with the code reverted. Say in the hand-off which test you saw red.

---

## T1 — FTS5 query builder (Codex)

**Files (new, nothing else):** `inbox/src/ftsQuery.js`, `inbox/test/ftsQuery.test.js`.

`export function toFtsMatch(raw)` turns what a person typed into a safe FTS5 `MATCH` string, or
`null` when there is nothing to search.

1. Non-string → `null`.
2. Strip control characters (`\u0000-\u001f\u007f`), collapse whitespace, trim, cap at 200 chars.
3. Split on whitespace into terms. Remove every `"` from each term. Drop empty terms. Keep at most
   12 terms (drop the rest).
4. Wrap each term in double quotes, so FTS5 syntax is literal: `AND OR NOT NEAR * ^ : ( ) - +` and
   column filters (`subject:x`) must all search as plain text.
5. The **last** term gets a prefix `*` after its closing quote when it is 2+ characters
   (`"ama"*`), so typing narrows as you go.
6. Join with a single space (implicit AND). No terms → `null`.

**Tests must** create a real FTS5 table with `node:sqlite` (`DatabaseSync(':memory:')`,
`create virtual table m using fts5(sender, subject, body, tokenize='unicode61 remove_diacritics 2')`),
insert a few fake rows, and prove for each case that the MATCH both runs without an error and
returns the expected rows:
- plain words; two words (AND); prefix on the last word
- each operator word alone and mixed (`AND`, `or`, `NOT`, `NEAR`) searches literally
- `*`, `^`, `:` , `(`, `)`, `-`, `+`, `subject:foo`, unbalanced quotes, only quotes (`"""` → null)
- non-ASCII (`café` finds `cafe` and `Café`), emoji, CJK one term
- control characters, 500-char input (capped, still valid), 20 terms (12 kept)
- empty, whitespace, `null`, number, object → `null`

## T2 — request guard for stale results (Qwen)

**Files (new, nothing else):** `web/src/requestGuard.js`, `web/src/__tests__/requestGuard.test.js`.

`export function createRequestGuard()` returns `{ run(fn) }`:
- `run(fn)` aborts the previous run's `AbortController`, makes a new one, and calls
  `fn(signal)`. It resolves to `{ ok: true, value }` if this run is still the latest when `fn`
  settles, or `{ stale: true }` if a newer `run` started meanwhile.
- If `fn` rejects: an `AbortError`, or any error from a superseded run → `{ stale: true }`.
  Any other error from the latest run is re-thrown.

**Tests (vitest):** second `run` aborts the first signal; slow first + fast second → first gives
`{stale:true}`, second `{ok:true}`; first resolving *after* second still gives `{stale:true}`;
latest run's real error is thrown; a superseded run's error is swallowed; three overlapping runs,
only the last is `ok`.

Server wires it into `App.jsx` (`runSearch`, `loadPage`) in the mirror slice. Do not touch `App.jsx`.

## T3 — triage routes (Box Claude)

**Files:** new `inbox/src/triage.js`, `inbox/test/triage.test.js`; `inbox/src/app.js` **only**
to mount the router inside the existing `api` router (after `api.use(authGated, ownerOnly)`) and
accept a `deps.triage` the same way other deps are injected. Do not touch `mailbox.js`, `App.jsx`
or any web file.

Design A (INBOX_SPEC §5): IONOS is the store. Explicit user actions only. **No EXPUNGE, no
`messageDelete`, no permanent delete, ever.** "Delete" means move to Trash.

Routes (JSON, all behind the existing auth, owner pin and global CSRF):
- `POST /api/folders/:folder/messages/:uid/seen` `{seen: bool}`
- `POST /api/folders/:folder/messages/:uid/flag` `{flagged: bool}`
- `POST /api/folders/:folder/messages/:uid/move` `{to: "archive"|"junk"|"trash"|"inbox"}` —
  resolve the target by IMAP special-use (`\Archive`, `\Junk`, `\Trash`) or INBOX, never a free
  folder name from the client. Unknown target → 400. Source == target → 400.
- `POST /api/folders/:folder/messages/:uid/not-junk` — only from the Junk folder → INBOX.
- uid must be a positive integer below 2^32; folder must exist in the folder list → else 400/404.

`createTriage(imap)` uses its own write lock per action (mailbox not read-only) and returns
`{ ok: true }`; the move answers the new folder name only.

**Tests:** 401 without auth, 403 non-owner, a write from a foreign `Origin` refused by the CSRF
guard (as `app.test.js` does at "a write from a foreign origin is refused"), 400 bad uid / bad target / same folder, 404 unknown folder, success paths
against a fake imap that records calls, and a test that fails if any path calls `messageDelete`
or `expunge`.

## T4 — route audit (Box Copilot)

**Files (new, nothing else):** `DOCS/ROUTE_AUDIT.md`, `inbox/test/route-audit.test.js`.

For every route in `inbox/src/app.js` at `cb16982a`: method, path, auth gate, owner pin,
CSRF (write routes; the guard is the Origin check), and the name of the existing test covering
unauthenticated 401, non-owner 403 and foreign-Origin refusal — or `MISSING`. Then write the missing ones in `route-audit.test.js`
using the helpers in `app.test.js` (copy, don't import across test files if they aren't exported).
Read-only on everything else.

## T5 — mirror slice (Server)

Branch `mailgeek-mirror`. SQLite + FTS5 via `node:sqlite` at `$DATA_DIR/mirror.db` (local disk,
`~/.local/share/mailgeek-inbox`, mode 600), raw `.eml` by SHA-256 beside it; sync per folder by
UID with a UIDVALIDITY reset; search moves to FTS5 using T1, IMAP SEARCH stays as the fallback;
image to `node:24-alpine`; T2 wired into `App.jsx`. Owns `App.jsx` until it merges.

## T6 — sending design (Server, after T5)

`DOCS/SENDING_SPEC.md`: identities, real Gmail forward header values for identity detection,
domain-mismatch rejection before SMTP, per-hour limit, APPEND to Sent, no bodies in logs. Sends
go through each identity's own IONOS login, **not** the relay. Code only after Gemmy reviews it.
