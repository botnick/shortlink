# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run dev                  # Vite + Worker together (HMR); Worker code hot-reloads too
npm run typecheck            # tsc over client + worker + node configs — run before committing
npm run build                # client → dist/client, worker → dist/shortlink
npm run deploy               # build + D1 migrations + wrangler deploy (migrate-on-deploy.mjs)
npm run db:generate          # Drizzle migration from worker/db/schema.ts (Postgres)
npm run db:generate:sqlite   # the SAME change must also be generated for schema.sqlite.ts (D1)
npm run db:migrate           # apply Postgres migrations (reads .dev.vars directly, not Hyperdrive)
npm run db:migrate:d1        # apply D1 migrations --remote (resolves the auto-provisioned id)
npx wrangler d1 migrations apply shortlink-db --local   # the local D1 that `npm run dev` uses
DBURL=… npm run test:e2e     # full-API integration test against a THROWAWAY Postgres
npm run test:routing         # pure unit test: redirect precedence (smart rule → country → OS → A/B → destination)
npm run test:organise        # rules, bulk edits, import/export, "+" page, history (live server, empty DB)
npm run test:import          # pure unit test: CSV files of other shorteners
npm run openapi              # rewrite public/openapi.json after changing a validator or API route
npm run test:i18n            # every UI phrase has a Thai translation
npm run test:sharing         # link pages, shared projects, reset links (live server, empty DB)
npm run test:ai              # pure unit test: AI assistant response parsing / injection guards
npm run test:captcha         # human-check unit tests; test:captcha:attack prints bot pass rates
BASE=… SETUP_TOKEN=… npm run test:links   # live test vs a dev server with an EMPTY database
                             # also: test:password, test:blocklist, test:email, test:captcha:risk

# Dev seed helpers (Postgres from .dev.vars; seed-api-key-d1.mjs does keys on D1, --local for dev):
npx tsx scripts/seed-verified-domain.ts <email> <hostname>   # verified custom domain
npx tsx scripts/seed-api-key.ts <email> [name]               # mint an API key, prints it once
```

There is no lint script. Verify backend behavior with `curl` against the dev server
(`http://localhost:5173/api/...`) — more reliable here than browser automation.

## Critical invariants

- **Migrate immediately after editing a schema file.** The dev Worker hot-reloads and starts
  selecting new columns at once; until the migration runs (local D1 or `npm run db:migrate`), every session-loading request
  (including login) 500s.
- **Always change BOTH schema files** (`worker/db/schema.ts` + `worker/db/schema.sqlite.ts`) and
  generate BOTH migrations. The query layer is typed against the Postgres schema; SQLite mirrors
  it (`casing: "snake_case"` on both). drizzle-kit mangles `coalesce(...)` expressions inside
  SQLite index definitions — inspect the generated SQLite SQL and hand-fix those lines.
- **Bump `config:vN` in `worker/lib/appconfig.ts` whenever `AppConfigDTO` changes shape.** The
  public config is KV-cached; a stale cached shape silently reads new flags as off/undefined.
- **Nothing is hardcoded.** Every limit, switch and behavior knob is an admin setting (key/value
  `settings` table — no migration needed). Adding one touches: `SETTING_KEYS` + a `…From()` getter
  in `worker/lib/settings.ts`, `settingsSchema` in `worker/lib/validators.ts`, `SettingsDTO` in
  `shared/types.ts`, `toSettingsDTO` + the PATCH handler in `worker/routes/admin.ts`, and the
  AdminSettings UI. If it belongs in the public config, also `getPublicConfig` + `AppConfigDTO`
  + the `DEFAULT` in `src/lib/config.tsx` (and the cache bump above).
- **Auth errors stay generic by explicit requirement.** Login/registration/human-check failures
  must never reveal *why* (account closed, email blocked, bot check failed which layer…). Keep
  timing uniform (burn a hash on the failure path like the existing code does).
- **Display URLs come from the server.** Use `link.shortUrl` / `config.appOrigin` — never build
  display URLs from `window.location.origin` (leaks dev hosts). Server-side, the canonical origin
  is `shortOrigin(env)`, which derives from `APP_URL` (the single source of truth — there is no
  "Short domain" admin setting). The Worker's `routes` are auto-derived from `APP_URL`'s host at
  deploy time (`scripts/apply-domain.mjs`), so they always match — don't hand-edit a routes block.
- **Purge link caches BEFORE deleting rows.** `purgeLinkCache` reads `link_aliases`, which the
  delete cascades away. Use `refreshLinkCache`/`purgeLinkCache` (`worker/lib/linkCache.ts`) —
  never raw KV put/delete for links, since every link has multiple cache entry points.
