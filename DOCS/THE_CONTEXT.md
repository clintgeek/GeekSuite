# GeekSuite — The Context

> Suite overview and the invariants code comments cite (§3). Operations live in `DOCS/RUNBOOK.md`; `DOCS/CONTEXT.md` is the SSO reference, not a second copy of this file. Everything else: `DOCS/README.md`. App list, ports and packages re-checked against the tree 2026-11-15.

Master architecture context and canonical reference for the GeekSuite monorepo.
Maintained as the primary orientation and operating truth for Sage and the engineering squad.

---

## 1. System Architecture Overview

GeekSuite is a self-hosted, multi-tenant productivity and life-management ecosystem composed of **12 applications** (all running; GeekDay deployed 2026-11-20), shared backend services, and a unified authentication and data access layer.

```mermaid
graph TD
    Client["Browser / PWA Client"] --> Edge["NGINX Edge (80 / 443)<br/>clintgeek.com"]
    Edge -->|"*.clintgeek.com"| Apps["App Frontend & Services"]
    Edge -->|"*/graphql"| Gateway["Apollo GraphQL Gateway<br/>(basegeek :8987)"]
    
    subgraph Suite Apps [12 Applications]
        basegeek["basegeek (:8987)<br/>Auth, Gateway, AI, Admin"]
        bookgeek["bookgeek (:1800)<br/>Library, Baskets, E-Reader"]
        todogeek["todogeek (:5005)<br/>Tasks & Habits"]
        fitnessgeek["fitnessgeek (:4080)<br/>Nutrition, Vitals, Garmin"]
        flockgeek["flockgeek (:5001)<br/>Flock Management, Eggs"]
        notegeek["notegeek (:9988)<br/>Typed and Handwritten notes"]
        startgeek["startgeek (:3000)<br/>Launcher, Hero, Dock"]
        storygeek["storygeek (:9977)<br/>Creative Writing, Codex"]
        gamegeek["gamegeek (:1810)<br/>Game Library (Playnite)"]
        thinggeek["thinggeek (:1820)<br/>Household Inventory, Attic"]
        newsgeek["newsgeek (:1830)<br/>Local-first News Briefing"]
        geekday["geekday (:1840)<br/>Daily Page, Handwriting"]
    end
    
    Gateway --> Datastores
    Apps --> Datastores
    
    subgraph Datastores [Shared Infrastructure (datageek_network)]
        Mongo[("MongoDB (:27018)<br/>userGeek & App Collections")]
        Postgres[("PostgreSQL (:55432)<br/>AI Config & Catalog")]
        Redis[("Redis (:6380)<br/>Sessions, Rates, Tokens")]
        Influx[("InfluxDB (:8086)<br/>Vitals & Request Metrics")]
    end
```

### 1.1 Central Auth Authority (basegeek SSO)
- **Host**: `https://basegeek.clintgeek.com` (host port `8987`).
- **User DB**: MongoDB `userGeek` database and collection on the shared instance (`192.168.1.17:27018`).
- **Cookie Domain**: `.clintgeek.com` — all subdomains share session cookies.
- **SSO Tokens**:
  - `geek_token` (Access JWT, 1-hour TTL, `HttpOnly: true`, `SameSite=Lax`, `Secure`).
  - `geek_refresh_token` (Refresh token, 30-day TTL, `HttpOnly: true`, `SameSite=Lax`, `Secure`, rotated on use with reuse-detection).
  - `geek_csrf` (Double-submit CSRF token, 30-day TTL, `HttpOnly: false`, `SameSite=Lax`, `Secure`).
- **Bootstrap Contract**: Apps do not read access tokens in JS. Frontends call `/api/users/me` or `/api/auth/refresh` through `@geeksuite/auth` / `@geeksuite/user`.

### 1.2 Apollo GraphQL Gateway
- **Single Apollo Server**: Mounted at `/graphql` in `apps/basegeek/packages/api/src/server.js` (host port `8987`).
- **Nginx routing**: Every app's Nginx configuration proxies `/graphql` to `http://192.168.1.17:8987/graphql`. The browser communicates with its own origin, avoiding cross-origin issues.
- **Merged schema**: Combines `shared`, `basegeek`, `todogeek`, `fitnessgeek`, `flockgeek`, `bookgeek`, `notegeek`, `gamegeek`, `thinggeek` (plus its `attic`), `newsgeek`, `glance`, and `suitetags` typeDefs/resolvers (the list is `apps/basegeek/packages/api/src/graphql/index.js`) via `@graphql-tools/merge`.
- **Ownership & Auth**: Resolvers enforce user ownership using `context.user` verified via in-process JWT validation against `userGeek`.

### 1.3 Active Applications & Port Map
All containers run on `server` (`192.168.1.17`) attached to `datageek_network` (bridge):

