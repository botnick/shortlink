# Architecture

How Shortlink is put together, and the reasoning behind the choices — especially the ones
that keep it running for **$0** on the Cloudflare free plan.

## The big picture

**One Cloudflare Worker serves everything**: the JSON API, the redirect hot path, the MCP
server for AI agents, and the React single-page-app shell. There is no separate backend, no
container, no always-on server. State lives in:

- **KV** — the global edge cache for redirects (read-mostly).
- **A SQL database** — Postgres (via Hyperdrive) *or* Cloudflare D1, your choice at deploy.
- **R2** — blob storage for QR logos and uploaded social-card images.
- **Durable Objects** — the exact rate limiter, abuse counters and click limits, plus the optional click
  aggregator.

```
                         ┌───────────────────────── Cloudflare edge ─────────────────────────┐
   visitor / browser ──▶ │  Worker (worker/index.ts)                                          │
   crawler / API / MCP    │   ├─ /api/*      JSON API  (+ /api/v1/* = same routers, bearer keys)│
                          │   ├─ /mcp        MCP server (12 tools → dispatch back to /api/v1)   │
                          │   ├─ /:slug      redirect hot path                                  │
                          │   └─ /*          SPA shell (HTML with server-injected SEO)          │
                          │        │                                                            │
                          │   KV ◀─┼─▶ DB (Postgres/Hyperdrive | D1)   R2   Durable Object       │
                          └────────┴───────────────────────────────────────────────────────────┘
```

`wrangler.jsonc` runs the Worker first for every path **except hashed assets**
(`/assets/*`), which Cloudflare serves directly and for free.

## Request pipeline

Route registration order in `worker/index.ts` matters:

1. **A startup guard** asserts `SESSION_SECRET` is ≥ 32 bytes (once per isolate) — fail loud
   on a misconfig rather than serve with weak crypto.
2. **Security headers** on every response (HSTS, CSP `script-src 'self'`, frame-ancestors none, …).
3. **Public KV-cached endpoints** (`/api/config`, `/api/health`, `/api/qr/:slug`,
   `/api/unlock/:slug`) — registered before the API group so they skip its middleware.
4. **`/api/*` group:** `dbMiddleware → csrf → requireSameOrigin → loadSession → apiKeyAuth`.
   Requests with `Authorization: Bearer` **skip CSRF + same-origin** (those defend cookies;
   a bearer token is immune). `apiKeyAuth` resolves `sk_…` keys into the same `c.var.user` that
   sessions produce, so **`/api/v1/{links,domains,projects}` are the dashboard routers mounted a
   second time** — the public API can never drift from the UI.
5. **`POST /mcp`** — a hand-rolled stateless MCP server (Streamable HTTP JSON-RPC). Every tool
   dispatches back through `/api/v1/*` via `app.fetch`, inheriting all validation, auth, and
   limits. 12 tools; link refs accept an id, a slug, or a full short URL.
6. **`GET /:slug`** — the redirect (below).
7. **Dynamic SEO / brand endpoints** (`/sitemap.xml`, `/robots.txt`, `/og`, `/icon`, `/ogimg/:id`),
   then the **SPA fallback** — HTMLRewriter injects a per-route canonical, OG / Twitter cards, and
   WebSite + Organization JSON-LD from the KV-cached SEO bundle. The `indexable` admin setting flips
   all of it to `noindex` + a disallow-all `robots.txt` and an empty sitemap.
8. **`app.onError`** preserves `HTTPException` statuses (a 403 stays a 403, not a masked 500)
   and renders a branded error page for non-API requests.

## The redirect hot path

This is the path that scales with traffic, so it's the most carefully tuned.

