# GeekSuite Runbook — How This Machine Actually Works

Operational context: the box, the containers, the databases, the edge, CI/CD, deploy/rollback,
local dev, the mobile harness, tests, and known failure modes. `DOCS/CONTEXT.md` is the SSO
architecture reference (auth flows, cookies, migration status) — this document is everything
else: what runs, where, on what port, and what breaks.

Compiled 2026-09-05 from the repo (`DOCS/*.md`, `DEPLOY.md`, `ARCHIVE/STATUS.md`, every
`apps/*/docker-compose.yml` and app `CONTEXT.md`, `.github/workflows/*.yml`) and from this box
(`docker ps`, `docker network ls`, the nginx configs at
`/mnt/Media/Docker/nginx/config/sites-available/`). Every number below either came from a file
(named inline) or from a command run during this pass (also named). Where the repo's own docs
disagree with what the box actually runs, both are stated and the disagreement is flagged.

**A live multi-agent work session was in flight while this was written** (see
`DOCS/ARCHIVE/BURN_QUEUE.md`) — the working tree had ~20 modified files and several new, uncommitted
packages (`packages/logger`, `packages/schemas`, `packages/utils`, `tools/`). **Update
2026-09-05, later the same session:** all four landed and are committed (waves 1–7,
`DOCS/ARCHIVE/BURN_QUEUE.md`); the specific "uncommitted package" caveats below are stale. The general
warning stands, though — the burn is still running (`DOCS/ARCHIVE/BURN_QUEUE.md` "Running") and the tree
may be dirty again by the time you read this. Test counts here are the last CI/STATUS-verified
numbers; a local run against a dirty tree may differ. Run `git status --short` before trusting
any number in this doc as current.

---

## 1. The box

| | |
|---|---|
| Hostname | `server` |
| Primary LAN IP | `192.168.1.17` (`hostname -I`) — every nginx `proxy_pass` and every app's Mongo URI point here |
| Public domain | `clintgeek.com` (+ `fussymonkey.dev`, `rallycenter.org` on the same nginx, unrelated to GeekSuite) |
| Reverse proxy | container `NGINX` (image `nginx`), ports 80/443 |
| Suite containers' shared Docker network | `datageek_network` (bridge, external, created once — every `docker-compose.yml` in `apps/*` declares it `external: true`) |
| Exception | `startgeek` has no `networks:` key in its compose file, so it sits on its own auto-created `startgeek_default` bridge, not `datageek_network`. It doesn't need the shared network — it's a static frontend that talks to basegeek over public HTTPS, not `host.docker.internal`. |
| Other Docker networks on the box | many, unrelated to GeekSuite (`nextcloud_default`, `jellyfin_default`, `rallycenter-*`, `portainer_default`, etc. — `docker network ls`, run 2026-09-05) |
| Box also runs | Jellyfin, Sonarr/Radarr/Prowlarr/Bazarr/SABnzbd, Nextcloud, Home Assistant, Portainer, Vaultwarden, Duplicati, a Rally Center preview/dev stack, Grafana, and other non-suite services — `docker ps`, same pass. Don't assume every container on this box is GeekSuite. |

---

## 2. The apps

