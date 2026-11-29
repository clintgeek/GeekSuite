# NewsGeek — plan and spec

*Written 2026-10-10 from Chef's design conversation (pasted brainstorm: "build the news
reader you wish Google News were") and the decisions below. Status: N0 live (ingest,
Latest, Sources, reader-added sources, the Source sheet); the front page (Today, per-reader
ranking) built 2026-10-11 ahead of clustering; ingest hygiene (platform throttle, path
rules, excerpt boilerplate, display-time duplicate collapse) built 2026-10-11; N1 phase 1 (embeddings and the golden-set tools, `apps/newsgeek/DOCS/CLUSTERING.md`) built 2026-10-11; **N1 phase 2 (story assignment), coverage in the ranking, Top Stories, story grouping on every list and the story page built 2026-11-27** ("Stories on the front page" below); the rest of N2 (read state, Saved, follows) not started.*

## What it is

A calm, bounded news briefing that is **local first**. The payoff moments:
- opening it in the morning and being **done in five minutes**: ~25 stories, not 150
  headlines, and an end to the list;
- **one story, many sources**: twelve outlets covering one event is one card that says
  "12 sources", not twelve headlines;
- **Clark and Hot Spring County news nobody else aggregates**: Arkadelphia, Malvern,
  Hot Springs, down to a town that produces two stories a week;
- knowing **why** every story is on the screen.

What it is not: Google News with my name on it, an infinite feed, a reader that
republishes articles, or a recommendation loop.

## Decisions (Chef, 2026-10-10)

| Topic | Decision |
|---|---|
| Name | **NewsGeek**, `newsgeek.clintgeek.com`, host port **1830** (1800/1810/1820 taken) |
| Who | **Any suite user.** Sources, articles and stories are shared (public facts). Follows, mutes, section quotas, read state and saved stories are **per user**. No allowlist. |
| MVP | **Briefing + clustering.** Ingest, feed health, embedding clustering, the bounded briefing, the story page, Saved, follow/mute. **No LLM summaries in v1.** |
| Coverage | **Local + state + national/world + tech/interest sections**, all in v1. |
| Official sources | **In v1, badged separately.** City/county notices and NWS alerts are `official`. They never count as coverage of a journalism story; they can sit beside one as "related official notice". |
| Article text | **Never scraped, never reproduced.** We store the title, the feed's own excerpt, the link and the metadata. Reading happens at the publisher. |
| Identity | **County Gazette**: the suite calls it NewsGeek, and the interface reads like a modern local paper. (Chef, 2026-10-10. Details in N2.) |
| Paywalls | **A per-reader "Free to read" switch** (Chef, 2026-10-10), stored server-side per user, **off by default**. On, stories that need a subscription are hidden from the reader's lists; off, everything shows. Nothing is deleted. **Metered counts as paywalled** (`metered` and `hard` both hide). A direct source is judged by its own `access.paywall`; an aggregator (Google News) item by its real publisher's domain against `PAYWALLED_DOMAINS` (`@geeksuite/schemas/newsgeek/paywalls`, suffix match on a label boundary). Sources show a PAYWALL / METERED badge. |
| AI in the critical path | **Local embeddings only** (`datageek_embeddings`, Ollama `mxbai-embed-large`, the same service NoteGeek uses). On-box, free, no provider. LLM features are phase 2 via aiGeek with `need:` routing. |

## Architecture (the ThingGeek/GameGeek pattern)

- **Data in basegeek's gateway:** `graphql/newsgeek/`, for reading stories, prefs, read state
  and saved stories, and for managing sources (admin-gated writes).
- **Schemas once:** `@geeksuite/schemas/newsgeek/*`, shared by the gateway and the backend.
- **Backend** `apps/newsgeek/backend` owns jobs: feed polling, normalization, dedupe,
  embedding, clustering, feed health, retention purge. The UI never calls it directly
  except for "check this feed now" (admin).
- **Frontend** `apps/newsgeek/frontend`: React 18, MUI 5, `@geeksuite/ui` shell, VitePWA,
  phone-first. Its own identity (see Open questions).
- **Registration:** the GameGeek checklist (`DOCS/GameGeekPlan.md` §9), all 17 rows,
  including the nginx vhost, the compose `dns:` pin, the Watchtower label and the first
  `compose up -d`. No uploads, so the default 1 MB nginx body limit is fine.

## Data model

```js
// Source — newsgeek.sources (shared, admin-managed)
{ name, homepage,
  kind: 'journalism'|'official'|'aggregator',     // aggregator = Google News search feeds
  sections: ['local'|'state'|'national'|'world'|'tech'|...],
  places: [placeId],                              // what it covers, for locality + the coverage view
  feeds: [{ url, format: 'rss'|'atom'|'nws',
            pollEveryMin, etag, lastModified,
            lastFetchAt, lastOkAt, lastItemAt, consecutiveFailures, lastError }],
  status: 'discovered'|'verified'|'active'|'broken'|'retired',
  access: { paywall: 'none'|'metered'|'hard', content: 'title'|'excerpt'|'full' },
  pathExclude: [String],                          // URL-path regexes dropped at ingest (2026-10-11, admin-only)
  notes, timestamps }

// Place — newsgeek.places (gazetteer, data not code)
{ name, kind: 'town'|'county'|'region'|'state'|'country', parentId, aliases: [String], fips? }
// Seeded: Caddo Valley, Arkadelphia, Gurdon, Malvern, Hot Springs, Bismarck, Donaldson…,
// Clark County, Hot Spring County, Garland County, Arkansas, US.

// Article — newsgeek.articles (shared, retention 90 days)
{ sourceId, feedUrl, guid, url, canonicalUrl, title, excerpt, author, publishedAt, fetchedAt,
  places: [placeId],          // the source's places + gazetteer matches in title/excerpt
  syndicationKey,             // normalized title hash; AP copy across 3 TV sites = one voice
  embedding: { model, vector } | null,
  storyId }

// Story — newsgeek.stories (shared)
{ title,                      // the earliest-or-best headline; never LLM-written in v1
  section, places: [placeId],
  articleIds, publisherCount, // distinct publishers; syndicated copies count once
  officialArticleIds,         // related official notices, kept apart
  firstSeenAt, lastArticleAt,
  centroid: { model, vector },
  mergedInto: storyId|null }  // merges keep the older id; ids never change meaning

// Per user
// NewsPrefs — newsgeek.prefs (one row per user, created on first write; no row = defaults)
{ userId,                     // String, unique; always from the session, never from args
  freeToReadOnly: false,      // the "Free to read" switch (2026-10-10). Built.
  // Front page (2026-10-11). Built:
  homePlaces: [placeId],      // the ring, ORDERED closest first, ≤12
  favoriteSourceIds: [String], lessSourceIds: [String],   // a source is in at most one
  sectionQuotas: { local?, state?, national?, world?, tech? },  // overrides; defaults 8/5/5/3/4
  // N2, not built yet:
  order: 'important'|'chronological',
  followTerms: [String], muteTerms: [String], mutedSourceIds: [ObjectId] }
// StoryState — newsgeek.storystate
{ userId, storyId, seenAt, seenPublisherCount, dismissedAt|null, savedAt|null }
// Saved stories outlive retention: savedAt pins the story and its articles from the purge.
```

## Gateway API, N0 (the contract the frontend builds against)

`graphql/newsgeek/` in basegeek. Reads need a signed-in suite user. Writes need
an **admin** (the `requireAdminUser` rule from `graphql/basegeek/resolvers.js`). Dates use
the shared `Date` scalar. The gateway never calls the NewsGeek backend: "check now" sets
the feeds' `nextPollAt` to now, and the worker (which polls every minute) picks it up.