```
GET go.yoursite.com/promo
  │
  ├─ resolveScope(host)         which domain bucket? (default host vs a custom domain)
  │     └─ in-isolate memo → KV dhost2:<host> → DB         (default host = 0 KV reads)
  ├─ KV  link:<domainId|_>:<slug>     ◀── ONE KV read on a warm cache (the hot read)
  │     └─ on miss: findLinkRow(DB) — live back-half, then retired alias — and warm the cache
  ├─ open yet? expired? clicks left?  → notice page or the link's fallback
  ├─ password gate?  → no-JS unlock page (CSP allows no inline scripts)
  ├─ safety interstitial?  → "you're leaving to …" page (admin-toggled)
  ├─ ruleTarget(payload, request)   smart rules: language, time, query, device, country
  ├─ pickTarget(payload, country, os/device, visitor)   country rule → per-OS link → A/B split
  └─ 302 + Cache-Control: private, no-store          ◀── deliberately NOT a cacheable 301
        └─ logClick via waitUntil (off the response path)   bot UAs flagged + excluded
```

Key decisions:

- **Routing precedence (all from the cached payload, zero extra reads):** the first matching smart
  rule wins, then a per-country rule (`request.cf.country`), then the per-OS deep links (iOS / Android / desktop),
  then the A/B split, then the canonical destination. Rules ride inside the KV link payload, so routing stays a
  pure in-memory pick on the hot path.
- **`302` + `no-store`, never a cacheable `301`.** This guarantees complete analytics and makes
  destination edits apply on the *very next* click — worth one origin hit per redirect.
- **The link lookup is a single KV read** on a warm cache. Everything else on the warm path is
  pure in-memory comparison. No crypto, no large JSON, well under the 10 ms CPU budget.
- **Clicks are logged in `waitUntil`**, after the response is sent — redirect latency never pays
  for analytics. Default **"raw"** mode writes one `clicks` row per click; the optional **"rollup"**
  mode (D1 only) instead fires the click at the per-link `ClickAggregator` Durable Object, which
  tallies hourly counts and flushes them to `click_rollups` in batches — so a very high-traffic
  install stays under D1's daily write cap without an external analytics service or API token.
- **Graceful degradation:** if KV is over quota, the lookup falls back to the database; if the
  database is down too, the visitor gets a branded 404, never a 500.

**Opening, limits and A/B.** Schedule, fallback and split all travel in the cached link, so they add no
database read. A click limit does need one exact counter: those links, and only those, ask a Durable
Object that hands out the remaining clicks one at a time. The A/B side is a hash of the link and the
visitor's salted IP hash. Smart, country and device rules are applied first and stay out of the test.

**Link pages.** A link page is an ordinary link with a `page` (title, theme, buttons) instead of a
destination, so slugs, custom domains, passwords, schedules, QR codes and the KV cache work unchanged.
`shared/bioPage.ts` turns it into plain HTML with no script, in about 0.01 ms. A button points at
`/<slug>?b=<id>`: the Worker logs the tap (`source = 'tap'`, `variant = <id>`) and redirects. Taps are listed
per button and left out of every click total, because the visit was already counted.

**Shared projects.** Links in a project always belong to its owner, whoever made them, so the owner's domains,
quota and webhooks apply and removing a member never removes links. `worker/lib/access.ts` is the one place that
decides who may see or edit a link; a stranger gets the same 404 as for a link that doesn't exist. Invitations
and password resets are one-time links (`worker/lib/oneTimeLinks.ts`): only a hash is stored, and the token
sits after `#`, so it never reaches a server log.

**Languages.** The English text is the key (`src/i18n`). The Thai dictionary is a separate file that only
Thai visitors download, and the Worker does no translation work. Text the server writes is translated on arrival.

**Installed app.** `/manifest.webmanifest` is built from the branding settings. `public/sw.js` keeps the hashed
`/assets/*` files on the phone and shows a notice when the dashboard is opened offline. It never touches short links.

**Hourly cron.** Dead-link checks and webhook retries run every hour, and on Mondays the weekly summary
takes ten accounts an hour; cleanup jobs run in the 03:00 UTC
one. Together they stay below the free plan's 50 outgoing requests per run.

**Smart rules.** `worker/lib/rules.ts` tests language, time, query, device and country on the cached
payload, before country and device routing. It is synchronous and adds no lookup; a link without rules
skips it.

**`<short link>+`.** Shows where a link goes, and its totals when the owner allows it. Those totals come
from four queries kept in the edge cache for five minutes, so a popular page costs the database nothing.

## Per-domain back-halves

