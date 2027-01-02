# heroic-export

Writes GameGeek's library file (`playnite-library.json`,
`apps/gamegeek/DOCS/PLAYNITE_IMPORT.md`) on a Linux machine, where Playnite
does not run. GameGeek is unchanged: the file lands in the same Nextcloud drop
folder and its watcher imports it as before.

## What it reads

| Store | From | Knows |
|---|---|---|
| Epic, GOG | Faugus, asked at each run through its own `read_epic_library` / `read_gog_library` (it keeps no list on disk), and its `installed.json` files | what is owned, what is installed |
| Epic, GOG, Amazon | Heroic's `~/.config/heroic/store_cache/*_library.json` and each store tool's `installed.json`, when Heroic is there | what is owned, what is installed |
| Steam | `steamapps/appmanifest_*.acf` in every Steam library folder | what is installed only |
| Games added to Heroic by hand | `~/.config/heroic/sideload_apps/library.json` | what is installed |
| Games set up in Faugus | `~/.local/share/faugus-launcher/games.json` | what is installed (by the store's id when Faugus has it, else by title) |
| Xbox, Game Pass, Ubisoft, Battle.net | nothing on Linux | carried forward from the last file |

Faugus and Heroic on the same store are merged: every game either has,
installed if either says so. Either alone is enough for Epic and GOG; Amazon's
list comes only from Heroic, and refreshes only when Heroic is opened.

No dependencies (Node 20+, and Faugus's Python package for its two lookups).
The only network use is those two lookups, which are the calls Faugus makes
when it shows a store's library, with the sign-in Faugus holds.

## Rules

- **The last file is the base.** A game it holds keeps its `playniteId` and
  everything Playnite said of it; only `isInstalled` (and `modified`, when that
  flips) follows the launchers. That is why GameGeek updates the copy it has
  and does not add a second. Without a base the run is refused. A copy of the
  last file written is kept in `~/.local/share/gamegeek-export/last-good.json`
  and is the base when the drop file is gone or empty.
- **A new game** gets an id made from its store and the store's id, the same
  on every run.
- **A store nothing here sees** is carried forward, not installed, unless
  Heroic or Faugus has the game set up by hand under the same title (as
  GameGeek compares titles). A game set up by hand counts as installed
  whatever its store says. One no entry answers to is an entry of its own,
  with no store. A store's own client (Battle.net, EA App, Amazon Games) is
  not a game; what is installed inside such a client is not seen.
- **A store whose list is unreadable, or under 80% of what the base had**, is
  left exactly as the base has it, with a warning. A Heroic update that moves
  its files cannot empty the library.
- **Steam** is never judged by size: a Steam game that is not installed is
  still owned. A Steam game bought and never installed is not seen.
- Add-ons (`install.is_dlc`), redistributables and Steam's runtimes are not
  games. Neither is an Epic extra (an art book, a soundtrack): an entry its
  `legendary/metadata` file files under `digitalextras`.
- **A game added to Faugus by hand that points into a folder a store tool
  installed** is that store's game, whatever title it was given in Faugus.
- The file is written only when the games changed.

## Running it

```
node tools/heroic-export/export.mjs --dry-run          # say what would change, write nothing
node tools/heroic-export/export.mjs --preview /tmp/x.json   # write the file somewhere else
node tools/heroic-export/export.mjs                    # write the drop file (GameGeek imports it)
node --test tools/heroic-export/
```

The drop file is `~/Nextcloud/Files/gamegeek-import/<the one user folder>/playnite-library.json`;
`--out` or `GAMEGEEK_EXPORT_OUT` names another. `HEROIC_CONFIG_DIR` and
`STEAM_DIR`, `FAUGUS_DATA_DIR` and `FAUGUS_CONFIG_DIR` move the sources.

## Making it automatic

```
ln -s ~/Projects/GeekSuite/tools/heroic-export/systemd/gamegeek-export.{service,path,timer} ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now gamegeek-export.path gamegeek-export.timer
journalctl --user -u gamegeek-export.service     # what each run said
```

The path unit runs the export when Heroic's library or install files, or
Steam's install folder, change; the timer runs it at sign-in and daily. Undo:
`systemctl --user disable --now gamegeek-export.path gamegeek-export.timer`.
The units run the script from this checkout.
