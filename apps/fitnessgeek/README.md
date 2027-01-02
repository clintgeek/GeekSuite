# fitnessgeek

Nutrition and fitness tracking app in the GeekSuite. Tracks food intake,
weight, macros (including keto mode), medications, and Garmin activity. AI
assists with meal suggestions and food search.

---

## Main features

- **Food log** — search USDA, FatSecret, OpenFoodFacts, and local DB; log meals by type; AI-powered composite query parsing
- **Weight tracking** — daily log, goal setting, trend charts
- **Macro tracking** — standard calorie-first or keto net-carb-first mode with mode-aware dashboard hero
- **Medications** — add/edit medications, a daily "did you take them?" checklist, PDF export (refill tracking removed 2026-09-27)
- **Garmin integration** — activity, steps, sleep via Garmin OAuth
- **AI meal suggestions** — via basegeek's AI service (Claude)
- **InfluxDB health dashboard** — time-series metrics via own Influx instance
- **SSO** — login via basegeek; all auth proxied through `/api/auth/*`

---

## Quick start (dev)

Node 20. Install once, at the repo root (a `pnpm` workspace):

```bash
pnpm install
```

**Backend:**
```bash
cd apps/fitnessgeek/backend
cp ../env.example .env     # fill in real values
PORT=5002 pnpm start       # the port Vite proxies /api to
```

**Frontend:**
```bash
cd apps/fitnessgeek/frontend
pnpm run dev               # Vite on 5173; /api → localhost:5002, /graphql → localhost:3002
```

Dev note: BaseGeek issues cookies scoped to `.clintgeek.com`. In dev mode
the backend rewrites `Set-Cookie` headers to `localhost` so sessions persist.
See `DOCS/LOCAL_AUTH_NOTES.md` for details.

---

## Deploy

Normal deploys are a push to `main` (CI → GHCR → Watchtower; root `DOCS/CICD.md`).
See root [`DEPLOY.md`](../../DEPLOY.md) for the consolidated-in-source-tree
deployment convention. The manual, break-glass path, from the repo root:

```bash
./build.sh fitnessgeek
```

This builds the image and deploys via `apps/fitnessgeek/docker-compose.yml`.
The container is named `fitnessgeek`. Env lives in
`apps/fitnessgeek/.env.production` (gitignored).

There is no dev compose file — it referenced pre-pnpm-workspace `backend`/`frontend`
services and its `npm install` at boot couldn't resolve the app's `workspace:*`
deps anyway. Removed 2026-09-05; run backend/frontend natively per "Quick start"
above.

---

## Env vars

[`env.example`](env.example) is the full list, with what each one does. The
ones it cannot run without are `MONGODB_URI` and `KEY_VAULT_SECRET`.

---

## Architecture

fitnessgeek is a single Docker image: Node.js backend (Express, ES modules,
port 3001) that also serves the built React+Vite frontend (published on host
port 4080). The backend talks to
basegeek via GraphQL (`@geeksuite/api-client`) for cross-app domain data and
directly via REST for auth proxy, AI, and Garmin OAuth. MongoDB is the
primary store, shared with the suite via `MONGODB_URI`. Redis caches food
API responses (7-day TTL) and AI classification results. InfluxDB is used
for time-series health metrics. Structured logging via pino + pino-http;
every request gets a `X-Request-Id`. Six frontend services share a single
axios instance via `setupAxiosInterceptors` from `@geeksuite/auth`.

See `DOCS/` for deeper topics.

---

## External integrations

| Integration | Purpose | Key env var(s) |
|---|---|---|
| **USDA FoodData Central** | Raw ingredient nutrition data | `USDA_API_KEY` |
| **OpenFoodFacts** | Barcodes, international products (no key required) | — |
| **FatSecret** | Restaurant and branded foods | `FATSECRET_CLIENT_ID`, `FATSECRET_CLIENT_SECRET` |
| **Garmin Connect** | Activity, steps, sleep via OAuth | Garmin credentials stored in user settings |

---

## Further reading

- [`DOCS/ARCHIVE/HARDENING_2026-04.md`](DOCS/ARCHIVE/HARDENING_2026-04.md) — April 2026 hardening pass: boot, shutdown, logging, CORS, axios consolidation
- [`DOCS/LOCAL_AUTH_NOTES.md`](DOCS/LOCAL_AUTH_NOTES.md) — How cookie rewriting keeps BaseGeek SSO working on localhost
- [`DOCS/ARCHIVE/`](DOCS/ARCHIVE/) — Historical design docs: keto mode plan, food lookup plan, upgrade plan, issue plan, docker deployment, theme test guide