Slugs are unique **per domain** (a `coalesce(domain_id, sentinel), slug` unique index), so the
same back-half can exist on the default host and on each verified custom domain:
`go.brand-a.com/promo` and `go.brand-b.com/promo` are different links.

Editing a back-half is **Bitly-style**: the old `(domain, slug)` is retired to an **alias** that
keeps redirecting, so previously-shared links never break. The number of changes per link is
capped (admin setting) and shown as history in the editor.

## Database — dual-dialect

Drizzle ORM over **two interchangeable drivers**, chosen by the `DB_DRIVER` var:

- **Postgres** via Hyperdrive (`postgres.js`, a per-request client closed in `waitUntil`), or
- **Cloudflare D1** (SQLite).

The query layer is typed against the Postgres schema; the SQLite schema (`schema.sqlite.ts`)
mirrors it. A handful of spots branch on `c.var.dialect` for dialect-specific SQL (the analytics
time buckets, JSON containment for tag filters). **Both schema files and both migration sets are always kept in
lockstep** — a schema change touches `schema.ts` *and* `schema.sqlite.ts`, and generates both
migrations.

The `settings` table is a key/value store read through `getAllSettings`, so **adding an admin
setting needs no migration** — only the clicks/links/etc. structural tables do.

### Click history retention

The `clicks` table is the only one that grows with traffic. The 03:00 UTC cron run purges rows older than
the admin-set **`clicksRetentionDays`** window (0 = keep forever). All-time per-link totals are
**not** lost — they live in the denormalized `links.click_count`; only the old per-click detail
(timeline, breakdowns) is trimmed. The delete is batched and uses a bounded `id IN (SELECT … LIMIT n)`
subquery so it works on both dialects and stays under D1's bound-parameter limit.

### Work on many links

Import and bulk edits pass their rows as one JSON parameter (`json_each` / `jsonb_array_elements`)
instead of a query per link: D1 takes at most 100 parameters per query and, on the free plan, 1,000
queries per request. Importing 500 links takes about ten queries.

### Analytics & export

