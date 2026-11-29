# GameGeek — Playnite import

*Written 2026-09-25. Status: built and live (the header said "building" until 2026-11-15). Chef: "the initial library should be fed and updated
with this file/format." Steam stays as a possible metadata source later, not the library.*

## The file

`Playnite Library Exporter` JSON, `schemaVersion: 1`. The sample Chef provided is
`DOCS/playnite-library.json`, which is his real library. It is **gitignored and must never
be committed** (the repo is public). The test fixture is a 14-entry trim of it at
`apps/gamegeek/backend/test/fixtures/playnite-library.sample.json`, with `installDirectory`
removed.

Top level: `schemaVersion`, `generatedAtUtc`, `generator {name, version}`,
`playnite {databaseGameCount}`, `export {totalGames, excludedGameCount, steamAppIdCount,
formats, automatic, trigger}`, `games[]`.

Per game (always present unless noted): `playniteId` (stable GUID), `name`,
`providerGameId`, `pluginId`, `sourceId`, `sourceName` (missing on 1 of 931),
`steamAppIdConfidence` (`none` | `exact`), `steamAppId` + `steamAppIdSource` (Steam
only), `isInstalled`, `hidden`, `favorite`, `platforms[]`, `genres[]`, `categories[]`,
`tags[]`, `playtimeSeconds`, `added`, `modified`, `releaseDate` (unpadded `Y-M-D`, missing
on 112), `sortingName` (sometimes), `lastActivity` (sometimes), `installDirectory`
(sometimes; ignored, never stored).

**Not in the file:** completion status, user score, and cover images. So shelves are
inferred (below) and covers come from a later metadata pass.

Chef's library, measured: 931 games. By source: Epic 305, GOG 225, Amazon 164, Xbox 130,
Ubisoft Connect 44, Steam 38, Xbox Game Pass 16, Battle.net 8, none 1. 241 hidden, 178 with
playtime, 44 titles owned on two stores.

## Endpoint

`POST /api/import/playnite` on the gamegeek backend. It needs auth and CSRF like every
other write. The body is either multipart field `file` (≤ 20 MB) or `application/json`
holding the export object. One flag, as a query param or multipart field:
- `dryRun`: default **true**

There is no `includeHidden` (removed 2026-11-28): games hidden in Playnite are never
imported, by either front door (§Hidden, removed, deleted, invalid). An old tab that still
sends the field is ignored.

Response (dry run and commit have the same shape; commit adds `committed: true`):

```json
{
  "schemaVersion": 1,
  "generatedAtUtc": "2026-09-25T16:21:03Z",
  "total": 931,
  "counts": { "create": 0, "addCopy": 0, "update": 0, "unchanged": 0,
              "skippedHidden": 0, "removedHidden": 0, "skippedDeleted": 0,
              "notInFile": 0, "invalid": 0,
              "movedToPlaying": 0, "movedToBacklog": 0, "gamesRemoved": 0 },
  "samples": {
    "create":   [{ "title": "…", "storefront": "epic" }],
    "addCopy":  [{ "title": "…", "storefront": "gog" }],
    "update":   [{ "title": "…" }],
    "notInFile":[{ "title": "…" }],
    "removedHidden":  [{ "title": "…" }],
    "movedToPlaying": [{ "title": "…", "shelfBefore": "backlog" }],
    "movedToBacklog": [{ "title": "…" }]
  },
  "committed": false
}
```

Each sample list is capped at 20. `update` samples carried `hoursBefore`/`hoursAfter` until
2026-11-28; they went with the rest of the import's hours (§Per-user state). `movedToPlaying` and `movedToBacklog` are per-user
outcomes (§Installed → Playing) and `gamesRemoved` counts games, so all three are outside the
entry-bucket sum (§Hidden, removed, deleted, invalid), and a row the import creates is never
counted as "moved". Errors are `{message, code}`: 400 `PLAYNITE_BAD_FILE` for
unparseable JSON or an unknown `schemaVersion`, 413 when the body is too large.

## Mapping