- **Migrations only add.** The deploy updates D1 before the new code is live, so the old Worker runs on
  the new schema for a moment. Never drop or rename a column in the same release that stops using it.
- **Every URL a visitor can be sent to goes through the blocklist**, on create AND update: destination,
  rules, country rules, device links, A/B variants, page buttons, fallback, domain redirects.
- **D1 allows 100 bound parameters per query and 1,000 queries per request (free plan).** For a list of
  ids use `idIn()` (`worker/lib/query.ts`), never `inArray` or a query per row.
- **Server-side fetches** use `publicFetchUrl()` (`worker/lib/social.ts`) and `redirect: "manual"`.
- **QR codes encode `qrTarget(shortUrl)`** (`?qr=1`), never the bare short URL, or scans count as clicks.
- **UI text goes through `tr()` / `trx()`** (`src/i18n`): the English text is the key, `{0}` marks a value.
  Add the Thai to `src/i18n/th.ts` and run `npm run test:i18n`. Never compare a translated
  `ApiError.message`; use `.raw`. Don't wrap state values or ids.
- **Who may touch a link is decided in `worker/lib/access.ts`** (`linkAccess`, `resolveWorkspace`).
  Never compare `links.userId` with the caller in a new route: shared projects would break. New links
  in a shared project belong to the project's owner.
- **New app routes must be reserved as slugs** in `worker/lib/slug.ts` (`RESERVED_LIST`).
- UI: in-app dialogs + toasts only — never `window.confirm/alert/prompt`. Icon-only buttons get a
  `Hint` wrapper (or native `title` when the element is a Radix `DropdownMenuTrigger asChild`).
  `Layout.tsx` already wraps pages in `max-w-5xl px-4 py-8` — don't double-wrap pages.
- Commit messages: plain English, no AI-credit lines.

## Architecture

One Cloudflare Worker serves everything: JSON API, redirect hot path, MCP server, and the React
SPA shell. `wrangler.jsonc` runs the Worker first for all paths except hashed assets.

### Request pipeline (worker/index.ts)

Route registration order matters:
1. Public KV-cached endpoints (`/api/config`, `/api/health`, `/api/qr/:slug`, `/api/unlock/:slug`)
   — registered before the API group so they skip its middleware entirely.