One row per app. Ports are **host → container**. "Gateway-owned data" means the app's actual
CRUD lives in `apps/basegeek/packages/api/src/graphql/<app>/` and the local backend is a thin
SSO/static-file shell (see `DOCS/CONTEXT.md` and each app's own `CONTEXT.md`).

| App | Public host | Container | Image | Port | Healthcheck | Frontend | Backend |
|---|---|---|---|---|---|---|---|
| basegeek | `basegeek.clintgeek.com` | `basegeek` | `ghcr.io/clintgeek/basegeek:latest` | 8987→8987 | none in compose; app serves `GET /api/health` | Vite 5 + React (`packages/ui`) | Node + Express (`packages/api`) |
| bookgeek | `bookgeek.clintgeek.com` | `bookgeek` | `ghcr.io/clintgeek/bookgeek:latest` | 1800→1800 | `wget --spider http://localhost:1800/api/health` | Vite + React + Tailwind + shadcn/ui (`web/`) | Node + Express (`api/`), `node:20-alpine` in `Dockerfile` — `apps/bookgeek/DOCS/CONTEXT.md`'s runtime line was corrected to node:20 2026-09-05 (`70eb36e`); no longer contradicts the shipped image |
| todogeek | `todogeek.clintgeek.com` | `todogeek` | `ghcr.io/clintgeek/todogeek:latest` | 5005→5005 | `wget --spider http://127.0.0.1:5005/` (root, not `/api/health`, though that route exists) | Vite + React + MUI 7 | Node + Express, thin — SSO proxy + `/api/me` + `/api/health` + static only; all task/habit/collection data is gateway-owned |
| fitnessgeek | `fitnessgeek.clintgeek.com` (+ `food.`) | `fitnessgeek` | `ghcr.io/clintgeek/fitnessgeek:latest` | 4080→3001 | none in compose; app serves `GET /health` and `GET /api/health` | Vite + React | Node + Express — hybrid: verifies JWT locally with shared `JWT_SECRET` (see `DOCS/SSO_OVERVIEW.md`) as well as proxying auth to basegeek |
| flockgeek | `flockgeek.clintgeek.com` | `flockgeek` | `ghcr.io/clintgeek/flockgeek:latest` | 5001→5001 | none in compose; app serves `GET /api/health` | Vite + React | Node + Express — owns its own Mongoose models (birds, egg production, meat runs) directly, not fully gateway-owned |
| notegeek | `notegeek.clintgeek.com` (+ `notes.`) | `notegeek` | `ghcr.io/clintgeek/notegeek:latest` | 9988→9988 | `wget --spider http://localhost:9988/` (root) | Vite + React | Node + Express — **two auth middlewares** (legacy Bearer-only + local DB, and a newer cookie-first one); see `DOCS/SSO_OVERVIEW.md` §NoteGeek |
| startgeek | `start.clintgeek.com` (canonical since 2026-09-05; `startgeek.clintgeek.com` 301-redirects there) | `startgeek` | `ghcr.io/clintgeek/startgeek:latest` | 3000→3000 | `node -e "fetch('http://localhost:3000')…"` | Vite 5 + React + Tailwind 3, standalone npm app (no pnpm workspace deps by design — see `TODO_ORDER.md` #5) | none — static build served by `serve` |
| newsgeek | `newsgeek.clintgeek.com` | `newsgeek` | `ghcr.io/clintgeek/newsgeek:latest` | 1830→1830 | `wget --spider http://localhost:1830/api/health` | Vite + React + MUI 5 (`frontend/`) | Node + Express (`backend/`): auth proxy, static, **ingest worker** (RSS/Atom/NWS polling) and purge. Reads and admin writes go through the gateway (`apps/newsgeek/DOCS/CONTEXT.md`) |
| geekday | `geekday.clintgeek.com` (deployed 2026-11-20) | `geekday` | `ghcr.io/clintgeek/geekday:latest` | 1840→1840 | `wget --spider http://127.0.0.1:1840/api/health` | Vite + React + MUI 5 (`frontend/`) | Node + Express (`backend/`): **no database**; serves the built page, proxies sign-in to basegeek, answers `/api/health`. Tasks come from the gateway (TodoGeek), the handwriting page is stored in NoteGeek (`DOCS/GEEKDAY_SPEC.md`) |
| mailgeek | none (no public host, by design) | `mailgeek` | `ghcr.io/clintgeek/mailgeek:latest` | `192.168.1.17:2525`→2525 (SMTP), `127.0.0.1:1850`→1850 (HTTP) | `wget --spider http://127.0.0.1:1850/api/health` | none; admin page is basegeek → Mail | Node + Express + `smtp-server`: the suite's outgoing mail relay. State in `apps/mailgeek/data/` (files, no database). Built 2026-12-06, go-live steps in `SUITE_TODO.md`; `apps/mailgeek/DOCS/CONTEXT.md` |
| storygeek | `storygeek.clintgeek.com` | `storygeek` | `ghcr.io/clintgeek/storygeek:latest` | 9977→9977 | `node -e "…/api/health…"` | Vite + React | Node + Express |

### Env vars required per app

Compiled from each `docker-compose.yml` `environment:`/`env_file` plus `process.env.X` greps
of each app's backend source. Names only — no values were read or printed.

- **basegeek** (`apps/basegeek/.env.example` is populated — the only app with a filled-in example):
  `PORT`, `UI_PORT`, `JWT_SECRET`, `JWT_REFRESH_SECRET`, `JWT_EXPIRES_IN`, `REFRESH_TOKEN_EXPIRES_IN`,
  `NODE_ENV`, `MONGO_INITDB_ROOT_USERNAME`, `MONGO_INITDB_ROOT_PASSWORD`, `MONGODB_URI`,
  `MONGODB_DB_NAME`, `MONGODB_TEST_URI`, `MONGO_BASE_URI`, `USERGEEK_MONGODB_URI`,
  `AIGEEK_MONGODB_URI`, `REDIS_URL`, `POSTGRES_HOST`, `POSTGRES_PORT`, `POSTGRES_USER`,
  `POSTGRES_PASSWORD`, `POSTGRES_DB`, `POSTGRES_URL`, `INFLUXDB_URL`, `INFLUXDB_ORG`,
  `INFLUXDB_BUCKET`, `INFLUXDB_TOKEN`, `INFLUXDB_SETUP_USERNAME`, `INFLUXDB_SETUP_PASSWORD`,
  `INFLUXDB_ADMIN_TOKEN`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`,
  `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET`, `SPOTIFY_REDIRECT_URI`,
  `KEY_VAULT_SECRET` (shared with fitnessgeek, see below), `VAPID_PUBLIC_KEY`,
  `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `AI_CACHE_MAX_ENTRIES`, `AI_CACHE_TTL_MS`, `WEATHER_LAT`,
  `WEATHER_LON`, `SSO_COOKIE_DOMAIN`, `CSRF_GUARD` (`off|report`, all seven backends,
  2026-09-02), `CSRF_TOKEN` (`off|report|enforce`, basegeek only, 2026-09-05 — default/current
  `report`; see `DOCS/CONTEXT.md` "CSRF: the double-submit token"), `LOG_LEVEL`,
  `ONNX_RUNTIME_WEB_ONLY`, `JEST_MONGOD_STATE_FILE` (test-only)
- **bookgeek**: `API_PORT`, `LIBRARY_PATH`, `COVERS_PATH`, `TEMP_PATH`, `ADDME_PATH`,
  `MONGODB_URI`, `BASEGEEK_MONGODB_URI`, `JWT_SECRET`, `BASEGEEK_URL`, `BOOKGEEK_PUBLIC_URL`,
  `PUBLIC_BASE_URL`, `PUBLIC_URL`, `GOOGLE_BOOKS_API_KEY`,
  `CALIBRE_EBOOK_CONVERT_BIN`, `CALIBRE_EBOOK_META_BIN`, `DEVICE_BASKET_TTL_MINUTES`,
  `KINDLE_ENABLED`, `KINDLE_UI_COOKIE_SECRET`, `KINDLE_UI_PIN`, `KINDLE_UI_TO_EMAIL`,
  `KINDLE_UI_USER_ID`, `LOG_LEVEL`, `NODE_ENV`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`,
  `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM_EMAIL` (`emailService.js`; without all of these
  set, send-to-kindle reports "unconfigured")
- **todogeek**: `DB_URI`, `JWT_SECRET`, `BASEGEEK_URL`/`BASE_GEEK_URL`, `GATEWAY_URL`, `PORT`,
  `APP_NAME`, `CORS_ORIGINS`, `LOG_LEVEL`, `NODE_ENV` — VAPID keys are **not** local; they live
  in basegeek's env (`DOCS/REMINDERS.md`)
- **fitnessgeek**: `MONGODB_URI`, `JWT_SECRET` (verified locally; `JWT_REFRESH_SECRET` is
  **not** read anywhere in this backend, despite appearing in its `.env.production` —
  DEPLOY.md "Shared secrets across apps" already documents it as basegeek-only, this list
  was just out of step with that), `BASEGEEK_URL`/`BASE_GEEK_URL`,
  `REDIS_URL`, `KEY_VAULT_SECRET` (basegeek's value, copied by line — encrypts the Garmin
  password, added 2026-09-05, see `DEPLOY.md` "Shared secrets across apps"), `AI_GEEK_API_KEY`,
  `USDA_API_KEY`, `NUTRITIONIX_APP_ID`, `NUTRITIONIX_API_KEY`,
  `OPENFOODFACTS_API_URL`, `CALORIENINJAS_API_KEY`, `FATSECRET_CLIENT_ID`,
  `FATSECRET_CLIENT_SECRET`, `INFLUXDB_HOST`, `INFLUXDB_PORT`, `INFLUXDB_USERNAME`,
  `INFLUXDB_PASSWORD`, `INFLUXDB_DATABASE`, `INFLUXDB_PROTOCOL`, `LOCAL_AUTH_COOKIE_DOMAIN`,
  `MAX_SANITY_RESULTS`, `USER_PREFERENCE_LIMIT`, `LOG_LEVEL`, `PORT`, `NODE_ENV`, `APP_NAME`,
  `CORS_ORIGINS`
- **flockgeek**: `MONGODB_URI`, `JWT_SECRET`, `BASEGEEK_URL`, `CORS_ORIGIN`, `SEED_OWNER_ID`,
  `PORT`, `APP_NAME`, `LOG_LEVEL`, `NODE_ENV`
- **notegeek**: `DB_URI`, `MONGODB_URI`, `JWT_SECRET`, `JWT_EXPIRE`/`JWT_EXPIRES_IN`,
  `BASEGEEK_URL`, `USERGEEK_API_URL`, `PORT`, `LOG_LEVEL`, `NODE_ENV`
- **startgeek** (`.env.example` populated; **no `.env.production` on the box** — it needs none,
  it's a static build that calls basegeek's public URL): `VITE_GRAPHQL_API_URL`,
  `VITE_BASEGEEK_URL`, `VITE_BASEGEEK_PROXY` (dev-only, optional)
- **thinggeek**: `MONGODB_URI`, `BASEGEEK_URL`, `BASEGEEK_TIMEOUT_MS`, `CORS_ORIGINS`, `CSRF_GUARD`,
  `FILES_PATH` (compose), `PURGE_DISABLED`/`PURGE_AUTORUN`, `LOG_LEVEL`, `PORT`, `NODE_ENV`, and
  **`THINGGEEK_VAULT_KEY`** (+ optional `THINGGEEK_VAULT_KEY_VERSION`, `THINGGEEK_VAULT_KEYS_RETIRED`,
  `ATTIC_RP_ID`, `ATTIC_ORIGINS`) — the Attic's key, thinggeek ONLY, never basegeek (§15)
- **geekday** (`apps/geekday/.env.example`; no database, no `JWT_SECRET`): `BASEGEEK_URL`, `BASEGEEK_TIMEOUT_MS`, `CORS_ORIGINS`, `CSRF_GUARD`, `LOG_LEVEL`, `PORT`, `NODE_ENV`
- **storygeek**: `DB_URI`, `JWT_SECRET`, `BASEGEEK_URL`, `BASEGEEK_JWT_TOKEN`,
  `STORYGEEK_FREE_ONLY`, `STORYGEEK_GM_PROVIDER`, `STORYGEEK_GM_MODEL`, `STORYGEEK_GM_FALLBACKS`,
  `STORYGEEK_AUX_PROVIDER`, `STORYGEEK_AUX_MODEL`, `STORYGEEK_TEST_TOKEN` (test-only),
  `AI_GEEK_API_KEY`, `CORS_ORIGINS`, `PORT`, `LOG_LEVEL`, `NODE_ENV`

Shared-secret vars (`JWT_SECRET`, Mongo root creds) must be rotated across every app's
`.env.production` in the same deploy window — see `DEPLOY.md` "Shared secrets across apps".

### Data volumes

| App | Volumes | Note |
|---|---|---|
| basegeek | `./data/{mongodb,influxdb,influxdb-config,redis,postgres}` bind-mounted under `apps/basegeek/` | These four containers (`datageek_mongodb`, `datageek_influxdb`, `datageek_redis`, `datageek_postgres`) are defined in `apps/basegeek/docker-compose.yml` alongside the app itself — basegeek's compose file **is** the datastore compose file for the whole suite |
| bookgeek | `/mnt/extra_space/books` → `/data/library`, `/mnt/extra_space/books/temp` → `/data/temp`, `/mnt/extra_space/books/addMe` → `/data/addMe` | `COVERS_PATH=/data/covers` is set as an env var but **no volume mounts `/data/covers`** — the host actually has `/mnt/extra_space/books/covers` sitting unmounted right next to the mounted `library` tree. Verify whether covers persist (they may be living inside the container's writable layer, lost on recreate) before relying on this path. |
| todogeek, fitnessgeek, flockgeek, notegeek, startgeek, storygeek | none declared | Stateless containers — their state lives in the shared Mongo/Redis/Influx (via `MONGODB_URI`/`DB_URI`) or is fully gateway-owned in basegeek |

### `.env.production` present on the box (filenames only, not read)

basegeek, bookgeek, todogeek, fitnessgeek, flockgeek, notegeek, storygeek all have one.
**startgeek does not** — consistent with it needing no server-side secrets.

---

## 3. The databases

All five live in `apps/basegeek/docker-compose.yml` (basegeek's compose file doubles as the
suite's datastore compose file) and share `datageek_network`.

| Container | Image | Host port → container port | Used for |
|---|---|---|---|
| `datageek_mongodb` | `mongo:latest` | 27018 → 27017 | Primary store — `userGeek` (central auth, `DOCS/SSO_OVERVIEW.md`), per-app databases for gateway-owned data, plus direct connections from todogeek/fitnessgeek/flockgeek/notegeek/storygeek's own `MONGODB_URI`/`DB_URI` |
| `datageek_postgres` | `postgres:15` | 55432 → 5432 | basegeek's AI config + related tables (README.md "Infrastructure") |
| `datageek_redis` | `redis:latest` | 6380 → 6379 | Session caching, rate limiting, refresh-token rotation state |
| `datageek_influxdb` | `influxdb:1.8` | 8086 → 8086 | Time-series — Garmin health metrics (fitnessgeek), basegeek request metrics |
| `datageek_embeddings` | `ollama/ollama:0.35.0` (pinned; no Watchtower label) | **none** — reachable only on `datageek_network` at `http://datageek_embeddings:11434` | Local text embeddings (`mxbai-embed-large`, 1024 dims, since 2026-10-01; was `nomic-embed-text`, 768) for NoteGeek's meaning-based search. Notes never leave the box. Kept loaded (`OLLAMA_KEEP_ALIVE=-1`), only one model at a time (`OLLAMA_MAX_LOADED_MODELS=1` — asking for the other one swaps it in, cold), capped `mem_limit: 1536m` (was `1g`; mxbai is ~700 MB resident), `cpus: 2`; 0% CPU idle; ~0.05–0.2 s per warm query, ~3.5 s per passage to index on this box (so indexing is background work; a model change re-embeds the library — Chef's ~100 passages ≈ 6–7 min). Models live in `apps/basegeek/data/ollama` (re-downloadable: `docker exec datageek_embeddings ollama pull mxbai-embed-large`). Added 2026-09-30. Start/recreate ONLY it: `cd apps/basegeek && docker compose up -d --no-deps embeddings` |

Mongo's LAN address is `192.168.1.17:27018` — this is the value every app's `MONGODB_URI`/
`DB_URI` should resolve to in production (confirmed in `DOCS/SSO_OVERVIEW.md` and the
`.env.example` template; no `.env.production` values were read to confirm per-app).

---

## 4. The edge (nginx)

| | |
|---|---|
| Container | `NGINX` (image `nginx`), compose at `/mnt/Media/Docker/nginx/docker-compose.yml`, ports 80/443 |
| Config paths | `sites-available/*.conf` bind-mounted read-only from `/mnt/Media/Docker/nginx/config/sites-available/` on the host; `nginx.conf` does `include /etc/nginx/sites-available/*.conf` directly — **there is no `sites-enabled` symlink step**, every `.conf` file in that directory is live |
| Cert | Wildcard `_.clintgeek.com_ssl_cert_combined.cer` at `/etc/nginx/certs/`, renewed by the `ACME2` container (`neilpang/acme.sh`, its own IONOS DNS API account, separate from `ACME` which handles `rallycenter.org`) |
| Adding a host | Drop a new `clintgeek.com_<name>.conf` in the host's `sites-available/` directory (server blocks for 80 + 443, `proxy_pass http://192.168.1.17:<port>`), then reload |
| Reload command | Not written down anywhere in the repo or nginx config; the standard is `docker exec NGINX nginx -s reload`. `ACME2`'s `--reloadcmd` also sends a SIGHUP to `NGINX` via the mounted Docker socket after a cert renewal — same effect. |

**geekday vhost** (`/mnt/Media/Docker/nginx/config/sites-available/clintgeek.com_geekDay.conf`, outside this repo): its `/graphql` location sets `client_max_body_size 12m` and 90 s proxy timeouts (`proxy_read_timeout` / `proxy_send_timeout`), for handwriting-page saves through the gateway. Recorded here from the GeekDay spec work; the file is not in git, so check it on the box.

Every suite app's site config proxies to `192.168.1.17:<app's host port>` (see the per-app
table in §2), and every one (except startgeek) also has a `/graphql` location proxied to
`http://192.168.1.17:8987/graphql` — the browser talks GraphQL to whichever app's own domain
it's on, and nginx routes it to basegeek.

---

## 5. CI/CD

Full design in `DOCS/CICD.md` — this is the as-shipped summary.

| Workflow | Trigger | Does |
|---|---|---|
| `.github/workflows/ci.yml` | PR → `main`, push → `main` (both skip `**/*.md`, `DOCS/**`, `LICENSE` via `paths-ignore`) | `test-basegeek` (jest, mongodb-memory-server), `test-bookgeek` (`node --test`), `test-notegeek` (vitest), `test-bookgeek-web`, `test-flockgeek`, `test-storygeek`, `test-fitnessgeek-web` (frontend vitest suites, added 2026-09-05), `test-basegeek-ui` (basegeek's admin console — `apps/basegeek/packages/ui` — first test suite that app has had, added 2026-09-05), `test-ui` (vitest, theme contrast), `test-utils`, `test-crypto-vault` (added 2026-09-05), `test-api-client`, `test-auth`, `test-logger`, `test-user` (four shared-package jobs added 2026-09-05, BURN_REVIEW #20 — `@geeksuite/api-client`, `@geeksuite/auth`, `@geeksuite/logger`, `@geeksuite/user` shipped real `test` scripts CI never ran), an `ink` step in the `shared` job (`packages/ink`, vitest, added 2026-11-25), `test-todogeek` (vitest), `test-startgeek` (`npm ci` + `npm test` — standalone app, own lockfile, no pnpm workspace install — 14 `node --test` cases over `src/lib/*.test.js`, added 2026-09-05), `test-backends` matrix (todogeek/fitnessgeek/flockgeek/storygeek/notegeek jest, `pnpm test`), `lint` (`pnpm -r lint`, errors gate/warnings don't), `syntax` (`node tools/syntax-check.mjs`, see below), `gql-audit` (`node tools/gql-arg-audit.mjs`, see below, added 2026-09-05), `boot-smoke` (`node tools/boot-smoke.mjs`, see below, added 2026-09-05), `build-frontends` matrix (8 apps, `npm run build`) |
| `.github/workflows/release.yml` | push → `main` (same `paths-ignore`), or `workflow_dispatch` with an optional single-app input | Matrix-builds and pushes every app with a root `Dockerfile` to `ghcr.io/clintgeek/<app>:{latest,sha-<short>,main}` |
| `.github/workflows/mobile-harness.yml` | push → `main`, PR → `main` (`paths`-scoped to `apps/**`, `packages/ui/**`, `tools/mobile-harness/**`, the workflow file itself) | Builds each app, serves `dist`, walks it with `tools/mobile-harness` at iPhone 14 (dark + light), fails on any tap target < 44px, readable text < 12px, sideways scroll, or page error. **Enforcing since 2026-09-05 14:54** (first green run; §8) — no longer report-only. **Sharded by app since 2026-09-30:** `mobile harness · app list` → one `mobile grammar · <app>` job per app in `tools/mobile-harness/lib/registry.mjs` (phone + desktop, 25-min cap, `fail-fast: false`) → the gate job `mobile grammar (iPhone 14, dark + light)`, which is the name the "Protect main" ruleset requires. Keep that name on the gate (§8). |

**A push to `main` = a deploy.** Release publishes new images; Watchtower on the box polls
GHCR and recreates any container whose digest changed, within ~5 minutes, no inbound access
from CI. `docker/watchtower/` mirrors the live config in-repo.

- **Watchtower**: `nickfedor/watchtower` (the `containrrr` upstream is stale — its API
  negotiation gets rejected), `network_mode: host` (the box had exhausted Docker's subnet
  pools — `DOCS/DOCKER_CLEANUP.md`), `WATCHTOWER_POLL_INTERVAL=300` (5 min),
  `WATCHTOWER_LABEL_ENABLE=true` (only containers with
  `com.centurylinklabs.watchtower.enable: "true"` are touched — every suite app has it),
  anonymous pulls (GHCR packages are public).
- **Landmine 1 — no RepoDigest after a local `build.sh` deploy.** `build.sh <app>` tags the
  locally built image `ghcr.io/clintgeek/<app>:latest` directly, so it has no RepoDigest.
  Watchtower compares registry digest to local digest to decide whether to update; with
  nothing to compare it logs `updated=0` and never pulls, even though CI published a newer
  image. Symptom: release workflow green, `docker ps` shows the container hours old. Fix, from
  the app directory: `docker compose pull <app> && docker compose up -d <app>`.
- **Landmine 2 — basegeek publishes last and lands one scan later.** Every push rebuilds and
  republishes all 8 images in the same `release.yml` matrix run, but basegeek's image finishes
  ~1 minute after the rest and so lands on the *next* Watchtower poll, not the same one
  (`DOCS/ARCHIVE/BURN_QUEUE.md`). After a push, expect the other 7 to update on one poll and basegeek on
  the poll after. A docs-only-looking push that "did nothing" to basegeek may just not have
  reached its scan yet.
- **Everything rebuilds on every push, whether it touched that app or not** — a
  bookgeek-only fix still restarts all 8 containers whose digest actually changed, and since
  every app calls basegeek, that one restarts too whenever anything ships (`ARCHIVE/STATUS.md`
  2026-09-05: "a bookgeek-only fix restarted bookgeek and basegeek").

Docs-only commits (`**/*.md`, `DOCS/**`, `LICENSE`) are excluded from both workflows'
`paths-ignore`, so they neither run CI nor trigger a rebuild/redeploy.

### Syntax gate (`syntax` job, added 2026-09-05)

`tools/syntax-check.mjs` (`pnpm check:syntax`) parses every `.js`/`.mjs`/`.cjs` file under
`apps/*/**` and `packages/*/**` (excluding `node_modules`, `dist`, `build`, `coverage`,
`.vite`, `out`, and macOS AppleDouble `._*` sidecar junk) and fails on the first file that
can't be parsed. It exists because on 2026-09-05 basegeek crash-looped in production:
`apps/basegeek/packages/api/src/graphql/todogeek/typeDefs.js` had an unescaped backtick
inside a `gql` template literal — a plain `SyntaxError` — and every jest suite stayed green
because none of them imported that module (fixed in `61d3109`, which also added a
`gatewaySchemaLoads` test). No test suite can be relied on to import every file in the repo;
this gate doesn't need to.

**How it works**: one child `node --check <file>` per file (capped at 2 concurrent, this box
runs other agents), letting Node's own nearest-`package.json` `type` resolution decide
CJS vs ESM per file — no manual grouping or `acorn` dependency needed. Runtime on the full
tree: ~20s. JSX (`.jsx`) is out of scope; Vite's build already gates JSX parse errors.
Point it at a fixture instead of the real tree with `SYNTAX_CHECK_DIR=<path> node
tools/syntax-check.mjs` (used to prove the gate against a scratch copy of a broken file
without touching the tree).

Caveat found while building this: `node --check` on a file with top-level `import`/`export`
syntax silently passes if there is **no** `package.json` anywhere in its ancestor chain (a
Node module-type-detection quirk) — irrelevant here since every real file's ancestor chain
always terminates at the repo root `package.json`, but it means a from-scratch fixture used
to test this gate needs its own `package.json` to behave like the real tree.

### GraphQL argument audit (`gql-audit` job, added 2026-09-05)

`tools/gql-arg-audit.mjs` (`pnpm check:gql`) catches the drift GraphQL itself will not report.
GraphQL rejects an undeclared *argument* loudly, but a key in a `variables` object that the
document never declared as a `$var` is **dropped in silence** — the request succeeds, the
dialog closes, the field is never written. flockgeek's `QuickHarvestEntry` sent
`source: "manual"` to `recordEggProduction` for the life of the feature and not one record
ever carried it; the Add Hatch Event dialog lost `hatchDate` the same way, and its unit test
*asserted* the payload — a frontend test cannot catch this class, because both sides of a
frontend test are the client.

It imports every `apps/basegeek/packages/api/src/graphql/*/typeDefs.js` (they import nothing
but `graphql-tag`, so no Mongo connection is opened), scans the `gql` template literals out of
every document under the seven frontend trees, and reports four things, all failures:

| Rule | Means |
|---|---|
| `undeclared-variable` | a `$var` used in the body with no variable definition |
| `unused-variable` | a variable definition never passed to a field — whatever the caller sets is discarded |
| `unknown-argument` | an argument, or a root field, the gateway schema does not declare |
| `undeclared-callsite-key` | a key in a `{ variables: { … } }` object the bound document declares no `$var` for — the silent one |

`--missing` adds an advisory list of schema arguments a document never passes (usually a
legitimately-unused optional, so it never fails); `--json` emits the findings machine-readably.

It knows the three call shapes the suite uses — Apollo hooks (`useMutation`), the client
directly (`apolloClient.mutate({ mutation, variables })`), and startgeek's hand-rolled
`gql(DOC, vars)` — and skips a `variables: someName` it cannot read the keys of rather than
guessing.

**The rule it enforces: a frontend field with no mutation argument is a bug.** Either the
gateway grows the argument or the input comes out of the form.

**What it does not check: the interior of an input object.** `input: SomeInput!` is one
argument, and the fields inside it are invisible to a static pass — especially when the
frontend passes `variables: { input: data }`, a name whose keys are built elsewhere. That gap
hid a live outage: fitnessgeek's Medications page sent `suggested_indications` inside
`FitnessMedicationInput`, which declared no such field, and *every* Add and Edit Medication
failed — not silently, since an unrecognized field on an input-object variable is a coercion
error graphql-js raises before the resolver runs, even when the value is `[]`. That class is
covered by `gatewayInputObjectParity.test.js` instead, which coerces the real payloads against
the real merged schema. A clean audit run means the root argument lists agree; it does not
mean an input object's fields do.

### Boot-smoke gate (`boot-smoke` job, added 2026-09-05)

`tools/boot-smoke.mjs` (`pnpm check:boot`) closes the other half of BURN_REVIEW #22: the
syntax gate and `gatewaySchemaLoads` catch parse-level failures, but nothing caught an
**import-time** failure (a missing export, a bad workspace path, a CJS/ESM interop error) or
a service booting without a required env var. For each of the seven backends
(`apps/{todogeek,fitnessgeek,flockgeek,notegeek,storygeek}/backend`, `apps/bookgeek/api`,
`apps/basegeek/packages/api`) it spawns `node --input-type=module -e "await
import('<module>')"` with an obviously-fake `KEY_VAULT_SECRET` (64 hex chars,
`'deadbeef'.repeat(8)`, satisfying crypto-vault's format check) and fake, never-listening
Mongo URIs (`mongodb://127.0.0.1:1/...` for `DB_URI`/`MONGODB_URI`/`BASEGEEK_MONGODB_URI`/
`AIGEEK_MONGODB_URI`/`MONGO_BASE_URI`) — no real database, no bound port, no docker. None of
the seven backends has a `SKIP_LISTEN`-style guard today, so per the task that drove this none
was added; instead each target is either the app's own `app.js` (todogeek, fitnessgeek,
storygeek — already split from `server.js` so it builds the Express app without connecting or
listening) or a documented **fallback** for the four apps with no such split:

| App | Target | Why |
|---|---|---|
| flockgeek | `routes/api.js` | No `app.js`; `server.js` builds+connects+listens inline with no guard. `routes/api.js` is the routes index pulling in all nine route modules. |
| notegeek | `routes/auth.js` | No `app.js`; `server.js`'s `start()` builds the whole app, connects, and listens inline. `auth.js` is the only route module notegeek has split out — health check, `/api/me`, and the SPA fallback are inline in `server.js` and **not** covered. |
| bookgeek | `routes/authRoutes.js`, `routes/importRoutes.js`, `deviceBasket.js` | `apps/bookgeek/api/src/server.js` is a ~2800-line monolith that connects and listens unconditionally (its own `test/csrfGuard.test.js` already documents this: *"server.js itself calls start() at import time ... so it cannot be imported here"*). These three routers are the only route logic bookgeek split out — the bulk of its routes (~2700 lines: books, profile, kindle, enrichment) live inline in `server.js` and are **not** covered. |
| basegeek | `graphql/index.js` | `server.js` does a top-level `await mongoose.connect(...)` at module scope — no function to skip. `graphql/index.js` merges all nine gateway GraphQL modules (typeDefs+resolvers) and is basegeek's dominant surface, but its REST route modules (`routes/mongo.js`, `routes/auth.js`, `routes/aiRoutes.js`, `routes/openaiProxy.js`, etc.) have no aggregator and are **not** covered. |

**Landmine found while building this**: importing `graphql/index.js` transitively pulls in
`services/aiService.js`, whose module-level singleton (`export default new AIService()`) fires
an *unawaited* `initializeService()` in its constructor — real background DB work kicked off
as a side effect of importing the module, not of calling anything. Against a fake, always-
refusing Mongo URI it's merely slow (mongoose's 10s operation-buffering timeout, twice,
sequentially) rather than fatal; against a real-but-unreachable one it left the process hanging
on an open handle indefinitely — the exact same "singleton service's open handle keeps the
process alive forever" quirk `test-basegeek`'s own job comment already works around with
jest's `--forceExit`. The script's fix is the same shape: `process.exit(0)` immediately after a
successful import, so the check reflects only "did the import succeed," not whatever the
singleton does afterward. A module that fails to import never reaches that line — Node's
default top-level-await rejection handling prints the error and exits non-zero on its own.
Not fixed here (app code, out of scope for this pass) — worth a queue entry if the singleton's
fire-and-forget init and `config/database.js`'s missing `conn.on('error', ...)` handler (it
crashed outright against this box's real local mongod on port 27017 before the fake env vars
were pinned down) ever bite in production.