| Playnite | GameGeek |
|---|---|
| `sourceName` Epic / GOG / Amazon / Xbox / Ubisoft Connect / Steam / Battle.net / EA app, Origin / itch.io | copy `storefront` epic / gog / amazon / xbox / ubisoft / steam / battle-net / ea / itch; anything else or missing → `other` |
| `sourceName` Xbox Game Pass | storefront `xbox`, format **`subscription`** |
| everything else | format `digital` |
| `platforms` PC (Windows) / PC (Linux) / Macintosh / Microsoft Xbox Series / Microsoft Xbox One / Microsoft Xbox 360 / Sony PlayStation 5 / 4 / Nintendo Switch | pc / linux / mac / xbox-series / xbox-one / xbox-360 / ps5 / ps4 / switch; unknown names dropped |
| copy `platform` | for an Xbox or Game Pass source that lists an Xbox platform, that platform (Series before One); otherwise `pc` |
| `platforms` (all mapped) | union into `Game.platformsAvailable` |
| `name` | `title` |
| `sortingName` | `sortTitle` (lowercased) when present |
| `genres` | `genres` |
| `categories` + `tags` | `tags` (deduped, capped) |
| `releaseDate` `Y-M-D` | `releaseDate` at UTC midnight; unparseable → null |
| `steamAppId` when confidence `exact` | `externalIds.steamAppId` |
| `playniteId`, `providerGameId`, `sourceName`, `lastActivity`, `hidden`, `isInstalled` | `copy.playnite.*` (`isInstalled` missing → `false`) |
| `playtimeSeconds` | **not written** since 2026-11-28 (read and validated, then ignored; a new copy gets the schema default 0). A copy imported before keeps the number it has. |
| *(derived)* | `copy.playnite.installedChangedAt`: the import time at which `isInstalled` last flipped (either way); `null` until it first does. Filling a copy imported before the field existed (unknown → a value) is not a flip. |

## Matching (one Game, many copies)

For each entry, in order:
1. A household copy with the same `playniteId` → **update** that copy.
2. A household game with the same `steamAppId` → **addCopy**.
3. A household game with the same **normalized title** → **addCopy**. Normalizing means:
   lowercase, drop ™®©, `&` → `and`, strip everything but letters and digits.
   "Director's Cut" stays distinct from the base game.
4. Otherwise **create**. Two entries in one file that share a normalized title become one
   Game with two copies.

Re-importing the same file is a no-op: 0 create, 0 addCopy, everything `unchanged`.

## Per-user state (the importing user's `GamePlayer`)

- **On first creation of the row:**
  - shelf: `playing` if any of the game's Playnite copies is installed (Playing means
    "installed on the laptop, ready to go" — `TASTE_MODEL.md`); otherwise `backlog`.
    **Changed 2026-11-28:** until then a game with playtime and no install went to
    `on-hold`, which made playtime a signal the taste model says it is not. Recent
    `lastActivity` no longer means playing (changed 2026-09-25).
  - `favorite` from Playnite