```graphql
type NewsPlace { id: ID! slug: String! name: String! kind: String! parentId: ID }

type NewsFeed {
  id: ID! url: String! format: String! pollEveryMin: Int!
  lastFetchAt: Date lastOkAt: Date lastItemAt: Date lastNewItemAt: Date
  consecutiveFailures: Int! lastError: String lastHttpStatus: Int stale: Boolean!
  health: String!      # ok | stale | failing | broken | never  (derived, see below)
}

type NewsSourceAccess { paywall: String! content: String! }

type NewsSource {
  id: ID! slug: String! name: String! homepage: String
  kind: String!        # journalism | official | aggregator
  sections: [String!]! places: [NewsPlace!]! status: String!
  access: NewsSourceAccess! feeds: [NewsFeed!]! blockedDomains: [String!]! notes: String!
  articlesLast7d: Int!
  paywalled: Boolean!  # access.paywall is metered or hard (PAYWALLED_LEVELS)
}

type NewsArticle {
  id: ID! title: String! url: String! excerpt: String!
  publisher: String! publishedAt: Date! expiresAt: Date
  sourceId: ID! sourceName: String! sourceKind: String! sections: [String!]!
  places: [NewsPlace!]!
}

type NewsArticlePage {
  items: [NewsArticle!]! nextBefore: Date
  hiddenPaywalled: Int!  # what "Free to read" left out of this list (same filters, ignoring the cursor); 0 when off
}

type NewsViewer { isAdmin: Boolean! }

type NewsPrefs { freeToReadOnly: Boolean! }       # per reader; defaults when never set
input NewsPrefsInput { freeToReadOnly: Boolean }

input NewsFeedInput { url: String! format: String pollEveryMin: Int }
input NewsSourceInput {
  slug: String name: String homepage: String kind: String sections: [String!]
  placeIds: [ID!] feeds: [NewsFeedInput!] paywall: String content: String
  blockedDomains: [String!] notes: String
}

extend type Query {
  newsViewer: NewsViewer!
  newsPrefs: NewsPrefs!
  newsPlaces: [NewsPlace!]!
  newsSources(status: String): [NewsSource!]!
  newsSource(id: ID!): NewsSource
  # Chronological, newest first. N0's reading view. The briefing replaces it in N2.
  newsArticles(section: String, placeId: ID, sourceId: ID, before: Date, limit: Int): NewsArticlePage!
}

extend type Mutation {
  newsCreateSource(input: NewsSourceInput!): NewsSource!              # admin
  newsUpdateSource(id: ID!, input: NewsSourceInput!): NewsSource!     # admin; feeds replace by url, keeping poll state
  newsSetSourceStatus(id: ID!, status: String!): NewsSource!          # admin
  newsCheckSourceNow(id: ID!): NewsSource!                            # admin; sets nextPollAt = now
  newsSetPrefs(input: NewsPrefsInput!): NewsPrefs!                    # any signed-in user; own row only (upsert)
}
```

**`health`, derived in one shared function**: `never` (not fetched yet), then `broken` (the
source status is broken, or failures ≥ BROKEN_AFTER_FAILURES), then `failing` (failures > 0),
then `stale`, then `ok`.

