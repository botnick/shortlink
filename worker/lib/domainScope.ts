/**
 * Per-domain back-half routing. A short link's slug is unique *within a domain*,
 * so the redirect (and every public slug lookup) must first resolve which domain
 * the incoming request host maps to, then look the slug up in that bucket.
 */
import { and, eq, isNull, type AnyColumn, type SQL } from "drizzle-orm";
import type { AppContext, AppBindings } from "../env";
import type { DB, DbSchema } from "../db";
import type { LinkRow } from "../db/schema";
import { getDbHandle } from "../db";

interface DomainScope {
  /** Matched custom-domain id, or null for the default short-host bucket. */
  domainId: string | null;
  /** Hostname to build this link's short URL on. */
  host: string;
  /** Set when a custom host could not be resolved because the domain lookup
   *  failed (KV miss/blip + DB error); the caller must fail closed (404)
   *  instead of serving the host from the unrelated default bucket. */
  unresolved?: boolean;
  /** Where this domain sends its bare address and its unknown links. */
  rootUrl?: string;
  notFoundUrl?: string;
}

/** What the redirect path needs to know about a custom domain. */
interface HostEntry {
  id: string;
  root?: string;
  nf?: string;
}

// Distinguishes a hard lookup failure (DB error) from a definitive "no such
// custom domain" (null), so a custom host fails closed on an outage instead of
// leaking default-host links. Deliberately NOT memoized (transient).
const LOOKUP_FAILED: unique symbol = Symbol("domain-lookup-failed");

/** The canonical default short host, derived from APP_URL. */
function appHost(env: AppBindings): string {
  try {
    return new URL(env.APP_URL).host;
  } catch {
    return "";
  }
}

/** Build a short URL on the right host: the link's custom domain, else the
 *  canonical default origin (admin Short domain — see `shortOrigin(env)`). */
export function buildShortUrl(
  defaultOrigin: string,
  domainHost: string | null,
  slug: string,
): string {
  const base = domainHost ? `https://${domainHost}` : defaultOrigin.replace(/\/+$/, "");
  return `${base}/${slug}`;
}

// "dhost:" held a bare id before domains had redirects of their own.
const hostKey = (host: string) => `dhost2:${host.toLowerCase()}`;
const DOMAIN_TTL = 300; // 5 min — domains change rarely; staleness is harmless

// In-isolate memo of host→domainId so a warm isolate serving repeated hits to
// the same custom host pays ZERO KV reads for scope resolution (a custom-domain
// redirect drops from 2 KV reads to 1). Tiny TTL keeps domain changes near-live;
// bounded so it can't grow without limit.
const hostMemo = new Map<string, { entry: HostEntry | null; until: number }>();
const HOST_MEMO_MS = 30_000;

/**
 * Map an incoming request host to a domain scope. Unknown hosts fall back to the
 * default bucket so the apex / *.workers.dev URL still resolves default links.
 */
export async function resolveScope(
  c: AppContext,
  reqHost: string | null | undefined,
): Promise<DomainScope> {
  const fallback = appHost(c.env);
  const host = (reqHost || fallback).toLowerCase();
  if (!host || host === fallback.toLowerCase()) {
    return { domainId: null, host: fallback };
  }
  const entry = await resolveHost(c, host);
  if (entry === LOOKUP_FAILED) {
    // Custom host whose domain lookup failed (KV miss + DB error). Fail CLOSED:
    // do NOT fall back to the default bucket, or `custom.example/abc` could
    // serve the unrelated default-host `/abc`.
    return { domainId: null, host, unresolved: true };
  }
  return entry
    ? { domainId: entry.id, host, rootUrl: entry.root, notFoundUrl: entry.nf }
    : { domainId: null, host: fallback };
}

/** Resolve a custom domain from a hostname (in-isolate memo → KV → DB). Every
 *  layer degrades to the next on failure, and a total failure falls back to the
 *  default bucket (null) so the redirect still resolves a default-host link
 *  rather than 500ing when KV or the DB is unavailable. */
async function resolveHost(
  c: AppContext,
  host: string,
): Promise<HostEntry | null | typeof LOOKUP_FAILED> {
  const now = Date.now();
  const memo = hostMemo.get(host);
  if (memo && memo.until > now) return memo.entry;

  const kv = c.env.LINKS_KV;
  const cacheKey = hostKey(host);
  try {
    const hit = await kv.get<HostEntry | 0>(cacheKey, "json");
    if (hit !== null) {
      const entry = hit === 0 ? null : hit;
      remember(host, entry, now);
      return entry;
    }
  } catch {
    // KV unavailable / over read quota → resolve from the DB instead.
  }

  try {
    const { db, schema, close } = getDbHandle(c.env);
    try {
      const { domains } = schema;
      const rows = await db
        .select({ id: domains.id, root: domains.rootUrl, nf: domains.notFoundUrl })
        .from(domains)
        .where(eq(domains.hostname, host))
        .limit(1);
      const d = rows[0];
      const entry: HostEntry | null = d
        ? { id: d.id, ...(d.root ? { root: d.root } : {}), ...(d.nf ? { nf: d.nf } : {}) }
        : null;
      c.executionCtx.waitUntil(
        kv.put(cacheKey, JSON.stringify(entry ?? 0), { expirationTtl: DOMAIN_TTL }).catch(() => {}),
      );
      remember(host, entry, now);
      return entry;
    } finally {
      c.executionCtx.waitUntil(close());
    }
  } catch {
    // The domain lookup failed (KV missed and the DB errored). We cannot tell
    // whether this custom host maps to a real domain, so signal a hard failure
    // and let the caller fail CLOSED (404) rather than serving it from the
    // default bucket.
    return LOOKUP_FAILED;
  }
}

function remember(host: string, entry: HostEntry | null, now: number): void {
  if (hostMemo.size > 500) hostMemo.clear(); // bound the per-isolate memo
  hostMemo.set(host, { entry, until: now + HOST_MEMO_MS });
}

/** Drop the host→domain cache entry (call when a domain is added/removed). */
export async function invalidateDomainHost(
  kv: KVNamespace,
  hostname: string,
): Promise<void> {
  hostMemo.delete(hostname.toLowerCase());
  await kv.delete(hostKey(hostname));
}

/** WHERE filter selecting one domain bucket (null = the default host). */
export function domainBucket(col: AnyColumn, domainId: string | null): SQL {
  return (domainId ? eq(col, domainId) : isNull(col)) as SQL;
}

/**
 * Find a link by (domain, slug) — first as a live back-half, then as a retired
 * alias pointing at its link. Returns the full link row, or null.
 */
export async function findLinkRow(
  db: DB,
  schema: DbSchema,
  domainId: string | null,
  slug: string,
): Promise<LinkRow | null> {
  const { links, linkAliases } = schema;
  const direct = await db
    .select()
    .from(links)
    .where(and(eq(links.slug, slug), domainBucket(links.domainId, domainId)))
    .limit(1);
  if (direct[0]) return direct[0] as LinkRow;

  const viaAlias = await db
    .select()
    .from(links)
    .innerJoin(linkAliases, eq(linkAliases.linkId, links.id))
    .where(
      and(eq(linkAliases.slug, slug), domainBucket(linkAliases.domainId, domainId)),
    )
    .limit(1);
  return (viaAlias[0]?.links as LinkRow | undefined) ?? null;
}