| App | Host Port | Internal Port | Stack | Status / Role |
|-----|-----------|---------------|-------|---------------|
| **basegeek** | `8987` | `8987` | Vite + React / Node + Express | SSO authority, GraphQL gateway, AIGeek director |
| **bookgeek** | `1800` | `1800` | Vite + React + MUI 5 / Node | Book catalog, format conversion, device baskets |
| **todogeek** | `5005` | `5005` | Vite + React + MUI 5 / Node | Tasks (pure GraphQL consumer) |
| **fitnessgeek** | `4080` | `3001` | Vite + React / Node (ESM, v20) | Nutrition, weights, vitest suites, Garmin sync |
| **flockgeek** | `5001` | `5001` | Vite + React / Node + Express | Poultry tracking, harvest logging |
| **notegeek** | `9988` | `9988` | Vite + React / Node + Express | Note-taking (Typed and Handwritten notes), tags |
| **startgeek** | `3000` | `3000` | Vite + React + Tailwind (serve) | Standalone launcher, quick-glance, dock |
| **gamegeek** | `1810` | `1810` | Vite + React + MUI 5 / Node + Express | Game library fed by Playnite exports |
| **thinggeek** | `1820` | `1820` | Vite + React + MUI 5 / Node + Express | Household inventory; the Attic (sealed documents) |
| **newsgeek** | `1830` | `1830` | Vite + React + MUI 5 / Node + Express | Local-first news briefing; feed ingest worker |
| **geekday** | `1840` | `1840` | Vite + React + MUI 5 / Node + Express | Pen-first daily page: a day's TodoGeek tasks beside a handwriting page stored in NoteGeek. No database; Vite dev port `1841` |
| **mailgeek** | `2525` (SMTP, LAN address only), `1850` (HTTP, loopback only) | `2525`, `1850` | Node + Express + smtp-server, no frontend | The suite's one outgoing mail relay (built 2026-12-06, not yet live): `apps/mailgeek/DOCS/CONTEXT.md`. Not one of the 12 apps: a service with no UI of its own |
| **storygeek** | `9977` | `9977` | Vite + React / Node + Express | Interactive writing, narrative generation |

### 1.4 Shared Packages (`packages/*`)
- **`@geeksuite/auth`**: SSO client hooks (`useAuth`, `AuthProvider`), Axios cookie/token interceptors, CSRF header attachment, BroadcastChannel logout.
- **`@geeksuite/user`**: User store, ThemeProvider, `themePreboot` Vite plugin, server-side session validator (`localSessionValidator`, `optionalUser`, `requireUser`).
- **`@geeksuite/api-client`**: `GeekSuiteApolloProvider` — shared Apollo Client preconfigured with auth link, CSRF headers, and error retry handlers.
- **`@geeksuite/ui`**: Shared MUI component library, GeekShell, GeekTopBar, GeekSidebar, GeekBottomNav, GeekDialog, GeekSheet, GeekFab, themes. `GeekSheet` keeps one instance of its children across the `md` breakpoint (built 2026-11-25): they render once through a portal into a stable host that the current surface's body adopts, so a tablet rotation keeps typing, focus and scroll. The body gains two `display:contents` wrappers, and the enter animation replays on a flip. `GeekToastProvider`'s `actionDuration` now defaults to `Math.max(duration, GEEK_TOAST_ACTION_DURATION)`.
- **`@geeksuite/utils`**: ISO-8601 calendar date (`toUtcMidnight`, `utcMidnightToday`, `utcDateString`) and local instant (`localDateString`) helpers.
- **`@geeksuite/logger`**: Standardized Pino HTTP logger and serializers with automatic credential redaction (passwords, tokens, cookies).
- **`@geeksuite/schemas`**: Canonical Mongoose schema definitions shared across apps and gateway (FitnessGeek models, tripwire tests).
- **`@geeksuite/crypto-vault`**: AES-256-GCM symmetric encryption for secrets at rest (`KEY_VAULT_SECRET`).
- **`@geeksuite/tags`**: The suite tag standard (lowercase kebab, `/` nesting) — see `DOCS/TAG_STANDARD.md`.
- **`@geeksuite/collection`**: Library/collection pieces shared by BookGeek and GameGeek.
- **`@geeksuite/task-grammar`**: Task-input grammar shared by TodoGeek and NoteGeek's handwritten journal.
- **`@geeksuite/ink`**: The pen and ink helpers NoteGeek's handwritten editor and GeekDay's day page share (pen button, pen key, two-finger tap, Fine pen, palm rule, `createPenPrefs`, lasso geometry, sketch body checks, sketch PNG export). Pure JS: no tldraw or React import.
- **`@geeksuite/backdrop`**: Picks and preloads a wallpaper from basegeek's backdrop service.
- **`@geeksuite/mail`**: `sendMail({...})` for suite backends: hands the message to MailGeek over HTTP (`MAILGEEK_URL`, `MAILGEEK_KEY`). No SMTP settings in the app.
- **`@geeksuite/eslint-config`**: Shared ESLint 9 flat config across packages and applications.