- **Hours: none** (changed 2026-11-28, following `TASTE_MODEL.md` "Hours are not a signal").
  The import no longer sums playtime into `hoursPlayed`, no longer writes `hoursPlayed` /
  `hoursSource` on a new or an existing row, and a difference in playtime alone is not an
  **update** (it is `unchanged` and causes no write). Until then the preview's "Updated"
  count was mostly playtime changes (178 of them in Chef's library). Hours already stored
  are left as they are.
- `lastPlayedAt` = the later of the existing value and the newest `lastActivity`.
- After creation, an import **never changes favorite**, and changes the shelf only as
  §Installed → Playing below says. Hours and ratings are never touched by that rule.

## Installed → Playing (built 2026-09-25)

Chef, 2026-09-25: Playing = "installed on the laptop, ready to go", so Playing follows
Playnite's `isInstalled`. **Caveat: Playnite only judges what it knows** — he adds a few
Android and Switch games by hand, and the import must not kick them out of Playing.

After every import (upload or Nextcloud drop — both run `runCommit.js`), for every household
game the importing user has a `GamePlayer` row for (`importPlanner.js` `installDecision`):

1. **Move to Playing:** any of the game's Playnite copies is installed AND the shelf is
   `backlog`, `on-hold` or unshelved → `playing`. Never from `finished`, `abandoned`,
   `wishlist` or a custom shelf (reinstalling a finished game is not a claim he's back in it).
2. **Move to Backlog** (Chef, 2026-10-09 — replaced the 2026-09-25 "flag, never move"
   rule and its "how did it end?" question): the shelf is `playing` AND the game has at
   least one Playnite copy AND **each** Playnite copy is known to be not installed → `backlog`.
   A copy whose `isInstalled` is still unknown (imported before the field existed and not in
   this file) never counts as uninstalled. **A non-Playnite copy does not keep it on
   Playing** — Chef: "I don't track Android installs on GameGeek, so it should pop it back
   … regardless."
3. A game with **no Playnite copy** is never moved (Playnite knows nothing about it).
4. **Playing by hand sticks.** Putting a game on Playing yourself (`setGameState`, a logged
   session, or the old "Still playing" answer) stamps `GamePlayer.installFlagDismissedAt`.
   The import does not move it to Backlog again until some copy's `installedChangedAt` is
   newer — i.e. it was installed, then uninstalled again.
5. A leftover `installFlag` from the old rule is cleared (by the move, or on its own when
   the game is installed again). The import never sets the flag any more.
   `resolveInstallFlag` and `needsDecision` stay in the gateway for old tabs; since
   2026-11-29 the app shows no banner and no Cleanup switch for them (any shelf change
   clears a leftover flag; `OVERNIGHT_2026-11-29.md`).
6. Idempotent: the same export twice changes nothing the second time. Every write repeats
   its condition in the Mongo filter (the from-shelf list, `shelf: 'playing'`, the manual
   stamp) and carries `userId` + `householdId`.

Gateway: `GameCopy.installed` (null for a non-Playnite copy or an unknown one),
`GameMyState.installFlag` / `installFlagAt`, `resolveInstallFlag(gameId, action)` with
`finished | on-hold | abandoned | still-playing`, plus `undo` (the toast's way back: Playing +
flagged again, refused unless the game is Playnite-only and uninstalled everywhere).
`GameFilterInput.needsDecision` and `GameFacets.needsDecision` (the caller's flags; the
facet excludes its own filter). UI: "Installed" on the copy. (The detail sheet's "Not installed
anymore — how did it end?" banner and the Cleanup filter's switch were removed from the
app on 2026-11-29; the gateway side stays.)

**A manual move sticks** (Chef, 2026-09-25: "I agree it stays"). Promotion to Playing
happens only at the **moment** a copy becomes installed: an existing copy flipping from
not installed to installed, or a new copy that arrives installed on an existing game (a
game the import creates takes its shelf from the creation rule). The first recording of an
unknown install state is not a transition. After a promotion, a shelf Chef picks by hand
stays on every later import. Pinned in `test/playnite.installed.test.js`, "promotion
happens only at the moment a copy becomes installed".

## Catalog fields on re-import

Fill only what is empty (genres, release date, steamAppId, platformsAvailable union).
Never overwrite the title or any field someone edited.

## Hidden, removed, deleted, invalid

- **Hidden in Playnite** (Chef, 2026-10-09: DLC entries he hid kept showing up). A hidden
  entry is never created or added as a copy. An already-imported copy that is now hidden
  is **removed**: `$pull`ed off a game that keeps other copies, or — when it was the
  game's last copy — the game is deleted with every household member's `GamePlayer` row.
  The delete is guarded in its filter (no copy outside the hidden set), so a Switch copy
  added since the plan was read keeps the game. Counted as `removedHidden` (entries) and
  `gamesRemoved` (games). Unhidden later, it comes back like any new entry. There is no
  override: the manual upload's "Include N games hidden in Playnite" switch
  (`includeHidden`) was removed 2026-11-28; the preview now only says how many hidden games
  are left out.
- **Deleted in GameGeek** (Chef, 2026-10-09: "remember the delete"). The gateway's
  `deleteGame`, and `updateGame` dropping a Playnite copy, write a `PlayniteTombstone`
  (`gamegeek.playnitetombstones`, `@geeksuite/schemas/gamegeek/playniteTombstone`) per
  playniteId. The import never creates or adds a copy for a tombstoned playniteId again:
  `skippedDeleted`.
- **Restore** (SUITE_REVIEW_2026-11 S-D1, 2026-11-16). Delete stays household-wide but is
  recoverable. `deleteGame` first writes a `DeletedGame` row (`gamegeek.deletedgames`,
  same shared module) holding the raw catalog row and **every** member's `GamePlayer`
  row (shelf, rating, review, notes, playthroughs, stored sessions), then tombstones the
  Playnite copies with `reason: 'game-deleted'` and `deletedGameId`, then deletes. A
  manual-only game gets a snapshot too (it has no tombstone). `updateGame` dropping a
  copy writes `reason: 'copy-removed'`; rows from before have `reason: null`.
  Settings → **Deleted games** (`deletedGames`) lists snapshots plus every tombstone no
  snapshot covers. **Restore** (`restoreDeletedGame`) re-inserts the game with the same
  `_id` and Playnite copies, re-creates each member's row, and clears the tombstones, so
  the next import treats the game normally. For an entry with no snapshot (deleted before
  2026-11-16, or a copy removed by hand) Restore only clears the tombstone: the next
  import re-creates the game or copy fresh, with no shelves or ratings, and the list says
  so. Restore refuses (CONFLICT, nothing changed) if the game id or one of its Playnite
  copies is already back in the library. The hidden-in-Playnite removal above keeps no
  snapshot: unhiding brings the game back without its old shelves and ratings.
- **The preview and the commit toast say what an import takes away** (finding 6,
  2026-11-16): `movedToBacklog`, `removedHidden` and `gamesRemoved` show as a warning
  above the preview counts and in the commit toast (and `gamesRemoved` in the auto-import
  line), so a destructive import is never silent.
- A household Playnite copy whose `playniteId` is **not in the file** is counted as
  `notInFile` and listed. It is **never deleted**: a partial export must not wipe the
  library.
- An entry that fails validation is counted as `invalid` and skipped. It is never fatal.

Every entry lands in exactly one bucket:
`create + addCopy + update + unchanged + skippedHidden + removedHidden + skippedDeleted + invalid = total`.
`movedToPlaying`, `movedToBacklog` and `gamesRemoved` sit outside that sum.

## Profile

`GameProfile.playnite = { lastImportAt, lastGeneratedAtUtc, lastTotal, lastSource }`,
exposed on `gameProfile` so Settings can say "Last imported … from an export made …".
`lastSource` is `'upload'` or `'folder'` (added with the folder import, below) — which
front door produced the most recent import.

## Folder import — the Nextcloud drop (built 2026-09-25)

Chef's Playnite exporter writes automatically, same filename every time, into
`/mnt/NextCloud/data/Files/gamegeek-import/<username>/playnite-library.json` on the host —
a Nextcloud **desktop-client** sync folder, never touched or renamed by GameGeek (ghost
files in the Nextcloud UI otherwise). The compose mount brings the parent in read-only at
`/playnite-drop`. No env var is required in production: the watcher turns on when
`PLAYNITE_DROP_ROOT` is set OR `/playnite-drop` exists, so the mount alone is enough;
`PLAYNITE_DROP_DISABLED=1` is the kill switch.

- **Folder → user.** Every subfolder of the root is a user, matched case-insensitively
  against username or email in basegeek's `userGeek.users` (the same approach as
  FitnessGeek's `DOCS/BODY_COMPOSITION_INTAKE.md` §11.1). A new user's folder is picked up
  without a restart; an unknown folder name is warned about once and skipped.
- **When it runs:** a full scan at boot (after Mongo connects — the correctness
  guarantee, since a watcher can't see files that arrived while the app was down),
  `fs.watch` on the root (for a new user's folder) and on each known user folder, and a
  rescan every 15 minutes as a safety net. All three feed one queue, so files import one
  at a time.
- **Stability.** A file is only read once its size and mtime are unchanged across two
  checks at least 5s apart, AND the settled bytes parse as JSON — Nextcloud writes files
  in place, so a half-written file is retried on the next pass, never ledgered as failed.
- **The ledger** is `PlayniteDropFile` (`gamegeek.playnitedropfiles`,
  `@geeksuite/schemas/gamegeek/playniteDropFile`), one row per `(userId, relPath)`,
  upserted in place — the drop folder always has the same filename, so this is "the
  current state of that slot", not a log of every scan:
  - Same `sha256` at the same slot as last time → a cheap no-op (`unchanged`); this is
    what makes every 15-minute rescan of an untouched export a single read.
  - Same `sha256` already imported under some other path → `skipped-duplicate`.
  - `generatedAtUtc` no newer than the profile's `playnite.lastGeneratedAtUtc` →
    `skipped-older` — an older export never overwrites a newer one.
  - Otherwise the import runs — **exactly** this endpoint's commit path
    (`playnite/runCommit.js`, shared with the upload route; hidden games are never
    imported) — and the row becomes `imported`, with the plan's `counts`.
  - A parse or commit failure is ledgered `failed` with the error message, and is not
    retried until the file's `sha256` changes (retrying identical bytes reproduces the
    identical failure).
- **Serialization.** The upload route and the folder watcher share one process-wide mutex
  (`playnite/importLock.js`), so an upload landing mid-drop-import can't interleave writes
  with it.
- **Status:** `GET /api/import/playnite/drop/status` (auth, scoped to the caller) →
  `{ enabled, watching, folder: 'gamegeek-import/<username>/', lastFile: {name, status,
  processedAt, generatedAtUtc, counts, error} | null }`. The Settings card shows a line
  under the manual upload (still the fallback either way): watching + last import, a
  quiet skipped/failed note, or nothing when the importer isn't enabled.
- Not built: a push-with-token path from the exporter — the Nextcloud drop replaces it.

## Later

- **Metadata and covers come from Steam, IGDB and RAWG** (Chef's pick, 2026-09-25). A
  separate enrichment pass fills empty fields only, never overwriting anything someone
  edited:
  - Steam appdetails (keyless) for games with an exact `steamAppId`.
  - IGDB (Twitch client credentials) as the main source for the rest, since it covers every
    store and maps cross-store ids through `external_games`.
  - RAWG (API key) as a fallback when IGDB has no match.
  - Covers are cached locally through `coverFetch`'s allow-list, like today.