Run: `pnpm check:boot` locally (~14s on a clean run) or `node tools/boot-smoke.mjs` directly.

---

## 6. Deploy procedure and rollback

**Normal path**: push to `main`. CI runs, `release.yml` publishes, Watchtower pulls within
~5 min (basegeek: within ~10 min, see landmine 2 above). Verify with `docker ps` (container
age) then `curl https://<app>.clintgeek.com/api/health`.

**Stuck app** (landmine 1): `cd apps/<app> && docker compose pull <app> && docker compose up -d <app>`.

**Rollback**: revert the commit and push (preferred — goes through the normal pipeline), or
break-glass on the box:
```
docker tag ghcr.io/clintgeek/<app>:sha-<prev> ghcr.io/clintgeek/<app>:latest
docker compose up -d --force-recreate <app>
```
Watchtower keeps that manually pinned `latest` until the next `main` push overrides it.

`./build.sh <app>` (or `--all`) still works as a break-glass local build+deploy, but is no
longer the primary deploy path (`DEPLOY.md`) — and using it re-triggers landmine 1.

---

## 7. Local development

| App | Backend dev | Frontend dev port | Notes |
|---|---|---|---|
| basegeek | `nodemon src/server.js` (`packages/api`) | `vite` — 5173 dev / 8988 preview (`packages/ui/vite.config.js`) | `npm run dev` at `apps/basegeek/` runs both concurrently |
| bookgeek | `nodemon src/server.js` (`api/`) | `vite` — 1801 (`web/vite.config.js`) | |
| todogeek | `nodemon server.js` (`backend/`) — prod `PORT` default 5005 (compose), but its own `DOCS/CONTEXT.md` documents local dev backend on `5001` | `vite` — 3000 (`frontend/vite.config.js`) | `resolve.dedupe: ['@mui/material','@emotion/react','@emotion/styled','react','react-dom']` required (see landmine below) |
| fitnessgeek | `nodemon src/server.js` (`backend/`) | `vite` — 5173 (`frontend/vite.config.js`) | dedupe: `['react','react-dom','@emotion/react','@emotion/styled']` |
| flockgeek | `nodemon src/server.js` (`backend/`) | `vite` — 5173 dev / 4173 preview (`frontend/vite.config.js`) | dedupe: `['@mui/material','@emotion/react','@emotion/styled','react','react-dom']` |
| notegeek | `nodemon server.js` (`backend/`) | `vite` — 5173 (`frontend/vite.config.js`) | dedupe: same MUI set. **Dev server fault fixed 2026-09-05** (`70eb36e`): `styled_default is not a function` from the dependency optimizer's lazy `init_styled` — `vite.config.js` now pins `@mui/material/styles` and emotion into `optimizeDeps.include`. |
| startgeek | none (no backend) | `vite` — 3000 | Standalone `npm` app, no pnpm workspace deps, its own ESLint 8 config — a `workspace:*` devDependency broke its image build once (`TODO_ORDER.md` #5) |
| geekday | `node --watch server.js` (`backend/`, `npm run dev`) — `PORT` default 1840, env from `backend/.env.local` (optional) | `vite` — 1841 (`frontend/vite.config.js`) | Deployed 2026-11-20. Dev origins `http://localhost:1841` / `:1840` are in the backend's default allow-list and in basegeek's dev-only CORS list |
| storygeek | `nodemon src/server.js` (`backend/`) | `vite` — 5173 (`frontend/vite.config.js`) | |

**The `resolve.dedupe` requirement** (all six MUI-consuming apps: todogeek, fitnessgeek,
flockgeek, notegeek, bookgeek, basegeek's own `packages/ui`): `packages/ui` peers on
`@mui/material ^5`, and because apps alias `@geeksuite/ui` to source, pnpm installs a private
MUI 5 alongside the app's own copy (apps were on MUI 7 when this was written; every app's `package.json` is on MUI 5 as of 2026-11-15, and the dedupe is still required) — two separate theme contexts, so the shell frame renders
MUI-default light regardless of the app's `ThemeProvider`. Symptom: dark mode shows white
panes under themed text; light mode looks fine by coincidence. Fix is the `dedupe` array
above in each app's `vite.config.js`.

---

## 8. The mobile harness

**As of 2026-09-05 this is in the repo and CI-enforcing** (M6, `DOCS/ARCHIVE/MOBILE_UI_PLAN.md` §5) —
the scratch Playwright script from the M0–M5 passes is now `tools/mobile-harness`
(`@geeksuite/mobile-harness`): shared iPhone-14 dark/light + 1280×900 contexts, fixture/route
plumbing per app, and a probe that fails on any tap target < 44px, readable text < 12px,
sideways scroll, or page error. `pnpm --filter @geeksuite/mobile-harness run ci` builds each
app, serves `dist` with `vite preview`, and walks its scenes; `.github/workflows/mobile-harness.yml`
runs it on pushes/PRs touching `apps/**`, `packages/ui/**` or the tool itself, and has been
enforcing (no `continue-on-error`) since its first green run at 14:54. All eight apps are at 0
findings; known violations are meant to be parked per-app in a `waivers` list, which currently
ships empty. No screenshot-diff baselines yet — the probe is the gate; diffing is the documented
next step in the tool's own README.

It no longer depends on `~/.agents/skills/playwright` (the path that broke when `ai-setup`
re-hotwired `~/.agents/skills` to `~/.ai/skills` on 2026-09-04): the tool pins its own
`playwright` devDependency and CI installs the matching Chromium; a local run without
`pnpm install` can still point `PLAYWRIGHT_MODULE` at an existing install, and
`lib/playwright.mjs` falls back to `~/.agents/skills*/playwright` on its own.

**CI shape (since 2026-09-30).** The one ~47-minute job is now a matrix, one job per app, so
a full run takes about as long as the slowest app plus install (~10–13 min), and each app
fails on its own:
- `mobile harness · app list` reads `APP_NAMES` from `tools/mobile-harness/lib/registry.mjs`
  (no install). A new app in the registry joins the matrix on its own.
- `mobile grammar · <app>` runs exactly
  `pnpm --filter @geeksuite/mobile-harness run ci -- --enforce-a11y --desktop --app <app>`
  (phone + desktop, as before), 25-minute cap, `fail-fast: false`. Each shard keeps the
  pnpm-store and Playwright-browser caches and uploads `tools/mobile-harness/out/` as
  `mobile-harness-<app>-<run_id>` (`ci/<app>/…` screenshots, `ci/SUMMARY.md`, `ci/summary.json`).
- `mobile grammar (iPhone 14, dark + light)` is the gate: `needs:` both, `if: always()`, and
  fails unless the app list and every shard succeeded (failed, cancelled and skipped all
  fail it; a skipped required check would count as passing). It folds every shard's
  `summary.json` into one SUMMARY.md with `tools/mobile-harness/merge-summaries.mjs` (a per-app
  table at the bottom; a shard with no summary is listed MISSING), writes it to the run's
  summary page, and uploads it as `mobile-harness-summary-<run_id>`.
- **That gate name is a required status check** in the repo ruleset "Protect main" (with
  `ci gate`, CI's own gate job; those two are the whole list since 2026-11-18). Renaming either gate, or giving a shard that exact name, breaks merges until
  the ruleset changes too, and changing the ruleset is Chef's call.
- To reproduce one red shard locally, run that shard's exact command:
  `cd tools/mobile-harness && node ci.mjs --app <app> --enforce-a11y --desktop`.

Run: `pnpm --filter @geeksuite/mobile-harness shoot -- --app <app> --base <url> --label <label>`
for one app against a running server, or `node tools/mobile-harness/ci.mjs` for the full CI walk.
Details: `tools/mobile-harness/README.md`.

---

## 9. Test commands per package

Run 2026-09-05 against the working tree at that moment (see the dirty-tree note at the top —
some of these may differ once the in-flight work lands).

| Package | Command | Result at time of writing |
|---|---|---|
| `packages/ui` | `npx vitest run` | **340 passed**, 8 files — matches `ARCHIVE/STATUS.md` |
| `apps/basegeek/packages/api` | `node --experimental-vm-modules node_modules/jest/bin/jest.js --forceExit` (= `npm test`). **No `--runInBand`** (2026-11-06): in band the heap grows ~25 MB per file and 179 files hit Node's ~4 GB ceiling; without it `jest.config.js`'s `workerIdleMemoryLimit` recycles the one worker, peak 1.3 GB, 205 s. 3626 tests / 179 suites as of 2026-11-06. | The `Cannot find module '@geeksuite/logger'` failure seen earlier this pass was a transient burn-session artifact (an uncommitted `packages/logger` not yet linked); resolved once it landed (`61997ed`) and the workspace was reinstalled. The suite has grown fast the same day as more gateway modules gained zod validation and shared schemas — `DOCS/ARCHIVE/BURN_QUEUE.md` cites **1082** for the api suite as of the R70 stream (09-05). Re-run `pnpm install` at the repo root if a local run disagrees, and treat any single number here as a snapshot, not a contract. |
| `apps/bookgeek/api` | `npm test` (`node --test test/*.test.js`) | **78 passed**, 2 suites |
| `apps/todogeek/frontend` | `npx vitest run` | **64 passed**, 3 files |
| `apps/todogeek/backend`, `apps/fitnessgeek/backend`, `apps/flockgeek/backend`, `apps/storygeek/backend`, `apps/notegeek/backend` | `pnpm test` (jest, mongodb-memory-server) — this is CI's `test-backends` matrix | fitnessgeek: **45 passed** (one run showed 1 flaky failure in `auth.test.js` on a `responseTime` assertion under load, reran clean — treat as flaky, not broken); flockgeek: **57 passed**, 5 suites; storygeek: `npm test` runs both `test:node` (**65 passed**) and `test:jest` (**41 passed**) = 106 total; notegeek backend: **96 passed / 9 skipped**, 3 of 10 suites skipped |
| `apps/notegeek/frontend` | `npx vitest run` | **130 passed / 1 failed** (a worker-timeout under heavy parallel load during this pass, not a real assertion failure) of 131 total, 21 of 22 files. `ARCHIVE/STATUS.md` reports 141 — the gap is an uncommitted new `App.test.jsx` plus general WIP noise; re-run in isolation for a trustworthy number. |
| `apps/*/frontend`, `packages/ui`, `apps/startgeek` (build smoke) | `npm run build` per app | Covered by CI's per-app job (`<app> tests + build`, since 2026-11-18; was the `build-frontends` matrix); not re-run individually during this pass |

---

## 10. Known failure modes

| Symptom | Cause | Fix |
|---|---|---|
| App logged in as "stale" after logout; silent refresh fails | Service worker cached `/api/me` or `/api/auth/*` | Auth endpoints must be `NetworkOnly` and evaluated **first** in the SW's runtime-caching rules — `DOCS/PWA_STANDARD.md` |
| App renders unstyled after a deploy until the user clears site data | SPA fallback answered every unknown path (including hashed asset paths) with `index.html`; an old SW revalidates a stale `/assets/*.css`, gets `index.html` back as 200, caches it as the stylesheet | Express fallback must 404 any path with a file extension, not just serve `index.html` for everything (done in todogeek/notegeek/bookgeek servers) |
| Dark mode shows white panels / MUI-default text color after a frontend change | Two MUI 5/7 copies in the bundle (`packages/ui` materializes its own MUI 5 peer) | `resolve.dedupe` in the app's `vite.config.js` — see §7 |
| Release workflow green, `docker ps` shows a container hours old, site serves the old build | Local `build.sh` deploy left the image with no RepoDigest, so Watchtower has nothing to diff against | `docker compose pull <app> && docker compose up -d <app>` — §5 |
| A site answers **200 with 0 bytes** (a blank page); its container is `healthy`; inside it every file has the right name and **zero length** (`docker exec <app> ls -la /app/dist`) (startgeek, found 2026-12-01) | The image was pulled shortly before the power cut of 2026-11-29 and its layer never reached the disk. Docker still believes it has the layers, so `docker compose pull` re-downloads nothing, and Watchtower sees no new digest | Remove the damaged image, then the usual: `cd apps/<app> && docker compose down && docker rmi ghcr.io/clintgeek/<app>:latest && docker compose pull <app> && docker compose up -d <app>`; confirm with `curl -s -o /dev/null -w '%{size_download}' https://<host>/`. The healthcheck only asks for a 200, so it does not catch this. After any unclean shutdown, check every host's response size, not only its status. |
| Some apps are **missing** from `docker ps -a` (not stopped — gone), one sits in `Created`, and `NGINX` is `Exited (255)` despite `unless-stopped`; every site is down (2026-10-09) | The Docker daemon restarted (here: `apt upgrade` upgraded containerd/docker at 13:37, daemon restarted 13:41) **while Watchtower was mid-update** after a main push: it had stopped and removed the old containers but not yet created the new ones | `docker start NGINX`, then for each missing app `cd apps/<app> && docker compose pull <app> && docker compose up -d <app>`, basegeek first; check `docker ps` health and `curl` each host. Avoid `apt upgrade` on the server within ~10 min of a push to main (every push restarts the fleet). |
| A docs-only-looking push "did nothing" to basegeek specifically | basegeek's image publishes ~1 min after the other 7 in the same release run and lands on the *next* Watchtower poll | Wait one more 5-min cycle before assuming it's stuck |
| A push that only touched one app restarted the whole fleet | Every push rebuilds and republishes all 8 images; Watchtower restarts whichever digests changed, and everything calls basegeek so it restarts too whenever anything ships | Expected behavior, not a bug — `ARCHIVE/STATUS.md` 2026-09-05 |
| A new file silently missing from a commit | Root `.gitignore` had `*data*` (too broad — matched `MetadataList.jsx`), narrowed to `data/` on 2026-09-04 | After `git add`, check `git show --stat` on the new commit, not just `git status`, to confirm the file landed |
| ~~Adding a field to fitnessgeek's `UserSettings` silently disappears~~ | **Fixed 2026-09-05** (`6d7865c`, `TODO_ORDER.md` #21) — both models now build from `packages/schemas/fitnessgeek/userSettings.js` (`@geeksuite/schemas`); a parity tripwire on both sides fails if either stops consuming it. Same pattern followed for seven more fitnessgeek models the same day (`DOCS/CONTEXT.md`). | Add a field to the shared module only, per `apps/fitnessgeek/DOCS/USER_SETTINGS_SCHEMA.md` |
| notegeek dev server rendered nothing | esbuild dependency-optimizer fault (`styled_default is not a function`); production build was unaffected | **Fixed 2026-09-05** (`70eb36e`) — `vite.config.js` pins `@mui/material/styles` and emotion into `optimizeDeps.include`, so the optimizer stops re-splitting MUI's lazy init across passes |
| basegeek `packages/api` test suite fails wholesale with `Cannot find module '@geeksuite/logger'` | A new workspace package (`packages/logger`) was added but the workspace hasn't been re-linked yet | `pnpm install` at the repo root — this specific occurrence was fixed 2026-09-05 (`61997ed`); the general shape (add a workspace package, forget to reinstall) recurs any time one lands |
| An app crash-loops in production with a plain `SyntaxError` even though CI was green | A module no jest/vitest suite imports (e.g. a `typeDefs.js`) had a parse error — nothing ever loaded it to notice | Fixed by the `syntax` CI job / `pnpm check:syntax` (§5) added 2026-09-05 after exactly this happened to `apps/basegeek/packages/api/src/graphql/todogeek/typeDefs.js` (`61d3109`) |
| basegeek opens Mongo/Postgres/Redis/Influx connections before those containers are ready, on a full `up -d` | `apps/basegeek/docker-compose.yml`'s four datastore services had no `healthcheck:` and basegeek's `depends_on:` was short-form (waits for *started*, not *ready*) — BURN_REVIEW_2 #12 | Fixed 2026-09-05: mongodb (`mongosh --eval "db.adminCommand('ping').ok"`), postgres (`pg_isready -U $POSTGRES_USER`), redis (`redis-cli ping`), influxdb (`curl` against `/ping`) all got healthchecks with a 20s `start_period`; basegeek's `depends_on:` is now long-form with `condition: service_healthy` for all four, and its own healthcheck gained a 30s `start_period` to match its observed ~15-25s boot time. Applied — all four datastores report `(healthy)` (checked 2026-10-09). |
| Login fails with ``Operation `users.findOne()` buffering timed out after 10000ms``; `/api/health` reports `"downDependencies":["userGeek"]` while Mongo itself is healthy | After a power cut or daemon restart Docker starts every container in the same second (compose `depends_on` only applies to `compose up`), so basegeek dialed Mongo before it accepted connections. mongoose never retries a failed **first** connect on a `createConnection()`, and Docker doesn't restart an *unhealthy* container (2026-10-10) | `docker restart basegeek`. Fixed 2026-10-10: `lib/requireConnection.js` makes boot exit 1 when userGeek can't connect, so Docker's restart policy retries it |
| After a reboot, ssh works for minutes before any site or Home Assistant answers; basegeek logs `MongoServerSelectionError` timeouts, then recovers | `docker.service` was **disabled** — only `docker.socket` was enabled, so the daemon waited for the first thing to touch the socket (2026-10-09: a Nextcloud cron `docker exec` at 4m24s). Then ~40 containers loaded from the HDD data-root (2m20s) and started at once on 4 cores (load 42) | `sudo systemctl enable docker.service` (done 2026-10-09). Dev/side stacks are on-demand (`restart: "no"`): rallycenter dev + test postgres, docker-registry, the buildx builder — start them by hand with `docker compose up -d` / `docker start` |
| Datastore containers (`datageek_mongodb`/`datageek_postgres`) briefly carried all ~40 basegeek secrets via `env_file: .env.production` | BURN_REVIEW_2 #10 — a same-night fix for blank root creds on force-recreate over-corrected to the app's full env file | Fixed 2026-09-05: `apps/basegeek/.env` is now a symlink to `.env.production` (compose reads `${VAR}` substitution from `.env` automatically, no `env_file:` needed for that), and mongodb/postgres declare only their own vars explicitly (`MONGO_INITDB_ROOT_USERNAME/PASSWORD`, `POSTGRES_USER/PASSWORD/DB`). See `DEPLOY.md` "Datastore env convention" for the pattern and the keys-only verification command — never pipe `docker compose config`'s raw output anywhere, it prints resolved secret values. |
| A Duplicati job reports "N files missing from the remote storage, please run repair", but the files are visibly on the share | The share (e.g. CIFS `/mnt/network_backup`) was mounted **after** the `duplicati` container started. The bind mount still shows the empty directory underneath it. Seen 2026-09-25: the Network job had failed nightly since 2026-05-13 | Restart `duplicati` once the share is mounted. **Don't** Repair or recreate the Duplicati DB. `scripts/backup/check-duplicati.sh` detects it — §14 |
| A caller gets **413** on an upload or an AI call with an image, with no body-size error of its own; the app's own limit is never reached | nginx's default `client_max_body_size` is **1 MB** per vhost, and a vhost without the directive applies it. The nginx config lives at `/mnt/Media/Docker/nginx`, **not in this repo**, so nothing in git records the per-app values. Container-to-container calls that use a public URL (e.g. `BASEGEEK_URL=https://basegeek.clintgeek.com`) go out through nginx too | Add `client_max_body_size <n>m;` to the app's `clintgeek.com_<app>.conf` https server block, set **above** the app's own guard so the app is the one that says no. Then `docker exec NGINX nginx -t && docker exec NGINX nginx -s reload` (§4). Live values as of 2026-09-27: basegeek 12m, notegeek `/graphql` 12m, thinggeek 30m, bookgeek 120m. Any new app that accepts uploads needs this on day one |
| A long request (e.g. NoteGeek compose-from-several-notes) fails at ~60 s with a 504, while basegeek's log shows the work still going | nginx's default `proxy_read_timeout` is **60 s**, and no vhost sets it. The request outlives the proxy, not the app | Set `proxy_read_timeout`/`proxy_send_timeout` in that vhost's `/graphql` location, above the app's own longest call. **Live 2026-10-08:** notegeek `/graphql` 150 s (compose's reduce call is allowed 90 s after a ≤ 25 s map). Then `nginx -t` and reload (§4). Every other vhost is still on the 60 s default |
| The box slows or OOMs mid-burn, and `ps` shows old `vite`/`vitest`/`serve`/`jest`/`playwright` processes with no live agent attached | A stopped or crashed agent's dev server, test worker, or headless browser never got torn down (multi-agent sessions on this box each spawn their own) | `node tools/kill-orphans.mjs` (list mode) to see what's there, then `node tools/kill-orphans.mjs --kill` to terminate it — see below |

---

## 11. Orphan process cleanup (Q70, Night 2 — 2026-09-06)

`tools/kill-orphans.mjs` lists (default / `--dry-run`) or kills (`--kill`) dev-tooling processes
left behind by a stopped agent: `vite` (dev + `preview`), `vitest` workers, `serve` instances,
`playwright`/chromium headless shells, and `jest` workers. A process only qualifies if it's owned
by the current user, matches one of those signatures, and is either orphaned (parent is PID 1, or
the parent PID no longer exists) or older than `--older-than <minutes>` (default 30). It reads
`/proc/*/cmdline` and `/proc/*/stat` directly — no `pgrep -f`/`pkill -f` — and kills by PID with
`process.kill()`. It will never touch a process whose cmdline mentions `claude`, `docker`, or
`watchtower`, or any PID that is an ancestor of the script itself (its own shell, tmux, sshd, etc.).

```
node tools/kill-orphans.mjs                  # list mode (default), read-only
node tools/kill-orphans.mjs --older-than 15  # tighter age threshold, still read-only
node tools/kill-orphans.mjs --kill           # actually terminate matches (SIGTERM, then SIGKILL after 2s)
```

**After a stopped-agent OOM scare**, run `node tools/kill-orphans.mjs` first to see what it found,
then `node tools/kill-orphans.mjs --kill` once the list looks right. Prints a before/after table
(pid, age, RSS, reason, category, truncated cmd) either way.

---

## Going-over 2026-09-05 (infra tree: Dockerfiles, compose, CI, tools/**, root config)

A dedicated pass over `apps/*/Dockerfile`, `apps/*/docker-compose.yml`, `apps/*/env.example`,
`.github/workflows/*.yml`, `tools/**`, root `package.json`/`pnpm-workspace.yaml`/`.gitignore`,
`DEPLOY.md` and this doc set. Fixed:

- **storygeek's compose had no `env_file:` at all** — every other app's compose loads
  `.env.production`; this one never did, so `AI_GEEK_API_KEY` and `CORS_ORIGINS` could never
  reach the container regardless of restarts (this is why Q1 — "restart storygeek to pick up
  its service key" — was stuck) and `DB_URI`/`JWT_SECRET`/`BASEGEEK_URL` were being sourced from
  docker compose's own `.env` (a separate, stale file) instead. Added `env_file:` and dropped the
  now-redundant `${VAR}` substitutions for the vars it supplies.
- **fitnessgeek's compose had the same class of landmine**: `env_file: .env.production` *and* a
  duplicate `environment:` block re-declaring the same secrets as `${VAR}` — which docker compose
  resolves from its own `.env` (not `.env.production`) and which always wins over `env_file` for
  the same key. The local `.env` had no `NUTRITIONIX_APP_ID`/`NUTRITIONIX_API_KEY` at all (moot —
  nothing in the backend reads either name; the Nutritionix provider was never wired in, per
  `SUITE_TODO.md`), but the same pattern applied to `MONGODB_URI`, `JWT_SECRET`, `BASEGEEK_URL`,
  `REDIS_URL`, `AI_GEEK_API_KEY`, `USDA_API_KEY`, `OPENFOODFACTS_API_URL` and every `INFLUXDB_*`
  var — all silently sourced from a stale local file instead of the current `.env.production` on
  every recreate. Removed the duplicate substitutions; `todogeek`/`notegeek`'s compose files
  already carry a comment warning against exactly this, this one just didn't follow it.
- **basegeek's `mongodb`/`postgres` services had no `env_file` either**, using bare
  `${MONGO_INITDB_ROOT_USERNAME}` etc. substitutions with no local `.env` present at all — a
  force-recreate of either service would have booted with blank root credentials. `build.sh`'s
  normal deploy path only ever recreates the named app service (never the shared datastores), so
  this was latent, not live — but a real gap. Added `env_file: .env.production` to both (it
  already declares the right names); `influxdb`/`redis` don't substitute any var here so were
  left alone.
- **Three containers showed no `(healthy)` in `docker ps`**: basegeek, fitnessgeek, flockgeek had
  no compose `healthcheck:` even though all three serve `/api/health` (confirmed by reading each
  app's route table, not just the doc). Added the same `wget --spider` healthcheck pattern
  todogeek/notegeek/bookgeek already use (all run on `node:20-alpine`, which ships busybox
  `wget` — no image change needed).
- **No compose file in the suite set log rotation** — unbounded `json-file` logs on a box that
  also runs a dozen other services. Added `logging: {driver: json-file, options: {max-size: 10m,
  max-file: 3}}` to every service in every app's compose file, including basegeek's four
  datastore containers.
- **`apps/basegeek/Dockerfile`'s build stage ran plain `pnpm install`** (no `--frozen-lockfile`)
  — the only Dockerfile in the suite without it; every other app's build stage and every CI job
  pins the lockfile. Added `--frozen-lockfile`.
- **`.gitignore`'s `.env.*` line matched `.env.example`** (`apps/basegeek/.env.example`,
  `apps/startgeek/.env.example`) — both are currently tracked (grandfathered in before the
  pattern existed) so `git status`/`check-ignore` looked clean, but a fresh `git add` on either
  path, or a new app's `.env.example`, would be silently skipped without `-f`. Same shape as the
  `*data*`/`MetadataList.jsx` landmine already documented above. Added `!.env.example`.
- **`apps/basegeek/.env.example` named the wrong Redis var** (`REDIS_URI`; the code reads
  `REDIS_URL`) and was missing `JWT_EXPIRES_IN`, `REFRESH_TOKEN_EXPIRES_IN`, `MONGODB_DB_NAME`,
  `MONGO_BASE_URI`, `KEY_VAULT_SECRET` (required, no default — the most important gap),
  `SSO_COOKIE_DOMAIN`, `CSRF_GUARD`, `CSRF_TOKEN`, `BASEGEEK_URL`, `LOG_LEVEL`, all of which the
  code reads. Corrected the name and filled in the gaps with placeholder values.
- **`apps/fitnessgeek/env.example` named the wrong Mongo var** (`DB_URI`; the code reads
  `MONGODB_URI`) and was missing most of what the backend actually reads (`KEY_VAULT_SECRET`,
  `AI_GEEK_API_KEY`, `CALORIENINJAS_API_KEY`, `FATSECRET_CLIENT_*`, `CORS_ORIGINS`,
  `LOCAL_AUTH_COOKIE_DOMAIN`, `MAX_SANITY_RESULTS`, `USER_PREFERENCE_LIMIT`, `INFLUXDB_PROTOCOL`,
  `APP_NAME`, `PORT`, `LOG_LEVEL`) while carrying three vars nothing reads (`DB_URI`,
  `VITE_API_URL`, `VITE_BASEGEEK_URL` — the frontend never reads `import.meta.env.VITE_*`
  anywhere; confirmed by grep) and two dead ones (`NUTRITIONIX_APP_ID`/`API_KEY`). Rewrote it to
  match reality.
- **`.github/workflows/release.yml` had no `timeout-minutes` on either job** — every job in
  `ci.yml` and `mobile-harness.yml` has one; a stuck `docker buildx` would otherwise run to
  GitHub's 360-minute default. Added 5 min (matrix) / 30 min (build-and-publish).
- **`tools/mobile-harness/lib/serve.mjs`'s `startPreview()` orphaned the child process on its own
  60s startup timeout** — the timeout handler only called `reject()`, never killed the detached
  `vite preview` child, and since the promise rejects before returning a `stop()` handle, the
  caller (`ci.mjs`/`shoot.mjs`) has nothing to clean up with even though both wrap the run in
  `try/finally`. A build that's merely slow to print its URL (not a real hang) would leak a
  process holding an ephemeral port on every such run. Extracted the group-kill logic already in
  `stop()` into a shared `killGroup()` helper and call it from the timeout path before rejecting.
- **`DOCS/CICD.md`'s illustrative Watchtower `docker-compose.yml` snippet was stale** — still
  showed `containrrr/watchtower` and a bridge network; the real, current config
  (`docker/watchtower/docker-compose.yml`, tracked in this repo) is `nickfedor/watchtower` on
  `network_mode: host`, for the reasons this doc's own §5 already explains. Added a pointer so the
  snippet isn't copy-pasted as-is.
- **This doc's own fitnessgeek env-var list included `JWT_REFRESH_SECRET`**, which nothing in
  that backend reads (verified by grep) and which `DEPLOY.md`'s own "Shared secrets across apps"
  table already calls basegeek-only. Corrected.

**Left in place, reported:**
- Every Dockerfile runs its process as root (no `USER` instruction anywhere in the suite) —
  changing this touches bind-mounted volume permissions (bookgeek's library mount, the four
  datastore volumes) across all eight images at once; flagged for Chef rather than changed here.
- ~~`TZ=America/Chicago` is inert in every container (no `tzdata` in any `node:20-alpine`/`-slim`
  image) — Q42, Chef's call, per `ARCHIVE/STATUS.md`.~~ **Removed Night 2 (2026-09-06)** — the `TZ:` line
  was stripped from all seven consumer compose files (bookgeek, fitnessgeek, notegeek, flockgeek,
  storygeek, todogeek, startgeek); basegeek's compose is out of this stream's scope. See
  `DOCS/CONTEXT.md` "Time zones" for the rule that replaces it.
- `todogeek`'s compose sets `GATEWAY_URL=http://host.docker.internal:4100`, but nothing in the
  todogeek backend reads `process.env.GATEWAY_URL` (grepped, zero hits) — dead config, and the
  port doesn't even match basegeek's real one (8987). Harmless since unread; not touched.
- `main` has no required status checks (BURN_REVIEW #21) — a GitHub repo setting, not a file in
  this tree.
- `apps/fitnessgeek/backend/env.example` (nested, one level below this pass's `apps/*/env.example`
  scope) has the same drift as the top-level file did (`DB_HOST`/`DB_USER`/`DB_PASSWORD` instead
  of `MONGODB_URI`) — not touched, flagged for whoever owns that tree.

---

## Where to look next

- `DOCS/ARCHIVE/MOBILE_UI_PLAN.md` — the Pocket Pass mobile pass, per-app findings, and the shared
  `packages/ui` grammar. M6 guardrails (harness into the repo) landed 2026-09-05 — see §8 above.
- `DOCS/ARCHIVE/THE_UI_UNIFICATION_PLAN.md` — suite-wide design/component unification plan.
- `DOCS/ARCHIVE/AI_SEARCH_PLAN.md` — StartGeek Ask / `glanceAsk` design.
- `DOCS/ARCHIVE/TODO_ORDER_2026-09.md` — the September work queue (history).
- `DOCS/SUITE_TODO.md` — the live backlog.
- `DOCS/README.md` — index of every doc in this folder and whether it is live. (The
  entries in this list were re-pointed at `DOCS/ARCHIVE/` on 2026-11-15; those plans are finished.)
- `DOCS/ARCHIVE/BURN_QUEUE.md` — if the tree is dirty and you don't know why, this is the live
  multi-stream work log explaining it, plus how to safely resume or commit each stream.

## 12. aiGeek catalog (the job runs itself; these are the manual override)

**There is no monthly ritual any more.** `apps/basegeek/packages/api/src/services/aiCatalogJob.js`
runs in the basegeek process, started after `listen` in `server.js`, first tick 60 s after boot and
hourly after that:

| what | when | what it does |
|---|---|---|
| discovery | last one older than 24 h | per provider with a key: list models → free candidates (modality-filtered) → probe each → write `AIModel` / `AIFreeTier` / `AIPricing`; retire models the provider stopped listing **and demote their free rows** (skipped when the listing looks truncated — `counts.truncatedListing`); prune rows for providers off the roster; **park** (never delete) the rows of a roster provider with no key — `providerDisabledAt` set, unparked when the key returns. If any stored key fails to decrypt, nothing is parked that run (`keyUnreadable`). A failed discovery is retried after 6 h (`AI_CATALOG_DISCOVERY_RETRY_HOURS`), not 24 h (2026-11-06) |
| re-probe | last one older than 6 h | every free row of a configured provider gets one probe; alive rows revived |
| golden set | last one older than 24 h | six questions with known answers, scored by code, against up to four `structured` rows — never-scored first, then stalest. ~24 provider calls, which is the whole daily budget; that is why it has a gate of its own on an hourly tick (`AI_CATALOG_GOLDEN_HOURS`) |

**What a failed probe now means**, which is three different things and used to be one:

| the row answered | what happens | why |
|---|---|---|
| HTTP 404 / 410, or a **structured** `model_not_found` code | **retired** — `isFree: false`, cooling cleared | the vendor withdrew the slug; cooling a retirement is a slower way of failing forever |
| no HTTP status, message reads like auth (`auth`) or "not found" (`not_found_text`) | cooled, **never retired** (2026-11-06) | prose is a guess; before this, a status-less auth error retired healthy models |
| **402** | cooled **24 h** | pay-as-you-go with no credit. Not transient, not terminal — it works the moment the account is funded (Cerebras and, since 2026-09-16, several Ollama Cloud rows) |
| 401 / 403 / 400 | cooled 30 d | the model exists; this call was refused |
| 429 / 5xx / timeout | untouched | the provider is having a bad minute, which says nothing about the model |

Every run writes one `AICatalogRun` document (`kind`, `startedAt`, `finishedAt`, per-provider counts,
`pruned`, `error`) — **even a run that failed halfway**, so "no document" means "the job did not run",
which is the thing you actually want to be able to tell.

### Is it working?

```
docker logs basegeek --since 24h | grep CatalogJob
docker exec basegeek sh -c 'cd /app/apps/basegeek/packages/api && node -e "
  process.env.AIGEEK_MONGODB_URI ||= process.env.MONGODB_URI;
  const { default: R } = await import(\"./src/models/AICatalogRun.js\");
  console.log(await R.find({}).sort({ startedAt: -1 }).limit(2).lean());
  process.exit(0);"'
```

A healthy discovery run logs `[CatalogJob] discovery complete` with per-provider counts. A provider
with a key and `alive: 0` is the one thing worth looking at.

### "I just pasted a key. Does it work?"

```
docker exec basegeek sh -lc 'cd /app/apps/basegeek/packages/api && node scripts/check-provider.js gemini'
docker exec basegeek sh -lc 'cd /app/apps/basegeek/packages/api && node scripts/check-provider.js'   # every key
```

Writes nothing; safe against production at any time. It separates the four ways that question fails,
because they are indistinguishable from outside:

1. **key loaded** into the running service
2. **listing accepted** — this is the auth test
3. **free chat candidates** — what survives the modality filter
4. **inference answers** — entitlement, quota and health

A Cerebras key on 2026-09-16 passed 1–3 and failed 4 with `http_402`: the credential was perfectly
valid and the account simply had no credit. A listing check alone calls that a success; a probe alone
calls it a bad key. Neither is true.

### The manual override

Same functions, same writes — the scripts and the job share
`src/services/aiCatalogDiscovery.js`, so they cannot produce different catalogs. Run these when a
vendor has just changed its lineup and you do not want to wait for the tick:

```
docker exec basegeek sh -c 'cd /app/apps/basegeek/packages/api && node scripts/discover-free-models.js'          # report
docker exec basegeek sh -c 'cd /app/apps/basegeek/packages/api && node scripts/discover-free-models.js --sync'   # write the catalog
docker exec basegeek sh -c 'cd /app/apps/basegeek/packages/api && node scripts/probe-free-tier.js --mark --revive'  # re-probe existing rows only
```

Flags unchanged: `--provider a,b`, `--timeout ms`, `--all` (ignore the deny overrides), and for the
probe `--mark` / `--revive` / `--detail`. Neither script ever deletes a row: a cooled row stays
visible in the aiGeek UI and explains itself in `health.lastFailureCode`.

### What the probe asks, and what it decides

One structured extraction per candidate (a made-up vet appointment — never user data), 48-token
budget, 8 s, sequential per provider. Empty text at HTTP 200 is **dead** (that was the gpt-oss blind
spot). Parseable JSON with the right fields records `fitness: 'structured'`, prose records `'basic'`,
and selection prefers structured within a provider. Nothing is excluded for being small — it is
ranked. The old 30-term `NOT_GENERAL` name regex is gone; the only hand-typed list left is
`src/config/aiCatalogOverrides.js` (six patterns, under 30 lines).

### Quotas and cost are observed, not typed

Every real call's `x-ratelimit-*` headers are written back into the row (`AIFreeTier.freeLimits` for
the ceilings, `.observed` for what is left, debounced to one write per row per minute), and a 429
cools the provider for exactly its own `retry-after`. Every call books one `AISpend` row per UTC day
/ provider / app / feature — OpenRouter's own `usage.cost` where it reported one, `AIPricing`
per-1M × tokens otherwise, 0 for rows the free-tier catalog lists. A call with **no trustworthy price**
(no `AIPricing` row, or the schema-default 0/0) is booked as `costUnknown: +1`, never as $0 (2026-11-06)
— and a *paid* attempt without a trustworthy price is refused before the call. **Do not add a quota
or a price to a file.** If a number looks wrong, the fix is a probe or a header, not a table; the
three tables that disagreed about Groq's TPM are why this section exists.

### Paid spend: is the running container actually capped?

Every paid attempt (paid-first, paid fallback, and since 2026-11-06 **any pin the free-tier catalog
does not list as free**) goes through the governor, which reserves its estimate against the day's
budget in `AISpendBudget` before dispatch and settles or releases it after. The caps come from
`AI_PAID_PER_DAY_USD` and `AI_PAID_PER_CALL_USD`; **unset means the code defaults, $0.05/day and
$0.01/call** (`services/aiRoute.js`). Both names are in `apps/basegeek/.env.production`, but a
Watchtower deploy does not pick up env changes (`compose up -d` does), so check the running process:

```
docker exec basegeek printenv AI_PAID_PER_DAY_USD AI_PAID_PER_CALL_USD
```

These two are dollar figures, not secrets. A blank line means that cap is at its default. Paid routing
also needs the app's routing row to have `allowPaid: true` **and** the caller to present that app's
API key: an app named only by a login token (JWT) is untrusted and never spends (2026-11-06).

### Rotating `KEY_VAULT_SECRET` (basegeek + fitnessgeek)

`@geeksuite/crypto-vault` writes one ciphertext version (`v1:`) under one key and has **no key
ring**, so there is no re-encrypt-in-place. A rotation is a re-entry: everything sealed under the
old secret has to be typed in again. What is sealed under it:

- basegeek `AIConfig.apiKey` — every AI provider key (aiGeek console)
- basegeek `OAuthConnection` tokens — users reconnect the integration
- fitnessgeek's Garmin password (its `KEY_VAULT_SECRET` is basegeek's value, copied by line)

Procedure:
1. Generate a new 64-hex secret. Put it in **both** `apps/basegeek/.env.production` and
   `apps/fitnessgeek/.env.production` with an editor. Never echo it.
2. `docker compose up -d --no-deps basegeek` and the same for fitnessgeek (a Watchtower restart
   keeps the old env).
3. Re-enter every provider key in the aiGeek console, then
   `node scripts/check-provider.js` (above) for each. Have users reconnect OAuth integrations and
   re-enter the Garmin password.
4. Watch the next catalog run. While keys are unreadable the run records them in
   `AICatalogRun.keyUnreadable` and **parks nothing** — a wrong secret cools the catalog, it does not
   delete it (before 2026-11-06 it pruned every keyless provider's rows). The status page raises it
   as an alert.

Legacy plaintext keys are still accepted on read (`AIConfig` logs a warning); `scripts/encrypt-keys.js
--yes` seals them under the current secret.

### Rollback

`AI_CATALOG_JOB=off` in `apps/basegeek/.env.production`, then
`docker compose up -d --no-deps basegeek`. The job stops; the two scripts above still work; the rows
it wrote are ordinary rows. `AI_CATALOG_DISCOVERY_HOURS` and `AI_CATALOG_PROBE_HOURS` retune it
without switching it off.

## 13. Rotating the datastore credential (procedure; Q58 closed 2026-09-07)

**This is a procedure, not an outstanding task.** Chef reviewed the evidence on 2026-09-07 and
declined the rotation: the credential was never in public git (see below), so the residual exposure
is on-box plaintext, which is accepted. Use this section when a credential *is* actually exposed.


**What was actually disclosed** (checked 2026-09-07, because the board said something stronger):
the `datageek_admin` password appears in **no blob in this repo's entire git history** — all 7,847
blobs across all refs were scanned. The pair that was public in `apps/basegeek/mongodb-init.js` and
`routes/mongo.js` was the unused `datageek_user`, and that account was dropped in wave 18. The three
pre-monorepo repos that still carry a `.git` (`archive/{bookgeek,flockgeek,storygeek}` under
`/mnt/Media/Docker`) point only at the retired self-hosted `git.clintgeek.com`, never at GitHub.

So this was **never published**. Three lesser reasons to rotate anyway were put to Chef: the value
sits in plaintext in eleven live env files plus four dead archives (the archives were scrubbed, the
live ones are simply what env files are); it has been read into at least three AI transcripts (a
reviewer's on 09-05, and two on 09-07 — one of them mine, via a credential someone had pasted into
an `# Example:` comment, since removed); and it is a short, guessable, year-suffixed string. He
weighed those against a live-datastore change and declined — reasonable, given nothing was public.
The script below stands as the procedure for the next credential that really is exposed.

```
./apps/basegeek/scripts/rotate-datastore-creds.sh                    # dry run: inventory only
./apps/basegeek/scripts/rotate-datastore-creds.sh --apply --restart   # rotate + rewrite + recreate
./apps/basegeek/scripts/rotate-datastore-creds.sh --rollback DIR      # undo, DIR from the run above
```

What it does, in order: reads the admin pair out of `apps/basegeek/.env.production`; verifies it
authenticates against `datageek_mongodb`; backs up every affected file (mode 600) under
`~/.geeksuite/rotation-backups/<timestamp>/`; generates a 48-char hex password (URI-safe, so no
escaping in a connection string); `changeUserPassword` on `admin`; verifies the new pair works
**and that the old one is refused**; only then rewrites the env files; then recreates the seven
DB-backed apps. It aborts before touching a single file if any check fails.

No credential is ever printed, logged, or passed on a command line — values reach `mongosh` through
forwarded environment variables (`docker exec -e VAR`), which keeps them out of `argv`. The script's
output names variables and files, never values.

**Known caveats:**

- **basegeek must be rolled with `--no-deps`.** `apps/basegeek/docker-compose.yml` doubles as the
  datastore compose file, and rewriting `MONGO_INITDB_ROOT_PASSWORD` counts as config drift on the
  `mongodb` service — a plain `docker compose up -d` there would recreate the datastores. The
  script uses `docker compose up -d --no-deps basegeek`; do the same by hand. The running Mongo
  container keeps its original env until it is next recreated, which is harmless: the `INITDB`
  variables are read only when initialising an empty data directory.
- **The reconnect window.** Existing connection pools survive the password change; a *new* connection
  made between the change and an app's recreate will fail. The script closes that window itself with
  `--restart`. Don't run `--apply` without it and then wander off.
- **Scope.** 11 live env files across the seven DB-backed apps (`.env`, `.env.local`,
  `.env.production`). `apps/basegeek/.env` is a symlink to `.env.production` and is skipped as such,
  not missed. `.env` files under `archive/` were scrubbed to a placeholder rather than rotated —
  those apps have no containers, and a dead app is no place for a live secret.
- **Least privilege is still open.** Every app connects as this one admin-privileged user with
  `authSource=admin`. Per-app users with per-database roles is the right shape and is not what we
  have; rotating the shared credential doesn't change that.

---

## 14. Backups (built 2026-09-25)

Full doc: **`DOCS/BACKUP_AND_RESTORE.md`**. It covers what's covered and what isn't, the restore
steps, key custody, and the "Fix now" Duplicati items. The short version:

- **Nightly job:** `scripts/backup/backup.sh`, cron at 00:40. It writes one encrypted, restore-drilled set to `/mnt/Media/Projects/GeekSuite-backups/sets/<stamp>/`:
  - `mongodump` of all DBs
  - `pg_dumpall`
  - `influxd backup -portable`
  - every `apps/*/.env.production`
  - `MANIFEST.json`

  It also mirrors the BookGeek library to `…/library/`. The last 7 sets are kept locally. Duplicati's `/projects/` jobs carry the tree off the disk and keep the history.
- **Verify:** `scripts/backup/verify-latest.sh`, cron at 01:15.
  - Staleness alarm at 26 h.
  - sha256 check, then age-decrypt with `~/.config/geeksuite/backup-key.age` and restore into throwaway `--network none` containers.
  - Counts must equal MANIFEST.
  - Then it runs `scripts/backup/check-duplicati.sh`, which reads Duplicati's server DB read-only via a temp copy, alerts on stale/failed jobs and stale bind mounts, and warns at ≥90% target disk. It also runs standalone at 07:30.
- **Restore:** `scripts/backup/restore.sh --list | --set S --verify | --component mongo|postgres|influx|env|library --target scratch|live [--db NAME] [--dry-run|--yes]`.
- **Alarm config:** `~/.config/geeksuite/backup.env` holds `HEALTHCHECK_URL`, `VERIFY_HEALTHCHECK_URL`, `DUPLICATI_HEALTHCHECK_URL` and `ALERT_WEBHOOK`. It stores names only until Chef fills in the values.
- **The private key must also live off-box** (Bitwarden). Without it, every set is ciphertext.
- **Redis is deliberately not backed up** (transient session/rate-limit state).

## 15. The Attic's key (ThingGeek, 2026-10-02)

ThingGeek's Attic (family documents; `DOCS/THINGGEEK_PLAN.md` "The Attic") seals every
identifier and every file with AES-256-GCM under **`THINGGEEK_VAULT_KEY`**.

- **Where:** `apps/thinggeek/.env.production` ONLY. basegeek does **not** get it — the gateway
  never decrypts (it checks vault sessions in Mongo, no secret needed). Never put it in a compose
  `environment:` block, a commit, a log or a ticket.
- **Generate** (once, on the box; print it nowhere else):
  ```
  openssl rand -base64 32
  ```
  Add the line `THINGGEEK_VAULT_KEY=<that value>` to `apps/thinggeek/.env.production` with an
  editor. Optional: `THINGGEEK_VAULT_KEY_VERSION=1` (the default).
- **Copy it to Bitwarden** ("ThingGeek Attic key", with its version). **Key lost = every Attic
  document is unrecoverable** — the images and numbers are ciphertext without it. The nightly
  backup also carries it (inside the age-encrypted env tarball, §14), so the backup age key
  decrypts the Attic too: guard that key accordingly.
- **Apply it — Watchtower will NOT** (it never re-reads `.env.production`; §6, landmine):
  ```
  cd apps/thinggeek && docker compose up -d thinggeek
  ```
  Check: `docker logs thinggeek 2>&1 | grep attic_key` → `attic_key_loaded` (never the key).
  Without it: `attic_key_unavailable`, and `/api/attic/*` answers 503 ATTIC_UNAVAILABLE (the rest
  of ThingGeek works; nothing is ever served in plaintext).
- **Passkeys' RP ID** is `thinggeek.clintgeek.com` by default. Dev only: `ATTIC_RP_ID=localhost`
  and `ATTIC_ORIGINS=http://localhost:1821` in `.env.local`.

### Deploy order (the first Attic deploy)

1. basegeek (schemas + gateway: `graphql/thinggeek/attic/`). Confirm the gateway is up before
   anything selects the new fields (memory: schema changes vs deploy order). Nothing in basegeek's
   env changes.
2. Set `THINGGEEK_VAULT_KEY` in `apps/thinggeek/.env.production` (above).
3. thinggeek (backend + frontend), then `cd apps/thinggeek && docker compose up -d thinggeek` so
   the new env var is read.

Out of order: thinggeek before basegeek → the Attic pages, the Attention panel and a thing's
"In the Attic" line error quietly (each has its own query; the rest of each page is fine) and the
Attic shows "didn't load". thinggeek without the key → the Attic shows "The Attic is closed".
Neither exposes anything.

### Forgotten PIN / lost phone

- A member who can still unlock with a fingerprint changes the PIN from the Attic ("Your lock").
- Both lost: delete that member's row from `thinggeek.attic_vault_credentials` (by `userId`) on
  the box; their next visit is a fresh set-up. Their documents are untouched (the key is the
  server's, not the PIN's). Do it only for the member who asked, in person.

### Rotation (sketch — the re-seal script is not written yet)

1. Generate a new key; in `.env.production` set `THINGGEEK_VAULT_KEY=<new>`,
   `THINGGEEK_VAULT_KEY_VERSION=2`, `THINGGEEK_VAULT_KEYS_RETIRED=1:<old>`; store both in
   Bitwarden.
2. `docker compose up -d thinggeek`. New seals use v2; v1 items still open.
3. Re-seal every `attic_documents.secrets.*` with `v: 1` and every `attic_files` with
   `keyVersion: 1` (script to write: open with v1, seal with v2, atomic per item). PINs: the
   pepper changes with the key, so members re-set their PIN after rotation (passkeys unaffected).
4. When nothing at v1 remains, drop `THINGGEEK_VAULT_KEYS_RETIRED` and `compose up -d` again.