### 1.5 Shared Datastores
All datastores run under Docker Compose in `apps/basegeek/docker-compose.yml`:
- **MongoDB** (`datageek_mongodb`): Port `27018 -> 27017`. Auth database `userGeek`, plus per-app databases.
- **PostgreSQL** (`datageek_postgres`): Port `55432 -> 5432`. Relational store for AI configuration, models, and provider metadata.
- **Redis** (`datageek_redis`): Port `6380 -> 6379`. Session validation, rate limiting, and token rotation tracking.
- **InfluxDB** (`datageek_influxdb`): Port `8086 -> 8086`. Time-series metrics (Garmin health vitals, system metrics).

---

## 2. Core Reference Links

For granular, domain-specific specifications and operational procedures, link directly to:

- [DOCS/RUNBOOK.md](file:///mnt/Media/Projects/GeekSuite/DOCS/RUNBOOK.md) — Comprehensive operations manual: box architecture, network topology, container environments, Nginx reverse proxy, CI/CD pipeline, Watchtower updates, and known failure modes.
- [DOCS/CONTEXT.md](file:///mnt/Media/Projects/GeekSuite/DOCS/CONTEXT.md) — SSO deep dive: token specs, cookie attributes, double-submit CSRF mechanics, refresh rotation, and 503 auth unavailable contracts.
- [DOCS/GRAPHQL.md](file:///mnt/Media/Projects/GeekSuite/DOCS/GRAPHQL.md) — Apollo Gateway documentation: schema composition, shared types (`AIProvenance`, `DeleteResponse`), and complete per-app query/mutation surfaces.
- [DOCS/CICD.md](file:///mnt/Media/Projects/GeekSuite/DOCS/CICD.md) — GitHub Actions workflows (`ci.yml`, `release.yml`, `mobile-harness.yml`), GHCR image tagging, and deployment mechanics.
- [DOCS/GEEK_SUITE_DESIGN_LANGUAGE.md](file:///mnt/Media/Projects/GeekSuite/DOCS/GEEK_SUITE_DESIGN_LANGUAGE.md) — Visual standards: Studio Slate and GeekSuite tokens, typography, dark/light contrast rules, and mobile shell grammar.
- [DOCS/WORK_LOG_2026-11.md](file:///mnt/Media/Projects/GeekSuite/DOCS/WORK_LOG_2026-11.md) and [DOCS/SUITE_TODO.md](file:///mnt/Media/Projects/GeekSuite/DOCS/SUITE_TODO.md) — what shipped and what is open. (`STATUS.md` was a frozen September snapshot; it is in `DOCS/ARCHIVE/`.)
- [DEPLOY.md](file:///mnt/Media/Projects/GeekSuite/DEPLOY.md) — Deployment instructions, shared secret requirements, and environment configuration.

---

## 3. Known Critical Rules & Contracts

### 3.1 UTC in Containers
- **All Docker containers run in UTC** (no tzdata dependency; Q42 maintains container clock at UTC).
- **Date Separation Principle**:
  - **Calendar Dates** (due dates, log dates, egg harvests, streaks): Must be stored and queried as **UTC midnight** (`00:00:00.000Z`). Use `@geeksuite/utils` (`toUtcMidnight`, `utcMidnightToday`, `utcDateString`, `displayCalendarDate`). Never mix with local midnight or un-normalized ISO strings.
  - **Instants in Time** (created timestamps, audit events, sensor readings): Store as full ISO-8601 UTC strings. Format for display using the browser's local timezone.
- **No Local Midnight in Queries**: Never use `setHours(0,0,0,0)` on backend dates; use `setUTCHours(0,0,0,0)`.

### 3.2 Cookie-First Authentication & CSRF
- **HttpOnly Access & Refresh**: `geek_token` and `geek_refresh_token` are `HttpOnly: true`. Web clients never touch them directly; no tokens in `localStorage`.
- **Double-Submit CSRF (`geek_csrf`)**:
  - State-changing requests (`POST`, `PUT`, `PATCH`, `DELETE`) authenticated by cookie to basegeek must transmit `X-CSRF-Token` header matching the `geek_csrf` cookie value.
  - Handled automatically by `@geeksuite/auth` (Axios interceptor) and `@geeksuite/api-client` (Apollo link).
  - Current mode: `CSRF_TOKEN=report` (monitored for zero warnings before flipping to `enforce`).
- **Cross-Tab Logout**: Handled via BroadcastChannel name `geeksuite-auth` and message `{ type: "LOGOUT" }`.

### 3.3 The 503 Auth Unavailable Contract
- **Contract Definition**: When session validation is temporarily unreachable (network blip, gateway timeout, database lag, DNS failure), backends must return:
  ```http
  HTTP/1.1 503 Service Unavailable
  Retry-After: 5
  Content-Type: application/json

  { "message": "Authentication service unavailable", "code": "AUTH_UNAVAILABLE", "retryAfter": 5 }
  ```
- **Fails Closed on Both Paths**: Holds for `requireUser()` AND `optionalUser()`. An unavailable check must **never** fall through to anonymous mode, which would cause downstream resolvers to return `UNAUTHENTICATED`.
- **Client Handling**: Clients must **never** log out or clear session on 503 or 5xx status codes. Only an explicit 401 or GraphQL `UNAUTHENTICATED` error initiates a logout sequence.