**`newsArticles` rules:**
- `limit` defaults to 50 and is capped at 100.
- `section` filters by the article's source's sections.
- `placeId` matches the place or any of its descendants.
- Expired NWS alerts are excluded.
- `retired` sources are excluded.
- **"Free to read"** (the caller's `freeToReadOnly`): when on, articles from a source whose
  `access.paywall` is `metered` or `hard` are excluded, and so are aggregator items whose
  `publisherDomain` matches `PAYWALLED_DOMAINS` (one anchored regex, label-boundary suffix).
  The exclusion is in the Mongo query, so pages stay full and the `before` cursor still works.
  `hiddenPaywalled` costs one extra `countDocuments`, and only when the switch is on.

## Reader-added sources (Chef, 2026-10-10)

"Anyone should be able to add whatever they want. They can default off for others."

### Rules
- **Anyone signed in can add a source.**
  - It is **on for them and off for everyone else** (`defaultOn: false`, `addedBy: <userId>`).
  - The starter sources and anything an admin promotes are **on for everyone**
    (`defaultOn: true`; a missing field reads as true, so existing rows need no migration).
- **Per-reader switches:** any reader can turn any source on or off for themselves.
  `NewsPrefs.sourcesOn` and `sourcesOff` hold the source ids.
- **What a reader sees:** a reader sees source S when S is not retired and one of these holds:
  - S is default-on and not in their `sourcesOff`;
  - S is in their `sourcesOn`;
  - they added S and it is not in their `sourcesOff`.

  `newsArticles` only ever returns articles from sources the caller sees.
- **One poll per feed.** Creating a source whose feed URL (normalized: lower-case host,
  no trailing slash, no fragment) already belongs to a source fails with
  `DUPLICATE_FEED`, and `extensions.sourceId` points at the existing one so the UI
  can offer "Already here — turn it on".
- **Edit rights:**
  - **The adder** may edit, check-now, and set the status of their own source to
    `active`/`retired`.
  - **Admins** may do all of that on any source, plus `newsSetSourceDefaultOn`
    ("On for everyone").
  - Non-admins can never set `defaultOn` or `kind: 'aggregator'`.
- **Visibility of the adder:** admins see `addedByName`; everyone else gets null. Everyone
  gets `addedByMe`.
- **Abuse limits:** at most **20 sources created per user per rolling 24h** and **200 sources
  added per user in total** (`RATE_LIMITED`).
- **SSRF guard (non-negotiable).** Every outbound fetch (the ingest worker AND discovery)
  goes through one guard in the backend:
  - http(s) only; ports 80, 443 and 8080 only;
  - the hostname is resolved and **every** resolved address is refused if it is private,
    loopback, link-local, CGNAT, multicast or unspecified (v4 and v6, including mapped
    v4), and redirects are followed manually (max 5), re-checking each hop;
  - no credentials in URLs;
  - the existing timeout and body caps apply.

  A refused URL is a clear error ("That address isn't on the public internet"), never a
  fetch.

### Discovery: `POST /api/discover` (newsgeek backend, any signed-in user)
- **Request** `{ url }` → **response**
  `{ ok, site: { name, homepage }, feeds: [{ url, format, items, newest, sampleTitles: [3] }],
  paywall: { level: 'none'|'metered'|'hard'|'unknown', evidence }, suggest: { name, kind,
  sections, placeSlugs }, existingSourceId, message }`.
- **Finding feeds:**
  - the page's `<link rel="alternate">` feeds;
  - if the URL is itself a feed, use it;
  - the usual paths: WordPress `/feed/`, Blox `/search/?f=rss&t=article&l=50`, CivicPlus
    `RSSFeed.aspx?ModID=1&CID=All-newsflash.xml`, Wix `/blog-feed.xml`, `/rss`,
    `/rss.xml`, `/feed.atom`, `/index.rss`.

  Each candidate is validated by parsing it.
- **Paywall:** one article page, checked with the same markers as the 2026-10-10 check
  (`isAccessibleForFree`, Zephr/Piano, CherryRoad, PMPro, "premium content",
  "subscribers only").
- **Suggestions:**
  - `kind`: `official` for .gov/.us/.mil/k12 hosts or CivicPlus, else `journalism`.
  - `placeSlugs`: gazetteer matches over the site name and sample titles, using the same
    matcher.
- **Budget:** at most **10 requests** per discovery, and **30 discoveries per user per hour**.
- **No feed:** respond `ok:false` with a plain message ("No feed found — this site only
  publishes web pages").

### Gateway additions
```graphql
type NewsSource {   # added fields
  defaultOn: Boolean!  onForMe: Boolean!  addedByMe: Boolean!  canEdit: Boolean!
  addedByName: String  # admins only, else null
}
type NewsSuggestion { domain: String!  count: Int!  lastSeenAt: Date!  places: [NewsPlace!]!  sampleTitles: [String!]!  paywalled: Boolean! }
extend type Query {
  newsSuggestedSources: [NewsSuggestion!]!   # aggregator articles, last 30 days, grouped by publisherDomain,
                                             # minus domains any source already reads directly; top 30 by count
}
extend type Mutation {
  newsSetSourceOn(id: ID!, on: Boolean!): NewsSource!         # any reader, own prefs
  newsSetSourceDefaultOn(id: ID!, on: Boolean!): NewsSource!  # admin
}
# Changed: newsCreateSource is open to any signed-in user (rules above);
# newsUpdateSource / newsSetSourceStatus / newsCheckSourceNow are open to the adder of that source.
```

### Screens (phone first)
- **Sources:**
  - A **+** button opens the **Add a source** sheet: paste a link, then a preview card
    (name, feed, item count, newest, 3 headlines, paywall, suggested places), then
    **Add**.
  - On `DUPLICATE_FEED` the sheet offers "Already here — turn it on".
  - Sections: **In your paper** (on for me), **From other readers** (off for me,
    reader-added), **Turned off** (default-on but switched off). Each row has an on/off
    switch.
  - **Suggested** lists publishers seen in Google News results that we don't read
    directly: "magnoliareporter.com — 14 stories — Magnolia, El Dorado". "Check" opens the
    sheet prefilled with `https://<domain>`.
- **Source detail:**
  - for the adder or an admin: edit, check now, retire;
  - for admins: **On for everyone**.

### Open-with links (Chef, 2026-10-10)
Each reader can keep up to five "Open with…" link templates, used to open an article in a
reader service of their choosing.
- **Stored per reader:** `NewsPrefs.readerLinks: [{ label, template }]`. Set it through
  `newsSetPrefs(input: { readerLinks: [...] })`.
  - Sending a list replaces the whole list, and `[]` clears it.
  - Leaving it out leaves it unchanged, the same as `freeToReadOnly`.
- **Rules** (otherwise `BAD_USER_INPUT`, with a message that names the link):
  - at most 5 links;
  - the label is trimmed and must be 1 to 40 characters;
  - the template is at most 500 characters and must contain `{url}`;
  - only `{url}` and `{title}` may appear as placeholders;
  - once the placeholders are filled, the template must be an absolute `http:` or `https:` URL,
    for example `https://example.com/read?u={url}`.
- **The gateway only stores templates and never fetches them.** The client fills them in. No
  defaults are seeded.

```graphql
type NewsReaderLink { label: String!  template: String! }
type NewsPrefs { freeToReadOnly: Boolean!  readerLinks: [NewsReaderLink!]! }
input NewsReaderLinkInput { label: String!  template: String! }
input NewsPrefsInput { freeToReadOnly: Boolean  readerLinks: [NewsReaderLinkInput!] }
```

### Built: the server side (2026-10-10)
The frontend ships after this; everything here is additive or loosens a permission, so the
live frontend keeps working.
- **SSRF guard:** `apps/newsgeek/backend/src/lib/safeFetch.js`. Both `fetchFeed` (the worker)
  and discovery use it by default.
  - Hand-written CIDR checks: v4 private, loopback, link-local, CGNAT, multicast, reserved and
    TEST-NETs. v6 must be global unicast (2000::/3) outside documentation and 2001::/23.
    Mapped, NAT64 and 6to4 addresses are judged by the v4 address inside.
  - **IP pinning:** `http(s).request` gets a custom `lookup` that answers with the address that
    was vetted, and `agent: false`. Host, SNI and the certificate check still use the hostname.
  - A refused feed records `lastError: "That address isn't on the public internet."` and backs
    off like any other failure.
- **Discovery:** `POST /api/discover` (`src/discover/discover.js`, `src/routes/discoverRoutes.js`).
  - It returns the plan's shape. When `ok` is false it adds `code`: `NO_FEED` or
    `UNREACHABLE`.
  - A bad or unsafe URL gets a 400 with `{ ok:false, code:'BAD_URL'|'UNSAFE_URL', message }`.
  - Too many requests get a 429 with `{ ok:false, code:'RATE_LIMITED', retryAfterSec }` and a
    `Retry-After` header.
  - The 30-per-hour limit is in memory, per process, so a restart resets it.
  - Each redirect hop counts against the 10-request budget, and one request is kept back for
    the paywall check.
  - A domain on `PAYWALLED_DOMAINS` reports `metered` even when the markup shows nothing.
  - Paywall markers live in one function, `src/ingest/paywallMarkers.js`.
- **Feed identity:** `packages/schemas/newsgeek/feedUrl.js` (`normalizeFeedUrl`) is used by
  both the gateway and discovery. It also folds `http` into `https`, because two spellings of
  one feed would mean two polls.
- **Gateway codes:**
  - `DUPLICATE_FEED` sets `extensions { sourceId, sourceName, feedUrl }`. It applies to
    `newsUpdateSource` too, ignoring the source's own feeds.
  - `RATE_LIMITED` sets `extensions { limit: 20|200, window: '24h'|'total' }`.
  - Admin-only actions answer `ADMIN_REQUIRED`: someone else's source, a status other than
    active/retired, `kind: 'aggregator'`, `defaultOn`.
  - Admins are exempt from the add limits.
- **`NewsSourceInput.defaultOn`** (optional, admins only): an admin's new source is on for
  everyone unless it says `defaultOn: false`.
- **Sources keep `addedBy` for admins too.** Only seeded rows have none.
- **Every new source starts `active`**, the admin's included, and is polled on the next tick.
  N0's `discovered` default existed only for the hand-entry form.
- **Discovery can report `paywall.level: 'unknown'`, but `NewsSourceInput.paywall` only takes
  none, metered or hard.** The sheet sends `none` until someone marks the source.
- **`onForMe`** is exactly "the caller sees its articles", so it is false for a retired source.
  `newsSetSourceOn(on: true)` on a retired source returns `BAD_USER_INPUT`.

### Source sheet (Chef, 2026-10-10)
"Click a source in the newslist/newspaper and get to settings like marking it paid or whatever
else we can configure about it."

- **Where:** the publisher line above every headline on Latest is a button ("Settings for
  <publisher>", 44px) that opens a sheet (bottom sheet on a phone, dialog from md up). The
  headline still opens the article at the publisher, unless the reader chose another opener
  for that publisher (see "Opening (Chef, 2026-10-11)").
- **A direct source:** name, kind and paywall badges, feed health and stories this week;
  **In my paper** (`newsSetSourceOn`), **I subscribe** ("Keeps it when Free to read is on",
  heavier when the source is paywalled), **More from this source** (`/?source=<id>`) and
  **Source details** (`/sources/:id`).
- **A story through an aggregator** (Google News): the real publisher, its domain and "via
  <aggregator>"; **Hide this publisher** and **I subscribe** by domain
  (`newsSetPublisherPref`), **Look for a direct feed** (the Add a source sheet on
  `https://<domain>`, already looking) and **More from <aggregator>**.
- **`/?source=<id>`:** Latest asks `newsArticles(sourceId)`, shows a "Showing: <name> ×" pill,
  and puts the section flags away until the pill is dismissed (a source has fixed sections, so
  most flags would only show an empty page).
- **I subscribe** is also on every source's detail page, for every reader. **Settings →
  Publishers** lists subscribed sources (linked), subscribed publishers and hidden publishers
  (each with Remove).
- **Rules (per reader, the caller's own prefs row only):**
  - Free to read on: a subscribed source is never hidden, paywall or not; an aggregator item
    whose publisher domain is (under) a subscribed domain is never hidden. `hiddenPaywalled`
    counts only what was actually hidden.
  - A hidden publisher's aggregator items never show, whatever the switch. **Direct sources are
    never hidden by domain**: they have their own on/off.
  - Domains match like `PAYWALLED_DOMAINS`: a suffix on a label boundary (`nwaonline.com`
    covers `obits.nwaonline.com`). Turning a switch off in the sheet removes the entry that
    covers the story's domain.
  - A domain is stored lower-case without `www.` and must be a bare hostname (URLs, paths,
    ports and IP addresses are `BAD_USER_INPUT`). At most 100 subscribed and 200 hidden.

```graphql
type NewsArticle { publisherDomain: String  viaAggregator: Boolean! }   # added
type NewsSource  { subscribedByMe: Boolean! }                           # added
type NewsPrefs   { subscribedSourceIds: [ID!]!  subscribedDomains: [String!]!  mutedDomains: [String!]! }  # added
extend type Mutation {
  newsSetSourceSubscribed(id: ID!, on: Boolean!): NewsSource!   # NOT_FOUND / BAD_USER_INPUT like newsSetSourceOn
  newsSetPublisherPref(domain: String!, subscribed: Boolean, muted: Boolean): NewsPrefs!  # omitted flag = unchanged
}
```
Stored in `newsgeek.prefs` (`packages/schemas/newsgeek/prefs.js`): `subscribedSourceIds`,
`subscribedDomains`, `mutedDomains`. All additive: the gateway ships first, the UI after it is
live.

### Opening (Chef, 2026-10-11)
How an outbound story link opens. Two per-reader settings.

**1. This window or a new tab** (`NewsPrefs.openInNewTab`, default **true**, which was the
behaviour before).
- Set in Settings → **Reading** with the switch "Open stories in a new tab". The help line
  says: "Off: stories open here, and Back brings you back to NewsGeek."
- It applies to **every** outbound story link: the headline, "Open at publisher", the
  open-with links in the ⋯ menu, and the Also-in links.
- New tab: `target="_blank" rel="noopener noreferrer"`, or for menu items
  `window.open(u, '_blank', 'noopener,noreferrer')`.
- This window: a plain `<a href>` with no target and `rel="noreferrer"`, or for menu items
  `window.location.assign(u)`.

**2. A default opener per publisher** (`NewsPrefs.openers`). A reader can choose to open one
publisher's stories with one of their open-with links instead of the original link.
- **Link ids:** every reader link has `id` = a short hash of its **template** (12 hex
  characters of SHA-256, `readerLinkId` in `packages/schemas/newsgeek/prefs.js`), computed by
  the gateway. Renaming a link keeps its id. **Editing the template changes the id**, and the
  overrides that pointed at it fall back to the original link, by design. `newsSetPrefs`
  removes those entries when it replaces the links, and `newsPrefs` never returns an entry
  whose link is gone.
- **Keys:** a direct source by `sourceId`, or a publisher seen through an aggregator (Google
  News) by `domain`. Each entry has exactly one of the two.
- **`newsSetPublisherOpener(sourceId, domain, linkId)`** writes the caller's own row only.
  - Exactly one of `sourceId` and `domain` must be given, otherwise `BAD_USER_INPUT`.
  - The domain is normalised like the Source sheet's (`normalizePublisherDomain`).
  - An unknown `sourceId` is `NOT_FOUND`.
  - `linkId` must be one of the caller's current link ids (`BAD_USER_INPUT`).
  - `linkId` null or omitted means back to the original link, and the entry is removed.
  - At most **200** entries; replacing an existing one at the limit still works.
- **Resolution** (frontend, one pure helper: `utils/openUrl.js` `resolveStoryUrl`):
  - a direct source looks up the opener by `sourceId`;
  - a Google News item looks it up by `publisherDomain`, matched as a suffix on a label
    boundary (an opener for `reuters.com` covers `www.reuters.com` and `uk.reuters.com`);
  - if an opener is found and its link still exists, the URL is
    `buildReaderUrl(link.template, { url, title })`, with each value percent-encoded on
    its own;
  - otherwise it is the original `article.url`.

**The changed tap rule.** Before, tapping a story always opened the publisher. Now tapping a
story opens the publisher **unless the reader chose a different opener for that publisher**.
There are two exceptions, and both always use the original link:
- **"Open at publisher"** in the ⋯ menu always opens the original `article.url`;
- **Also-in** links always open each outlet's own original URL.

**Screens (change set B):**
- **Source sheet** (⋯ → Source settings): **"Open stories with"** lists "Original link
  (publisher)" and each of the reader's open-with links by label. For an aggregator item it is
  keyed by domain, so the heading says "for <domain>". With no open-with links, the row is
  disabled and links to "Add open-with links in Settings".
- **Settings → Reading:** the new-tab switch.
- **Settings → Publishers:** "Open with" lists the overrides ("The Arkadelphian → Example
  reader", "reuters.com → …"), each with a "Use original" button.
- After a change the prefs are refetched, so the visible headline links update at once.

```graphql
type NewsReaderLink { id: ID!  label: String!  template: String! }       # id added
type NewsOpener { sourceId: ID  domain: String  linkId: ID! }
type NewsPrefs { openInNewTab: Boolean!  openers: [NewsOpener!]! }      # added
input NewsPrefsInput { openInNewTab: Boolean }                           # added
extend type Mutation {
  newsSetPublisherOpener(sourceId: ID, domain: String, linkId: ID): NewsPrefs!
}
```
All additive: the gateway ships first, the UI after it is live.

## Ingest

- Poll each feed on its own interval: 15 min for TV, state and national sources, 30–60 min
  for small local sites. Use **conditional GET** (ETag / If-Modified-Since) and an honest
  User-Agent (`NewsGeek/1.0 (+https://newsgeek.clintgeek.com)`).
- Failures back off exponentially. After N consecutive failures (start at 12) the source
  goes `broken` and shows on the Sources screen. **A feed never dies quietly.** A feed that
  returns 200 with no new items for 7× its normal gap gets flagged as "stale" too, because
  that's how small sites usually die.
- Dedupe in this order: guid, then canonical URL with tracking params stripped, then
  (same source + same normalized title within 24h).
- **Google News search feeds** (`kind: aggregator`) fill the gaps for towns with no feed of
  their own. Unwrap the redirect link to the publisher URL where possible, and credit the
  real publisher from the item's `<source>`, never "Google News".
- **NWS alerts**: `api.weather.gov/alerts/active` for the Clark and Hot Spring county zones.
  An alert is an official article; it expires out of the briefing when the alert expires.
- **Times:** stored as UTC, and "today" is **America/Chicago**. That's the UTC-"today"
  landmine from the FitnessGeek sweep.

### Ingest hygiene (2026-10-11)

Measured in production on 2026-10-11 (the numbers are in `apps/newsgeek/DOCS/CONTEXT.md`):
the six Blox papers all answered 429, Blox generic feeds were press releases and national
wire, 631 excerpts ended in boilerplate, and 118 same-title groups (248 articles) in a week
were one story told several times. Four fixes, none of them clustering.

**1. Platform throttle** (backend, `src/ingest/platform.js`, `src/jobs/worker.js`).
- Blox (TownNews) throttles us across all its sites, so the per-host limiter can't help. A
  feed is Blox when its path is `/search/` and it has `f=rss` (`isBloxFeed`).
- Every Blox feed shares ONE limiter key, `platform:blox`: one in flight, and at least
  **90 s** from the end of one Blox request to the start of the next, across ticks. At most
  one Blox feed per tick; the rest stay due and go oldest-first on later ticks (so six Blox
  feeds take about 12 minutes to come round).
- The last-request time is kept in memory only. A restart forgets it, so the first Blox
  request after a deploy can come early. Accepted.
- Blox feeds poll no faster than every **60 min**, whatever `pollEveryMin` says. Failure
  backoff starts from that floor too.
- **Jitter:** every computed `nextPollAt` (success, failure backoff, Retry-After) is spread
  by ±10 % of its interval, so feeds stop polling in lockstep after a deploy. A Retry-After
  is never brought forward. Tests inject the jitter.
- `/api/health` reports `worker.lastTickDeferred` (Blox feeds held back by the last tick).

**2. Per-source URL path rules** (`Source.pathExclude`).
- A list of regular-expression sources, tested against the item URL's **pathname** and its
  canonical URL's pathname (never the host or the query).
- An item that matches is never stored. Poll stats count it as `drops.path_excluded`.
- Validated in one place, `@geeksuite/schemas/newsgeek/pathRules` (`cleanPathExclude`):
  entries trimmed, empties and duplicates dropped; at most **20**, each at most **200**
  characters, each must compile (else `BAD_USER_INPUT`). The UI mirrors the same rules.
- **Admins only** (`ADMIN_REQUIRED` otherwise, even for a reader's own source). A rule runs
  on the worker's single thread for every item, so a pathological pattern from any reader
  could stall ingest for everyone.
- Defaults (`backend/src/seed/pathRules.js`, seeded on fresh installs; existing databases
  get them through `scripts/set-path-rules.js`):
  - the six Blox papers: `^/online_features/`, `/press_releases/`,
    `^/news/(national|world|nation)/`, `^/ap/`;
  - `guardian-us`: `^/sport/`, `^/football/`.
- Stored articles that a rule now covers are deleted once by
  `scripts/purge-path-excluded.js`. It is scoped to each article's own source and is a dry
  run unless `--apply`.

**3. Excerpt boilerplate** (`ingest/normalize.js` `cleanExcerpt`, applied before the cap).
- Strips WordPress's `The post <…> appeared first on <…>.` (only the last "The post …",
  so "the post office" earlier in the text survives).
- Strips a trailing `Continue reading…` (with an optional quoted title or arrow) and
  `Read more »` / `Read More` / `[Read more]`. These only count when they start a sentence
  or the excerpt: "…where you can read more." stays.
- `[…]` / `[...]` become a plain `…` (the text *was* cut).
- Whitespace collapsed.
- Every pattern is anchored at the END: nothing in the middle of an excerpt is ever
  removed.
- `scripts/clean-excerpts.js` re-applies the cleaner to stored excerpts (dry run unless
  `--apply`).

**4. Duplicate collapse** (gateway, display time, `graphql/newsgeek/dedupe.js`, pure).
Nothing is merged in the database; clustering (N1) will replace this with real stories.
- **Key:** the title normalised like `titleKey`. An aggregator's trailing " - Publisher"
  is stripped (ingest already does; repeated for older rows).
- **Obituary-shaped titles:** the title says "obituary", or the publisher is a known
  obituary host (`OBITUARY_HOSTS`: legacy.com, dignitymemorial.com, tributearchive.com,
  echovita.com). These keep only the text before the first ` - ` and drop
  `Obituary (YYYY)`. "Elendle Buck Obituary (2026) - Arkadelphia, AR - Smith Family
  Funeral Home" → `elendle buck`.
- **Under-merge guards:**
  - a one-word key never groups;
  - a 2–3-word key groups only around an obituary-shaped member, so two "Police Beat"
    columns stay apart;
  - official sources never group;
  - a group never holds two articles from one source.
- **Group:** equal keys within **72 h** of the group's earliest member.
- **Representative** (per reader):
  1. a ★ Favorite source;
  2. direct over aggregator;
  3. the source's first section, local > state > other;
  4. the earliest `publishedAt`.
  The others become `alsoIn` (at most 5, the representative excluded).
- **The wire rule (the group's section):**
  - When **no member has an own Arkansas place** and some member's source is national or
    world first, the group is filed under that section. "Own" means the article's places
    minus the ones inherited from its source, as in the ranking.
  - So AP copy carried by KATV and the Sentinel-Record stays out of State (and out of
    Local).
  - Otherwise the group takes the representative's per-story section.
  - A lone article keeps the per-story rule unchanged.
- **Today:** collapse runs over all candidates **before** the per-source cap and the
  quotas. A group is one candidate, ranked as its representative in the group's section.
  It counts once against the representative's source cap and once against the quota.
  `moreCount` counts stories, not copies.
- **newsArticles** (Everything and section pages): collapse runs **within each page**.
  - The page fetches `limit × 2` rows (at most 200). One more read finds the other copies
    of those stories within ±72 h, from the same list ignoring the section.
  - A group sits where its newest copy on the page sits.
  - A section page keeps a group only if the **group's** section is that page's, so the
    wire copy leaves the State page for National.
  - `nextBefore` is the `publishedAt` of the last returned group's newest page copy, so no
    story between the copies is skipped.
  - A group with a copy newer than `before` (in this list) was shown on an earlier page, so
    its older copies never reappear as stories of their own. The cost: `alsoIn` lists only
    the copies within reach of that page, and the representative is chosen among them.
- **Cost:** `newsArticles` is one read more than before. `newsFrontPage` is still six reads
  (the candidates now also carry title, titleKey, publisher and url).

**Contract (2026-10-11, additive):**
```graphql
type NewsAlsoIn { publisher: String!  url: String!  sourceId: ID! }
type NewsArticle { alsoIn: [NewsAlsoIn!]! }        # [] when none; ≤5; the representative excluded
type NewsSource  { pathExclude: [String!]! }       # [] when none
input NewsSourceInput { pathExclude: [String!] }   # admin only; replaces the list; ≤20, ≤200 chars, must compile
```
**Screens (change set B):**
- Under a story (Today, Everything, section pages), a quiet "Also in KARK +2" button
  (44px, `aria-expanded`) opens a list of the other copies' links. The headline is
  unchanged.
- The admin source form and the source page get "Skip URLs matching", a list of path
  patterns with add and remove, validated as on the server.

## Clustering (the interesting part)

**Principle: under-merge.** Two cards for one event is a small annoyance. Merging two
different events into one card destroys trust in the whole app. Every threshold leans
toward keeping stories apart.

*As built on 2026-11-27 this differs in four places; `apps/newsgeek/DOCS/CLUSTERING.md` "Phase 2"
is the truth: (1) an unclustered article still shows; (2) candidates are every open story, not
only those of one section; (3) the guard is a second cosine test against the story's first
article, not a shared term; (4) no merge pass and no admin split yet.*

Per new article:
1. Embed `title + excerpt` (mxbai passage, 1024 dims). If the embeddings service is down,
   the article waits in a queue and doesn't appear until it's clustered. No fallback
   provider, same rule as NoteGeek.
2. Candidates: stories in the same broad section whose `lastArticleAt` is within **72h**.
3. Join the best candidate only if cosine ≥ `JOIN` **and** a guard passes: they share at
   least one significant term (a proper noun / gazetteer place / number), **and**, for
   local stories, a place matches. Otherwise start a new story.
4. Syndicated copies (same `syndicationKey`) join and count as one publisher.
5. Official notices never join as coverage. If one clears the threshold it's attached as
   `officialArticleIds`.
6. Stories can **merge** (a nightly pass checks pairs of recent stories against a stricter
   threshold). They never split in v1. A bad merge is fixed with an admin "split this
   article out", which also goes into the golden set.

**A golden set before tuning.** After the first week of real ingest, label ~150 pairs
(same event / different event) from live data. `JOIN` and the merge threshold are
picked from that set and re-measured whenever the model or the rule changes (the aiGeek
golden-set pattern). The thresholds are constants with their measurements beside them in
comments.

## Ranking: the front page (built 2026-10-11, before clustering)

**Why it was built before N1/N2.** Measured in production on 2026-10-11: 662 articles a day,
and newest-first lets volume win. The Democrat-Gazette posts 278 a week, AP via Google
News 248, the Sentinel-Record 174 and Reuters 152, against The Arkadelphian's 7 (one weekly
batch). The Arkadelphian's newest story ranked #1,282 in "All", and the first 50 stories in
"All" held nothing from Clark or Hot Spring County. Sections were source labels, and "All"
interleaved them. Chef's fix, step 1: a front page that ranks **articles** fairly and
personally. When clustering lands, the same rules rank stories and gain a coverage term.

**Every story shows why it's there**: chips like "Arkadelphia", "★ Favorite", "Arkansas",
"Official" (`NewsArticle.why`). If the reason can't be explained in a chip, it doesn't go
into the score. The code is `apps/basegeek/packages/api/src/graphql/newsgeek/ranking.js`
(pure; the header comment is the same formula) and its tests are
`newsgeekRanking.test.js` + `newsgeekFrontPage.test.js`.

### The ring (per reader)
`homePlaces`: an **ordered** list of places, closest first, at most 12. Chef's:
Arkadelphia, Clark County, Hot Springs (city), Little Rock, Conway, Garland County,
Hot Spring County. A place matches a ring entry when the entry is the place itself or one
of its **ancestors** in the gazetteer (Gurdon → Clark County). Hot Springs Village is under
Garland County, not under the city of Hot Springs, so only a Garland County entry catches it.
The best (closest) matching entry wins.

### The story's section (per reader, at query time)
1. **Local**: one of the story's *locality places* is in the ring. Locality places are the
   article's own places (its tags minus the ones it inherited from its source at ingest),
   plus the source's places when the source is **ring-local**: every place it covers,
   ignoring state and country places, is in the ring (The Arkadelphian, the Clark/Hot
   Spring NWS zone; not KATV "Arkansas", not Arkansas TV "Little Rock + Pulaski County +
   Arkansas"). A D-G story tagged Arkadelphia is Local; an AP story tagged Little Rock is
   Local. **A reader with no ring:** Local = the source is labelled local (the old rule).
2. else **State** (changed 2026-10-11, Chef): the **source** is statewide (its first section
   is `state`), or the story has an **own** (non-inherited) Arkansas place. An own place on
   the ring would already have made it Local, so in practice it is one off the ring.
3. else **Around Arkansas** (`around`, new 2026-10-11): the source is labelled local first,
   is not ring-local, and the story has no Arkansas place of its own. That is another town's
   paper reporting its own town. A Texarkana paper's council story is Around for Chef; its
   story naming Hot Springs is State; one naming Little Rock is Local.
4. else the source's **first** section (national, world, tech).

**Why Around exists** (Chef, 2026-10-11): on Chef's Today, State was filled by the DeWitt
Era-Enterprise's "Calendar of Events", "Stuttgart Clean-Up" and "Band Parents Association…".
That is another town's local news, not state news. Inherited places no longer count toward
State, because every story a Texarkana paper prints inherits Texarkana.

**A reader with no ring** keeps the old rule whole: Local = the source is labelled local;
State = any Arkansas place (own or inherited) or the source is labelled state; else the first
section. Around exists only for readers with a ring.

`newsArticles(section)` filters by this same per-story section (`sectionClause`, the rule as
a Mongo filter; the "own Arkansas place" test groups sources by the places they cover and uses
`$elemMatch: { $in: <Arkansas places>, $nin: <the source's places> }`). A test proves the six
section pages partition Everything and agree with Today. `/s/around` is the Around section
page. Every article carries `section` and `why`. The duplicate wire rule (dedupe.js) is
unchanged.

### The score (within a section)
*Changed 2026-11-27 ("Stories on the front page" has the reasons and the measurements). Before:
`(0.6 · freshness + 0.4 · locality) × priority`, with the gap clamped to [1 h, 3 days].*
```
score     = (0.4 · freshness + 0.3 · locality + 0.3 · coverage) × priority × kind
freshness = exp(−(age / typicalGap) / 3) × max(0, 1 − age / window)
typicalGap(source) = 7 days / max(1, its stories in the last 7 days), clamped to [6 h, 1 day]
window    = 10 days for Local, 7 days for every other section (nothing older shows)
locality  = in Local: the ring weight of the best matching entry: 1.0, 0.9, 0.75, 0.65, 0.55,
            0.5, 0.45, then 0.4 for entries 8–12;
            in State and Around: 0.25 for any Arkansas place;
            in National / World / Tech: 0.25 only when the story names an Arkansas place itself
coverage  = log2(outlets that told the story in the last 48 h) / log2(8), at most 1 (alone = 0)
priority  = ★ Favorite 3 · Normal 1 · Less 0.3
kind      = a notice (official, not an active alert) 0.6 · a lone search result (an aggregator
            item nobody else reported) 0.6 · a lone post from a title-only source 0.6 · else 1
```
Freshness is still **pace-normalised**, inside a tighter clamp: every story lives between 18 h
and 3 days. At the same age the weekly paper's story is fresher than the firehose's, and a daily
paper's evening story is still alive at breakfast. The second factor is the hard absolute decay.
Age runs from when the story's words were first published: a paper that runs Tuesday's wire
story on Thursday has not made it fresh.

### The fill (per section, greedy)
1. **Active official alerts that are Local lead Local** (official source, `expiresAt` in the
   future), newest first. They are exempt from the per-source cap.
2. Then **favourites' stories no older than 7 days**, by score.
3. Then everything else by score (ties: newer first).
- **The per-source cap** (`sourceCap(quota, priority)`, 2026-11-27; before, Chef 2026-10-11:
  5 for a block of 8 or more, else half the block). A ★ Favorite may take **half the block**
  (at most 5); any other source **a quarter of it**, at least one story. With the defaults a
  favourite gets Local 4, State 3, National 3, World 2, Tech 2, Around 2, and every other source
  Local 2 and 1 everywhere else. A Google News item counts against its real publisher's domain,
  not against the aggregator.
- **Quotas are caps, never targets.** Defaults: Local 8, State 5, National 5, World 3,
  Tech 4, Around 3 (`sectionQuotas`, per reader; 0–20). A quiet section stays short, an empty
  section is left out, and `moreCount` says how many stories in the window didn't fit.
- **Front-page order:** Local, State, National, World, Tech, **Around Arkansas** (last).
- Candidates obey every list rule: visibility (on for me), Free to read with subscriptions,
  hidden publishers, expired alerts. **Nothing else is filtered** (opinion and columns stay).

`newsFrontPage` costs six reads: prefs, sources, the gazetteer, one 7-day count
aggregation, the candidates (one find, scoring fields only) and the chosen stories.

### Not yet (when read state lands)
- ~~coverage~~: built 2026-11-27, see "Stories on the front page";
- **follows**: a boost for followed terms; **mutes** remove a story outright;
- a **briefing floor** (a minimum score), **spill-over** of unused slots, the
  `chronological` order, and read state (below). Until then the page ends honestly:
  "That's today's paper. Everything, newest first →".

### Contract (2026-10-11, additive)
```graphql
type NewsArticle { section: String!  why: [String!]! }
type NewsSource  { priorityForMe: String! }                 # favorite | normal | less
type NewsPrefs   { homePlaces: [NewsPlace!]!  favoriteSourceIds: [ID!]!  lessSourceIds: [ID!]!
                   sectionQuotas: NewsSectionQuotas! }       # resolved over the defaults
input NewsPrefsInput { sectionQuotas: NewsSectionQuotasInput }   # null for a key = back to the default
type NewsFrontPage { generatedAt: Date!  sections: [NewsFrontSection!]! }
type NewsFrontSection { key: String!  title: String!  items: [NewsArticle!]!  moreCount: Int! }
extend type Query    { newsFrontPage: NewsFrontPage! }
extend type Mutation {
  newsSetHomePlaces(placeIds: [ID!]!): NewsPrefs!                 # ≤12, distinct, known; replaces
  newsSetSourcePriority(id: ID!, priority: String!): NewsSource!  # retired → only normal
}
```

### Screens (change set B)
- **Today** (`/`): the masthead, Free to read, then Local, State, National, World, Tech
  (and Around Arkansas last, from 2026-10-11), each
  a small-caps head, its stories with quiet why-chips, and "More <section> →" to
  `/s/<key>` when `moreCount` > 0. It ends: "That's today's paper. Everything, newest
  first →".
- **Section** (`/s/:section`): that section for this reader, newest first, paged.
- **Everything** (`/everything`): the old Latest (all sections newest first, the section
  flags, the `?source=` chip). The phone tabs are Today · Everything · Sources.
- **Source sheet + source page**: a Priority control, ★ Favorite / Normal / Less.
- **Settings → Home places**: the ring, closest first, with move up/down, remove and
  "Add a place".

## Stories on the front page (2026-11-27)

*Chef, 2026-11-27: "tell me exactly what the hell is wrong with it and why I keep turning to an
ad riddled Google News", then "Do whatever you think will fix this app before I give up on it."
Everything in this section was decided by Sage under that mandate. Each rule is one constant or
one function, so any of it can be turned back on Chef's word.*

### What was measured (production, 2026-11-27)
- **The big stories were not on the page.** The eight most-covered stories of each morning
  (articles grouped by the vectors already stored) against that morning's Today, 7am Central:
  Nov 23 **0 of 8** (Democrats clinch the House, 11 outlets: not shown), Nov 24 3 of 8, Nov 25
  1 of 8, Nov 26 0 of 8.
- **All 48,672 articles had a vector and none had a story.** N1 phase 2 was never built.
- **The ranking rewarded whoever publishes least.** With the gap clamped to [1 h, 3 days], a
  Sentinel-Record story was dead in three hours and an agenda feed's stayed fresh for nine
  days. Over ten mornings Local was five Arkadelphian stories plus three notices, search results
  or press releases ("Civil Service Commission Meeting", a MaxPreps listing, openPR), and held
  **no** Sentinel-Record, KATV, KARK, THV11 or Democrat-Gazette story.
- 38 % of a week's articles had no excerpt and 32 % were Google News redirect links (7 of the
  27 stories on Today). World was always exactly two BBC stories: BBC was the only world-first
  source. Eight sources were `broken` and had not been polled for six weeks.

### Stories
- The backend gives articles about one event the same `storyId`
  (`apps/newsgeek/DOCS/CLUSTERING.md` "Phase 2"). The gateway reads only `Article.storyId`; it
  never reads the `stories` collection.
- **An article with no story yet still shows, on its own.** (The plan's "doesn't appear until
  it's clustered" was dropped: a dead embeddings service must not empty the paper.)
- On **Today**, every article of one story is ONE item (`dedupe.js` `collapseStories`). The
  title-key duplicate collapse still runs first, so copies of one headline are one *telling*.
- **Voices** = the distinct outlets that told the story. A telling is credited to whoever had it
  first, so AP copy on three stations is one voice (AP's), and twelve articles from The Hill are
  one voice. Official sources never join a story.
- The item shows **"N sources"** as its first why-chip (N = outlets in the last 48 h, when 2 or
  more) and lists the other outlets under "Also in", one link per outlet, at most 5.
- **Everything and the section pages group by story too** (second change set, the same day):
  every article of one story is one row, where its newest article on that page sits, with the
  other outlets under "Also in". A story shown on an earlier page never comes back on a later
  one as its older tellings. A section page keeps a story only when the story's section (the
  vote) is that page's, so a story is on exactly one section page.
- **One source's own page is the exception** (`newsArticles(sourceId)`, "More from this source",
  Recent stories): it lists every article that source published, so only headline copies
  collapse there.

### The story's section: a vote, one per outlet
- A **strong** vote is earned by the article: Local by a ring place of its own, State by an own
  Arkansas place, or the label of a national / world / tech newsroom.
- A **weak** vote is a label that says where the paper is, not where the story is: the hometown
  paper or a statewide station with no place of its own in the text, and anything through an
  aggregator (AP and Reuters reach us as searches labelled national, whatever they report).
- Strong votes decide. With none: the wire rule (nobody names an Arkansas place and some source
  is national or world first → that section); else agreement; else, when home papers disagree,
  **Local** if the reader's own paper ran it and no more statewide outlets did than hometown
  ones, otherwise **State**. Ties go to the earlier front-page section.
- So: four Little Rock stations on one arson arrest → Local, one item. A national story with one
  "Little Rock reacts" piece → National. A Medicaid bill in The Arkadelphian, KATV and KARK →
  State.

### The story's representative (the headline shown)
In order: words that are in the story's section (a station's copy of a wire story counts as the
wire's words); a ★ Favorite whose own telling is in that section; one from the story's last
24 h; the report over a live blog, video or podcast; anything over a hard paywall; a typical
headline over an angle (word overlap with the other outlets' headlines); a link that serves the
reader (direct and free, then metered, then a search result or a title-only post, then a hard
paywall); an outlet that is itself in the section; a newsroom whose beat it is; then the newest
words.

**The ★ Favorite boost is for the favourite's own beat.** When the favourite's copy of a story
from another section is the one shown (The Arkadelphian's copy of a statehouse story, in State),
it gets no ×3, no lead and no chip there.

### Wire copy (Today only)
An article whose byline is a wire service (Associated Press, Reuters, Stateline…) inherits
nothing from the paper that carried it. Naming no Arkansas place, it is **National**, with no
town chip. Before, the Sentinel-Record's AP story on tariffs was Local with a "Hot Springs" chip.
The section pages do not apply this (their Mongo filter has no byline rule).

### Top Stories
- The first block of Today, key `top`, title "Top Stories", at most **5**.
- A story qualifies with **3 or more outlets in the last 48 h**, ranked by
  `log2(outlets) × exp(−hours since its newest telling / 18) × (1 + 0.5 · locality)`.
- A story printed there is **not printed again** in its own section. Its chips say how many told
  it and where it would otherwise be: "12 sources · National".
- No "More →" link: it has no section page. A reader whose sources never overlap gets no Top
  Stories, and the paper is as before. An active alert stays at the head of Local.
- Local still comes straight after it. This is the one place the paper stops being "local
  first"; move `top` after `local` in `rankFrontPage` to turn that back.

### Sources and ingest
- **Four world sources** (each fetched 2026-11-27 with the honest UA, free to read): The
  Guardian world feed (`guardian-world`, the same outlet as `guardian-us`), Al Jazeera, DW,
  France 24. 99 seeded sources.
- **A broken source is still tried once a day** and goes back to `active` when it answers.
  Before, only `active` sources were polled, so broken was for ever.
- An item whose title is only a media file's name ("IMG_7944#2.jpg") is dropped
  (`drops.file_title`). Capital-letter entities are decoded ("&Aacute;brego").

### The story page (`/story/:id`)
- **Reached from the story's "Also in X +N · All coverage →" line**, which is one link to it
  (Today, Everything, the section pages) whenever the article has a story. (Until the
  2026-11-29 overnight pass, "All coverage →" was the last entry of the opened "Also in" list.)
- **Shows:** the headline Today would show; "12 sources · National"; "First told 2d ago · latest
  1h ago"; then **one item per telling, newest first**: publisher, their headline, their
  excerpt, a link out (the reader's opener and window mode apply, as everywhere). Copies of
  one headline are folded under "Also in". We still never reproduce an article.
- **Per reader:** only articles from sources the reader sees, with Free to read and hidden
  publishers applied. `sourceCount` counts outlets among those.
- **Gone:** an unknown id, or a story none of the reader's sources told, says "This story has
  left the paper." and offers the way back to Today.
- Not on it yet (N2): save, dismiss, follow a term, the official-notices band.

```graphql
type NewsArticle { storyId: ID }        # added; null until assigned, and for articles past the look-back
type NewsStory {
  id: ID!  title: String!  section: String!  sourceCount: Int!  firstAt: Date!  lastAt: Date!
  articles: [NewsArticle!]!             # one per telling, newest first, at most 100; copies in alsoIn
}
extend type Query { newsStory(id: ID!): NewsStory }   # null when nothing of it is visible; a bad id is BAD_USER_INPUT
```
Additive: the gateway ships first, the UI (which selects `storyId`) after it is live.

### Not built (the honest list)
- Read state, Saved, follows and mutes: N2, as before.
- Google News links are still redirect wrappers with no excerpt. A story told only by AP or
  Reuters is still shown through one.
- No images. No LLM summaries.
- The significant-term guard from "Clustering" below: the October golden set showed it barely
  helps. A seed test replaced it (CLUSTERING.md).

## Read state (written down so it can't drift)

- Opening a story, or scrolling past its card in the briefing, sets `seenAt` and
  `seenPublisherCount`.
- **A seen story is never unread again.** When new coverage arrives it shows
  "+3 sources since you looked".
- A seen story re-enters the briefing only if **≥ 2 new distinct publishers** arrived since
  `seenAt`, or a new official notice attached, or it matches a followed term. Otherwise it
  stays in the archive with its badge.
- "Dismiss" hides a story from this user's briefing for good, even if it grows.

## Screens (phone first)

*As built on 2026-10-11, `/` is **Today** (article-level, "Ranking: the front page" above)
and the old Latest is `/everything`. The Briefing described here is N2's story-level
version of Today.*

- **Briefing** (`/`): a date header, then sections with compact cards (headline, publisher
  count, time, why-chips), then the end-of-briefing line. Pull to refresh. Remembers its
  scroll position.
- **Story** (`/story/:id`): the headline, why-chips, then **every source**: publisher,
  their headline, time, excerpt, open-at-publisher. Syndicated copies are folded together.
  Official notices sit in their own band. Save / dismiss / follow a term from here.
- **Section** (`/s/:section`): that section's archive, chronological, paged.
- **Saved** (`/saved`).
- **Sources** (`/sources`): every source with status, last OK fetch, items/week. Admins
  get add-by-URL (feed autodiscovery from the homepage), check-now and retire.
- **Coverage** (`/coverage`): places × active sources × stories in the last 30 days, so
  news deserts show up. A table in v1, not a map.
- **Settings**: home places, section quotas, order, follows/mutes, muted sources.
- **Text first.** No images in v1. Thumbnails are phase 2 via a backend proxy cache, and
  never hotlinked.

## Starter sources

*Verified by fetching on 2026-10-10. The verified table is in the section below; any source
not marked OK there is a candidate, not a source.*

Each feed below was fetched on 2026-10-10 and returned items.

**Local (journalism)**
| Source | Feed | Notes |
|---|---|---|
| The Arkadelphian | `https://arkadelphian.com/feed/` | ~7 items, excerpts. The best Clark County signal. |
| Malvern Daily Record | `https://www.malvern-online.com/search/?f=rss&t=article&l=50` | 50 items, excerpts, images. **Rate-limits hard** (429 after 3–4 requests a minute): poll every 60 min, this exact URL only. The only Hot Spring County source. |
| Sentinel-Record (Hot Springs) | `https://www.hotsr.com/rss/headlines/` | 150 items, excerpts |

**State / regional**
| Source | Feed | Notes |
|---|---|---|
| KATV | `https://katv.com/news/local.rss` | only the section feeds work |
| KARK | `https://www.kark.com/news/feed/` | `/feed/` also works |
| THV11 | `https://www.thv11.com/feeds/syndication/rss/news` | |
| Little Rock Public Radio | `https://www.ualrpublicradio.org/local-regional-news.rss` | the site-wide `/index.rss` is empty |
| Arkansas Advocate | `https://arkansasadvocate.com/feed/` | full text, 1.4 MB a fetch. Conditional GET matters. |
| Democrat-Gazette | `https://www.arkansasonline.com/rss/headlines/` | excerpts, paywall |
| Arkansas Times | `https://arktimes.com/feed` | full text |
| Talk Business & Politics | `https://talkbusiness.net/feed/` | full text |

**National / world**: NPR top `feeds.npr.org/1001/rss.xml`, national `/1003/`, world
`/1004/`; PBS NewsHour `https://www.pbs.org/newshour/feeds/rss/headlines`; BBC World
`https://feeds.bbci.co.uk/news/world/rss.xml`; Guardian US
`https://www.theguardian.com/us-news/rss`; The Hill `https://thehill.com/feed/` (redirects to
a Nexstar partner feed).

**Tech**: Ars Technica `https://feeds.arstechnica.com/arstechnica/index`; The Verge
`https://www.theverge.com/rss/index.xml`; 404 Media `https://www.404media.co/rss/`; Engadget
`https://www.engadget.com/rss.xml`; Hacker News `https://hnrss.org/frontpage` (its
description holds only link, points and comment count, so treat it as title-only).

**Official**
| Source | Feed | Notes |
|---|---|---|
| NWS alerts | `https://api.weather.gov/alerts/active?zone=ARC019,ARC059,ARZ053,ARZ054` | Needs a User-Agent. ARC = county zones (warnings), ARZ = forecast zones (watches and advisories). Query both. |
| Hot Springs News Flash | `https://www.hotspringsar.gov/RSSFeed.aspx?ModID=1&CID=All-newsflash.xml` | valid but sparse (2 items) |
| Malvern agendas | `https://malvernar.gov/RSSFeed.aspx?ModID=65&CID=All-0` | valid, nearly empty |
| Arkadelphia agendas | `https://www.arkadelphia.gov/RSSFeed.aspx?ModID=65&CID=All-0` | valid, nearly empty |

**Aggregator gap-fill (Google News search)**: `https://news.google.com/rss/search?q=<query>&hl=en-US&gl=US&ceid=US:en`
for `"Malvern" Arkansas`, `"Arkadelphia" Arkansas`, and `"Hot Spring County" OR "Clark County" Arkansas when:7d`,
plus `site:apnews.com when:1d` and `site:reuters.com` for wire coverage.
- **Items are title only.** Links are `news.google.com/rss/articles/…` wrappers, and the
  real publisher is in `<source url=…>` and in a " - Publisher" title suffix.
- **Mostly noise, with one exception.** About 25% of the Malvern results are legacy.com
  obituaries. **They stay** (Chef, 2026-10-10: "keep obits"; in a small town they're
  news). The aggregator still has a **source-domain blocklist**, which starts with
  weather.com forecast pages. Items whose publisher we already ingest
  directly are dropped as duplicates.

**No working feed (not sources yet)**
- **Southern Arkansas Tailgate News:** the domain no longer resolves.
- **Clark County government:** ModSecurity blocks the feed check, and the site has no feed.
- **Hot Spring County government:** the domains are parked.
- **Henderson State:** all feed paths return 404.
- **OBU:** the whole site sits behind a Cloudflare challenge.
- **Arkadelphia and Malvern school districts:** Apptegy single-page sites with no feed.
- **AP and Reuters:** no public RSS. Covered through the Google News `site:` searches.
- **Axios:** returns 403.

**What this means:** Clark County has one real local source and Hot Spring County has one.
Government feeds exist but are nearly silent. The Coverage screen will start out showing
deserts, and that's the honest picture.

## Phases

| Phase | Done when |
|---|---|
| **N0 Skeleton + ingest** | Scaffold, schemas, gateway module, full registration checklist, deployed. Backend polls the verified starter feeds and stores articles. The Sources screen shows live health. A week of real data starts piling up. |
| **N1 Clustering** | Embeddings + join/merge running. Golden set labelled from N0's week, thresholds chosen from it, and tests that go red when the threshold or guard is broken (revert-and-confirm-red). **Built 2026-11-27** without the nightly merge pass and the admin split; the threshold was read on live stories, not re-measured on the golden set (CLUSTERING.md). |
| **N2 Briefing** | Briefing, Story, Section, Saved, Settings, read state, follow/mute, why-chips. Harness scenes, run locally with `--enforce-a11y`. |
| **N3 Coverage + polish** | Coverage table, stale-feed detection, retention purge, StartGeek dock (Chef's call). |
| **Phase 2** | LLM cluster summaries via aiGeek (`need:`, every claim linked to an article), "what's new since you looked", story timelines, the non-RSS ingest kinds below, thumbnails through a proxy, a source discovery helper. |

## Coverage beyond RSS (phase 2, in this order)

The most important local news often isn't published by a newsroom. It's a sheriff's
post, a school closure, or a council agenda. RSS alone won't reach it, so v1 is honest
about the gap (the Coverage screen) and phase 2 adds ingest kinds, cheapest and
sturdiest first:
1. **Page watcher**: a per-source CSS selector over a news-list page (school district
   news pages, city "news" pages without News Flash, county sites). It diffs the list on
   each poll and creates title-and-link articles. Per-site and fragile, so every watcher
   reports its health like a feed, and **"selector found 0 items" counts as broken, not
   quiet.**
2. **Email newsletters**: an inbound address (`news@…`) where small outlets, schools and
   cities send their newsletters. Each email becomes an official or journalism article
   with a stored excerpt. It's legitimate, it's what these places already do, and no
   scraping is involved.
3. **Alert systems**: check whether Clark and Hot Spring counties publish through
   Nixle/Everbridge/CodeRED, which sometimes have feeds. Investigate before promising.
4. **Social media: out of scope.** Facebook has no legitimate feed for page posts, and
   scraping it breaks its terms and breaks weekly. If a sheriff's office only posts on
   Facebook, the Coverage screen says so ("posts only on Facebook") and links to it.
   That's a known gap, not a hidden one.

## Risks

- **Clustering quality is the product.** That's why it gets the golden set, the guards and
  the under-merge rule.
- **Source coverage.** Small local outlets often have no RSS, publish to Facebook, or die
  without notice. The Google News gap-fill, stale detection and the Coverage screen exist
  for this.
- **Syndication** makes one AP story look like broad coverage. That's why
  `syndicationKey` exists.
- **Google News links** are redirect wrappers and may stop working. Treat them as best-effort.
- **"Today" in UTC.** Covered: America/Chicago.
- **Fleet restarts.** Every main push restarts the fleet via Watchtower, so the ingest
  worker has to resume cleanly from feed state and the embedding queue, with no in-memory
  work that matters.

## Open questions for Chef

1. ~~Identity~~: decided, County Gazette. Newsprint off-white, ink-black serif headlines,
   a small-town weekly masthead with the date, one spot color for "official". Dark mode
   is the same paper at night.
2. **StartGeek dock**: does NewsGeek earn a spot in the one-row dock?
3. ~~Who can manage sources~~: decided 2026-10-10. Anyone can add one, and it is off for
   everyone else ("Reader-added sources").
4. **The default topic sections**: tech is a given. Which others (gaming, science,
   business, sports — Razorbacks?)?
5. **Phase 2 summaries**: paid-first like NoteGeek/FitnessGeek, under the same caps?