Stats (per link and admin-wide) are pure `GROUP BY` aggregates over `clicks`, bot-filtered, served
from the `(link_id, created_at)` / `created_at` indexes — no extra writes. The time series uses an
**adaptive bucket**: hourly for the 24h range (so the chart isn't a single point), daily otherwise;
a `granularity` field tells the client how to format the axis. In **rollup** logging mode the same
shapes are computed from the pre-aggregated `click_rollups` instead (the hourly `bucket` is fed
through the same time-bucket SQL so chart labels match); unique visitors and the live feed aren't
available from aggregates, so the DTO sets `uniquesTracked: false` and the UI shows "—". Raw clicks export as **CSV** — per
link (`/api/links/:id/clicks.csv`, owner-only) or across everything for admins
(`/api/admin/export/clicks.csv`) — both range-scoped and capped by the admin **`exportMaxRows`**
setting (default 10 k, so building the file stays within the free CPU budget; 0 disables it). The
stats page also offers a client-side JSON summary download (no request).

## Auth & account lifecycle

- **Sessions:** the 256-bit `sessions.id` primary key **is** the secret (only a separate
  `public_id` is ever exposed). PBKDF2 passwords, a device snapshot at sign-in, sliding renewal,
  a throttled `last_active_at`.
- **Passwords** are **peppered**: `PBKDF2(HMAC(SESSION_SECRET, password), salt, 20k)`. The pepper
  (`SESSION_SECRET`) lives only in the environment, so a database-only leak is uncrackable. 20k
  iterations is tuned to the Workers 10 ms CPU budget; legacy hashes are upgraded on next login.
- **Account closure is a soft delete:** links pause and caches purge instantly, sessions and API
  keys die, the email is tombstoned. A cron purges after the hold window, and the email stays
  unregistrable for an extra window (both admin-set). Account and API-key management are
  **session-only** on purpose — a stolen bearer key can't manage the account or escalate.

Two-step sign-in and passkeys use WebCrypto only. The password step of a two-step account returns a
short-lived signed ticket instead of a session; the code step redeems it once. Passkeys need user
verification, so they stand in for both steps. They are tied to the host name: after changing
`APP_URL`, people sign in with their password and add a new one. An admin's password reset also turns
two-step sign-in off, which is the way back in after losing both the phone and the recovery codes.

## Human check (self-hosted CAPTCHA)

Sign-in and sign-up are guarded by a self-hosted check, with **no third party**: a browser
**proof-of-work**, request and interaction signals, and a two-tap motion puzzle
when they are needed ([try it](captcha-demo.html)). A texture slides one way, and the other way inside
one circle: tap the circle. Each frame is random noise, so a screenshot shows nothing, and the server
reads the answer from the recorded taps. Challenges are
bound to the caller, single-use and short-lived. In Invisible mode most sign-ins pass without a puzzle;
sign-ups always get one unless an admin turns that off. A solver written for this puzzle can still beat
it, so the cost per attempt and the per-account limits matter as much as the puzzle. Threat model and
measured pass rates: [HUMAN-CHECK.md](HUMAN-CHECK.md).

## Custom domains (Cloudflare for SaaS)

Members serve links from their own hostnames via **Cloudflare for SaaS custom hostnames** —
provisioned dynamically through the Cloudflare API at runtime, **not** by editing `wrangler.jsonc`.
Adding a domain calls `createCustomHostname`; the member adds a CNAME (to the fallback host) plus
the returned validation TXT records; Cloudflare issues a DV certificate and routes the hostname to
the Worker via the fallback origin. The Worker sees the original `Host` header, and `resolveScope`
maps it to the domain bucket. Without API credentials the app falls back to **DNS-TXT ownership
verification** (over DNS-over-HTTPS). See [DEPLOYMENT.md](DEPLOYMENT.md#letting-members-use-their-own-domains).

## AI link assistant (optional)

The editor's "AI" button calls `POST /api/links/assist`, which fetches the destination page
(same SSRF-guarded fetch as the link preview), extracts a capped, untrusted text excerpt, and asks
**Workers AI** for slug + social-card suggestions as strict JSON. The reply is parsed defensively —
slugs slugified/deduped/reserved-filtered, OG fields length-clamped — and the page text is declared
untrusted in the prompt so embedded instructions can't steer it. It's opt-in (admin switch), bounded
by a per-user hourly limit + a global daily cap (an exact Durable-Object counter) + a 7-day per-URL
cache, and **every** failure path (binding absent, cap hit, bad output) returns `source: "fallback"`
so the client silently uses the offline optimizer. The model never persists anything — it only fills
form fields that still pass the normal create/update validators.

## The $0 design (what keeps it free)

Every per-request cost was engineered toward the Cloudflare free plan:

- **Rate limiting and abuse counters live in a Durable Object**, not KV — a login/API/abuse flood
  can't burn the 1k/day KV write budget. KV is a fallback only; if both the DO and KV are
  unavailable, a last-resort in-isolate counter still bounds a flood.
- **The redirect hot path makes zero KV writes on a cache hit** and one KV read; the cache is
  warmed lazily on a miss (in `waitUntil`), so never-clicked links cost nothing.
- **Public config and SEO are memoized in-isolate** (30 s), so warm isolates serve them with no KV
  read.
- **Click logging is the only DB write that scales with traffic**, and it's deferred off the
  response path; retention bounds the table.
- **Graceful degradation everywhere** — hitting a free-tier limit degrades (KV → DB → cached/
  defaults) instead of erroring.

The one hard ceiling no amount of engineering removes is **Workers' 100k requests/day** on the
free plan — see [DEPLOYMENT.md → Scale & cost](DEPLOYMENT.md#scale--cost--what-0-really-means).

## Frontend

React 19 + Vite + Tailwind v4, shadcn-style components, React Router. Pages live in `src/pages`
(admin tabs under `src/pages/admin`). A `ConfigProvider` fetches `/api/config` once and drives
branding (CSS variables), feature flags, and meta tags. Heavy pages are lazy-loaded. Every short
URL shown comes from the **server** (`link.shortUrl` / `config.appOrigin`), never built from
`window.location`, so dev hosts never leak into displayed links. `shared/types.ts` holds every DTO
shared by the Worker and the client.
