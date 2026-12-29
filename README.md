# Shortlink: self-hosted URL shortener on Cloudflare Workers

**Shortlink is a free, open-source URL shortener you host yourself.** It is a [Bitly](https://bitly.com) and TinyURL alternative that puts branded short links on your own domain, with a QR code generator, click analytics, a REST API and an MCP server for AI agents. It runs entirely on **Cloudflare Workers** and is designed to fit the free plan.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/botnick/shortlink)

[![CI](https://github.com/botnick/shortlink/actions/workflows/ci.yml/badge.svg)](https://github.com/botnick/shortlink/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/url-shortener-dashboard-dark.webp">
  <img src="docs/images/url-shortener-dashboard.webp" alt="Shortlink dashboard listing branded short links with tags and click counts" width="100%">
</picture>

<sub>Screenshots show the real app with sample clicks. The links go to this project.</sub>

**[Website](https://botnick.github.io/shortlink/)** · **Jump to:** [Screenshots](#screenshots) · [Features](#features) · [Deploy](#deploy-your-own-url-shortener) · [Local setup](#quick-start-local-5-minutes) · [API and MCP](#rest-api-and-mcp-server) · [Docs](#documentation) · [FAQ](#faq)

## Why self-host your short links?

- **Your domain, your links.** Share `go.yoursite.com/sale`, and keep the links and click data in your own Cloudflare account.
- **No subscription.** The D1 setup needs no external database and is built around Cloudflare's free-tier limits.
- **Privacy-first analytics.** Visitor IPs are stored only as salted hashes, and bot clicks are left out of your numbers.
- **One app for the team.** Accounts, custom domains, API keys and branding are managed in the browser, with no redeploy.

## Screenshots

### Click analytics without the bots

See where clicks come from: referrers, countries, devices, browsers and operating systems, over 24 hours to all time.

<img src="docs/images/link-click-analytics.webp" alt="Link click analytics showing direct and referrer traffic, top referrers and devices" width="100%">

### A/B tests and QR scans

Split one link between several pages, and see how many visits came from a scanned code.

<img src="docs/images/ab-test-qr-scans-analytics.webp" alt="A/B test results, QR scan count and clicks over time for a short link" width="100%">

### QR code generator with frames, colors and logos

Every short link gets a QR code. Style it, save the design to the link, and download it as PNG, SVG or JPEG.

<img src="docs/images/qr-code-generator.webp" alt="QR code generator with a Scan Me frame, frame styles and color settings" width="100%">

### Send visitors to a different URL by country or device

One short link can open a German page in Germany, the App Store on iPhone and your website everywhere else.

<img src="docs/images/country-routing-link-editor.webp" alt="Short link editor with country routing rules for Germany, France and Japan" width="100%">

### Smart rules for language, time and campaign

Send Thai speakers to a Thai page during office hours, or newsletter readers to their own offer.

<img src="docs/images/smart-link-rules.webp" alt="Smart rules on a short link: browser language with office hours, and a newsletter parameter" width="70%">

### Link pages for a social bio

One short address opens a page of buttons, headings and a contact card. Taps are counted per button.

<img src="docs/images/link-page-editor.webp" alt="Link page editor with page name, buttons and a live preview" width="100%">

### Works on your phone

<p align="center">
  <img src="docs/images/mobile-link-page.webp" alt="A link page with buttons on a mobile phone" width="31%">
  &nbsp;
  <img src="docs/images/mobile-link-analytics.webp" alt="Short link analytics on a mobile phone" width="31%">
  &nbsp;
  <img src="docs/images/mobile-qr-code.webp" alt="QR code for a short link on a mobile phone" width="31%">
</p>

## Features

- **Links** — random or custom back-halves, expiry, pause, tags + search, per-OS deep links
  (iOS / Android / desktop), **per-country routing**, password-protected links, a UTM builder with saved templates,
  and passing the visitor's own parameters on to the destination.
- **Link pages** — one short address that opens a page of buttons, for a social bio or a printed QR.
  Add headings, texts, mail and phone buttons and a save-to-contacts card, pick a picture, color and
  theme, and see how often each button is tapped. Works on your own domain.
- **Smart rules** — send people to another page by browser language, day and time, a parameter in the
  link, device or country, in any combination.
- **Look before you click** — add `+` to any short link to see where it goes. Switch on *Public totals*
  and it shows the clicks too.
- **Tidy up in bulk** — select links to tag, move, archive, switch off or delete; filter by status, sort
  by clicks, add private notes, duplicate a link.
- **Change history** — who changed what on each link, and when.
- **Bring your links** — reads CSV exports from Bitly, Dub, Rebrandly, Short.io, YOURLS, Kutt and Shlink
  as they are, and exports yours.
- **Browser extension** — [shorten the open tab](extension/README.md) in Chrome, Edge or Brave, or drag
  a bookmark button from the API keys page.
- **Shared projects** — invite people to a project with a one-time link, as editors or viewers.
- **English and Thai** — the whole app, picked from the browser and switchable at the top of every page.
- **Installs on phones** — add it to the home screen; on Android, share a link from any app to shorten it.
- **A/B testing** — split a link between up to five destinations and see the traffic each one got. The
  same visitor always gets the same page, without a cookie.
- **Schedule and limits** — choose when a link opens and expires, stop it after an exact number of
  clicks, and send late visitors to a fallback page.
- **Dead-link check** — optional hourly job that marks links whose destination stopped working.
- **Webhooks** — signed events for clicks, edits, click limits and dead links, to
  [Discord or your own server](docs/WEBHOOKS.md), plus a weekly summary every Monday.
- **Country routing** — send visitors from specific countries (ISO-3166) to different URLs; matched
  at the edge from `request.cf.country`, after smart rules and ahead of the per-OS targets. No extra service, no cost.
- **AI link assistant** — optional one-click slug + social-card (title/description) suggestions from
  the destination page, on **Workers AI** (free-tier; opt-in, admin-capped, with an offline fallback).
- **Per-domain back-halves** — slugs are unique *per domain*, so each member can run links on their
  own custom domain. Editing a back-half keeps the old one redirecting (Bitly-style retired aliases).
- **QR studio** — frames, shapes, colors, gradients, logo library, saved presets, PNG/SVG/JPEG.
- **Analytics** — totals, uniques, QR scans counted apart from clicks, an adaptive time chart (hourly for 24h, daily otherwise), countries,
  referrers, device/browser/OS, live activity feed. Bot traffic is detected and excluded from every
  number. Export raw clicks as **CSV** (per link or, for admins, across everything) or the summary as JSON.
- **Built to scale on $0** — an optional **rollup logging mode** aggregates clicks through a Durable
  Object (hourly counts flushed to the DB) so a high-traffic install stays under D1's free write
  limit — no Analytics Engine, no API token, no paid tier.
- **SEO, server-rendered** — canonical, Open Graph / Twitter cards, and WebSite/Organization JSON-LD
  injected into the page `<head>`, plus `/sitemap.xml` and `/robots.txt` — all driven by the admin
  branding settings, with a one-switch indexing toggle.
- **Accounts** — email + password, **passkeys**, optional password reset by email, two-step sign-in with recovery codes, active-session
  list, soft-delete account closure. A **self-hosted human check** (silent proof-of-work, plus a
  [two-tap puzzle](https://botnick.github.io/shortlink/captcha-demo.html) that a screenshot can't solve, no third party) guards sign-in / sign-up.
- **Public REST API + API keys** and an **MCP server** (12 tools) so AI agents can manage links.
- **Admin console** — branding/SEO, abuse limits, custom-domain setup (with a free-tier cost cap),
  AI assistant + click-logging mode toggles, retention — **everything is configured in the app;
  nothing needs a redeploy.**

## Deploy your own URL shortener

Click **Deploy to Cloudflare** at the top of this page, or deploy from the command line. The
[deployment guide](docs/DEPLOYMENT.md) covers every step, and
[custom domains](docs/CUSTOM-DOMAINS.md) shows how to serve links from your own domain.

**Stack:** Cloudflare Workers · Hono · React 19 · Vite · Tailwind CSS v4 · Drizzle ORM · Cloudflare D1 or Postgres

## Quick start (local, ~5 minutes)

You need **Node 22+**. The database, cache and file storage are simulated on your machine, so there is
nothing else to install and no Cloudflare login.

```bash
# 1. Install
npm install
cp .dev.vars.example .dev.vars

# 2. In .dev.vars, set SESSION_SECRET (openssl rand -hex 32) and SETUP_TOKEN (any random text)

# 3. Create the local database
npx wrangler d1 migrations apply shortlink-db --local

# 4. Run it (client and Worker together, hot reload)
npm run dev
```

Open the address it prints. You land on the **`/setup`** installer: enter your `SETUP_TOKEN` and create the
admin account.

> **Rather use Postgres?** See [docs/DEPLOYMENT.md → Database](docs/DEPLOYMENT.md#step-3--pick-your-database).

### Going to production

The short version: with **D1** there's nothing to provision (KV + R2 + D1 auto-create on first
deploy). `wrangler secret put` your two secrets, set an **`APP_URL`** env var to your domain (one
value — the route is derived from it, no file edits; see
**[docs/CUSTOM-DOMAINS.md](docs/CUSTOM-DOMAINS.md)**), then `npm run deploy` (it also applies the D1
schema). Full copy-paste walkthrough in **[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)**.

## REST API and MCP server

Create an API key in the app, then shorten a URL with one request:

```bash
curl -X POST https://go.yoursite.com/api/v1/links \
  -H "Authorization: Bearer YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"destination": "https://github.com/botnick/shortlink", "slug": "shortlink"}'
```

The same key connects an AI agent to the built-in MCP server, which has 12 tools for creating, editing and analysing links. For Claude Code:

```bash
claude mcp add --transport http shortlink https://go.yoursite.com/mcp \
  --header "Authorization: Bearer YOUR_API_KEY"
```

Every endpoint is described in [`openapi.json`](public/openapi.json), which your own server also serves at `/openapi.json`. Load it into Postman, Insomnia or a client generator.

## Documentation

| Doc | What's inside |
| --- | --- |
| **[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)** | Step-by-step deploy to production — copy-paste friendly |
| **[docs/CUSTOM-DOMAINS.md](docs/CUSTOM-DOMAINS.md)** | Put the app on your own domain + give members theirs (Workers Custom Domains / Cloudflare for SaaS) |
| **[docs/CLOUDFLARE-API-TOKEN.md](docs/CLOUDFLARE-API-TOKEN.md)** | Create the API tokens this project uses, with least-privilege permissions |
| **[docs/CONFIGURATION.md](docs/CONFIGURATION.md)** | Every setting: deploy-time (wrangler), secrets, and the admin knobs |
| **[docs/WEBHOOKS.md](docs/WEBHOOKS.md)** | Webhook events, signature check, retries |
| **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)** | How it works: request pipeline, redirect hot path, data model, the $0 design |
| **[docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md)** | Common errors and how to fix them |
| **[docs/HUMAN-CHECK.md](docs/HUMAN-CHECK.md)** | How the human check (CAPTCHA) works, measured bot pass rates and its limits |

## FAQ

### Is Shortlink really free?

The software is free under the MIT license. Hosting is designed to stay within Cloudflare's free plan, whose limits apply to your account. A custom domain name costs whatever your registrar charges. See [Scale & cost](docs/DEPLOYMENT.md#scale--cost--what-0-really-means).

### Can I use my own domain for short links?

Yes. The app can run on your domain, and members can connect their own. See [custom domains](docs/CUSTOM-DOMAINS.md).

### Do I need a server or an external database?

No. It runs on Cloudflare Workers with D1, KV and R2. Postgres is optional.

### What happens to old links when I change a slug?

The old slug keeps redirecting to the same link, up to the alias limit set by the admin.

### Do QR codes I already printed count as scans?

They keep working, but count as clicks. Codes made since scan counting was added carry a marker
(`?qr=1`), so download the code again before your next print run.

### Can I make a page with several links, like Linktree?

Yes. Choose **Create new → Link page**, add your buttons and use the short link in your bio. Each page and every tap on it is one Worker request, and the page itself is served from the same cache as a redirect.

### Can people reset their own password?

Yes, once an admin adds a [Resend](https://resend.com) key under **Admin → Settings** (its free plan sends 100 emails a day). Without one, an admin can copy a one-time reset link from **Admin → Team** and send it by chat.

### Can I import existing links?

Yes. Export a CSV from Bitly, Dub, Rebrandly, Short.io, YOURLS, Kutt or Shlink and choose **Import** on the dashboard. Addresses, tags and titles come along when they are in the file.

### What happens when someone opens just my domain?

On a custom domain, choose under **Domains** where the bare address goes, and where links that don't exist go.

## Scripts

| Script | Description |
| --- | --- |
| `npm run dev` | Local dev server (client + Worker, hot reload) |
| `npm run build` / `preview` | Build client → `dist/client` and Worker → `dist/shortlink` / build and serve that build |
| `npm run deploy` | Build, update the D1 schema and deploy to Cloudflare |
| `npm run typecheck` | Type-check client, Worker and Node configs |
| `npm run cf-typegen` | Regenerate the binding types after changing `wrangler.jsonc` |
| `npm run db:generate` / `db:generate:sqlite` | Generate a migration after a schema change (always do **both**) |
| `npm run db:migrate:d1` | Apply the D1 migrations to your deployed database |
| `npm run db:migrate` / `db:studio` | Apply the Postgres migrations / open Drizzle Studio (both read `.dev.vars`) |
| `npm run openapi` | Rewrite the API reference from the validators |

**Tests that need nothing running:** `test:routing`, `test:import`, `test:i18n`, `test:password`, `test:blocklist`,
`test:ai`, `test:email`, `test:captcha`, `test:captcha:risk`, and `test:captcha:attack`, which plays bots against every
human-check game and prints how often they pass.

**Tests that need a database you can throw away:**

| Command | Covers |
| --- | --- |
| `BASE=… SETUP_TOKEN=… npm run test:links` | Schedule, limits, A/B and QR, against a running server with an **empty** database |
| `BASE=… SETUP_TOKEN=… npm run test:sharing` | Link pages, shared projects and reset links, same setup |
| `BASE=… SETUP_TOKEN=… npm run test:organise` | Rules, bulk edits, import, export and history, same setup |
| `DBURL=… npm run test:e2e` | The full API on Postgres. **It deletes every row** |
| `DBURL=… npm run test:captcha:flow` | The human check from challenge to token, on Postgres |

See [docs/CONFIGURATION.md](docs/CONFIGURATION.md#dev-helper-scripts) for the dev seed helpers.

## Project layout

```
worker/            Hono backend: JSON API, redirect hot path, MCP server, click logging
  db/              Drizzle schemas (Postgres + D1 mirror) and the per-request client
  lib/             auth, password (peppered PBKDF2), slug rules, domain scoping, edge cache,
                   settings, rate limiting, human check, account lifecycle, social/SEO, retention
  middleware/      per-request DB, session + API-key auth, CSRF/origin, security headers
  durable/         Durable Objects: exact rate limiter and click aggregator
  routes/          one file per API area (links, stats, projects, domains, webhooks, admin…)
  mcp.ts           MCP server (stateless Streamable HTTP JSON-RPC)
src/               React SPA (pages, shadcn-style UI, Thai translation in i18n/)
shared/            DTOs + brand-page renderers shared by Worker + client
drizzle/           Generated SQL migrations (drizzle/sqlite mirrors them for D1)
extension/         Browser extension (Chrome, Edge, Brave), no build step
scripts/           Deploy, migration and dev helpers
tests/             Unit tests and live API tests
docs/              The guides linked above, plus the project website (index.html, served by GitHub Pages)
```

## License

[MIT](LICENSE) © 2026 botnick. Free for anyone to use, self-host, modify and redistribute, commercial use included. The one condition is credit: keep the copyright and license notice in your copy. A link back to this repo is appreciated.