2. `/api/*` group: `dbMiddleware` → `csrf` → `requireSameOrigin` → `loadSession` → `apiKeyAuth`.
   Requests with `Authorization: Bearer` **skip csrf + same-origin** (cookie-attack defenses;
   bearer is immune — and Hono's csrf() would otherwise 403 bodyless DELETEs). `apiKeyAuth`
   resolves `sk_…` keys (sha256 lookup, KV-cached) into the same `c.var.user` sessions use, so
   `/api/v1/{links,domains,projects}` are the SAME routers mounted a second time — the public
   API can never drift from the dashboard.
3. `POST /mcp` — hand-rolled stateless MCP (Streamable HTTP JSON-RPC, no SDK to avoid a zod 3/4
   conflict). Tools dispatch back through `/api/v1/*` via `app.fetch`, inheriting validation,
   per-key rate limits and admin switches. 12 tools; link refs accept id | slug | full short URL.
4. Dynamic branding/SEO endpoints (`/robots.txt`, `/sitemap.xml`, `/icon`, `/og`, `/ogimg/:id`,
   `/qr/:file`) — registered between MCP and the redirect.
5. `GET /:slug` — the redirect hot path (below).
6. SPA fallback with server-injected SEO/branding (HTMLRewriter): per-route canonical + OG/Twitter
   cards + WebSite/Organization JSON-LD + optional `twitter:site`, all from the KV-cached SEO bundle
   (`worker/lib/seo.ts`); the `indexable` setting flips it to `noindex` + a disallow-all robots file.
7. `app.onError` preserves `HTTPException` statuses (don't mask 403s as 500s).

### Redirect hot path + per-domain back-halves

Slugs are unique **per domain** (`coalesce(domain_id, sentinel), slug` unique index), so the same
back-half can exist on the default host and on each verified custom domain:

`resolveScope(host)` (KV `dhost2:<host>`, which also holds the domain's own redirects) → KV `link:<domainId|_>:<slug>` → on miss,
`findLinkRow` checks live links then `link_aliases` (Bitly-style: editing a back-half retires the
old (domain, slug) to an alias that keeps redirecting; changes are capped per link, admin-set).
Response is always `302` + `Cache-Control: private, no-store` (deliberately NOT a cacheable 301 —
guarantees complete analytics and instant destination edits). Per-OS deep links resolve from the
cached payload (`ruleTarget`: the first matching smart rule; then `pickTarget`: country rule → device link → A/B split → destination). `closedReason`
checks schedule, expiry and click limit first; the limit is an exact per-link counter in the
`RateLimiter` Durable Object (`worker/lib/clickCap.ts`). Clicks log via `waitUntil`, never on the response path;
bot traffic (`isBotUA`) is recorded with `is_bot` but excluded from every stat and the
denormalized `click_count`. Password-gated links render a no-JS unlock page (CSP allows no
inline scripts) that POSTs to `/api/unlock/:slug`.

### Database

Drizzle, dual-dialect: Postgres via Hyperdrive (`postgres.js`, per-request client closed in
`waitUntil`) or D1, chosen by the `DB_DRIVER` var. Dialect-specific SQL branches on
`c.var.dialect` (e.g. day buckets, json containment for tag filters). `settings` is a key/value
table read via `getAllSettings` — adding settings needs no migration.

### Auth & account lifecycle

- Sessions: PBKDF2 passwords, 256-bit token (the `sessions.id` PK **is** the secret — expose only
  `public_id`), device snapshot at sign-in, sliding renewal + throttled `last_active_at`.
- Two-step sign-in (`lib/totp.ts`, `lib/secondFactor.ts`) and passkeys (`lib/passkeys.ts`) are WebCrypto
  only, no library. The password step of a two-step account returns a signed ticket, never a session.
  Everything under `/api/account/security` is session-only and asks for the password again.
- Human check (`worker/lib/captcha/`, `worker/routes/captcha.ts`, mode = admin setting):
  Turnstile-style interactive game CAPTCHA. `POST /api/captcha/challenge` mints an opaque
  256-bit `ref` (only its SHA-256 is stored) + a server-chosen game whose SECRET answer never
  leaves the server; `POST /api/captcha/verify` checks proof-of-work + interaction evidence +
  per-game `validate()` + the risk engine, advancing an atomic challenge state machine
  (`humanChallenges`/`humanVerifications` rows, optimistic-concurrency `version` guard) until it
  issues a one-time verification token. Auth's `verifyHumanity()` "siteverifies" by atomically
  consuming that token (single-use, bound to action+hostname+IP-HMAC). Modes: disabled /
  invisible / game-only. The last game before a token is always `motion-tap` (`finalPool()`): its
  answer exists only as motion between frames of noise and is read from the taps. Key every rate limit and
  failure count on `getClientNet()` (IPv6 /64), never the raw address. The older games
  carry their answer in the payload, so they are warm-ups only; never make one the final game. Games
  live in `worker/lib/captcha/games/` (plugin interface; client renderers in
  `src/components/captcha/games/`). Security is the layered moat (PoW economics + single-use +
  interaction risk + game rotation + bindings), NOT client secrecy — see `docs/HUMAN-CHECK.md`
  for the threat model and measured bot pass rates. Tests: `npm run test:captcha`
  (unit, no DB) + `tests/captcha-flow.ts` (full chain vs a real DB).
- Account closure is a **soft delete** (`worker/lib/accountLifecycle.ts`, same path for
  self-service and admin removal): links paused + caches purged instantly, sessions/API keys
  killed, email tombstoned in `deleted_accounts`; cron purges after the hold window and the email
  stays unregistrable for an extra window (both admin-set). `/api/account/*` and `/api/keys/*`
  are session-only on purpose — a stolen bearer key must not manage keys or the account.

### Hourly cron, webhooks, dead links

`scheduled()` runs hourly: `checkLinkHealth` and `retryWebhooks` every time, `weeklySummary` on Mondays, cleanup jobs only in the
03:00 UTC run. The free plan allows 50 outgoing requests per run, shared by both. `emit()`
(`lib/webhooks.ts`) never throws and always runs in `waitUntil`; only failed deliveries are stored, and
`link.clicked` is never retried.

### Browser extension

`extension/` is a plain Manifest V3 extension that calls `/api/v1` with an API key. No build step.

### Website

`docs/` is also the project website (GitHub Pages, Jekyll): `index.html` is the landing page, each guide
is rendered with `_layouts/default.html`, and titles and descriptions live in `_config.yml`. A new guide
needs an entry there and in the layout's list. Avoid `{{ }}` in guides. Docs-only commits to `main` can
use `[skip ci]`.

### Frontend

The app must work from 320 px up, including both iPhone Duo screens (382×580, 594×368, 669×867,
951×585): give single-column grids `grid-cols-[minmax(0,1fr)]` so long URLs can't widen the page.

React 19 + Vite + Tailwind v4, shadcn-style components, React Router. Pages live in `src/pages`
(admin tabs under `src/pages/admin`). `ConfigProvider` fetches `/api/config` once and drives
branding (CSS vars), feature flags and meta tags. Heavy pages are lazy-loaded in `App.tsx`.
`shared/types.ts` holds every DTO shared by Worker and client.
